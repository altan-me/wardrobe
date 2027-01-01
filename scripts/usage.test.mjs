import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { editOpenAIImage } from "./openai-image.mjs";
import { editGeminiImage } from "./gemini-image.mjs";
import { appendUsageEntry, loadUsageEntries, priceUsage, summarizeUsage } from "./usage-ledger.mjs";

function solidPng(width, height, rgb) {
  return sharp({ create: { width, height, channels: 3, background: rgb } }).png().toBuffer();
}

test("priceUsage applies published per-token rates for both providers", () => {
  // OpenAI: 1000 text-in @ $5/M + 2000 image-in @ $8/M + 7024 image-out @ $30/M = $0.23172
  assert.equal(priceUsage({ provider: "openai", textIn: 1000, imageIn: 2000, imageOut: 7024 }), 0.23172);
  // Gemini 1K: 2240 input @ $1.50/M + 1120 image-out @ $30/M = $0.03696
  assert.equal(priceUsage({ provider: "gemini", textIn: 2240, imageOut: 1120 }), 0.03696);
});

test("ledger appends, reloads, and summarizes current vs previous month with breakdown and budget", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wardrobe-usage-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // Nested path exercises CLI runs before data/ (or WARDROBE_DATA_DIR) exists yet.
  const file = path.join(dir, "nested", "data", "usage.jsonl");

  const now = new Date(Date.UTC(2026, 11, 15, 12)); // Dec 15 2026 UTC
  const thisMonth = new Date(Date.UTC(2026, 11, 2)).toISOString();
  const lastMonth = new Date(Date.UTC(2026, 10, 20)).toISOString();

  await appendUsageEntry(file, { ts: thisMonth, provider: "openai", model: "gpt-image-2", flow: "garment", size: "1024x1024", quality: "high", textIn: 100, imageIn: 1000, imageOut: 7024 });
  await appendUsageEntry(file, { ts: thisMonth, provider: "openai", model: "gpt-image-2", flow: "outfit", size: "1024x1024", quality: "high", textIn: 100, imageIn: 2000, imageOut: 7024 });
  await appendUsageEntry(file, { ts: lastMonth, provider: "gemini", model: "gemini-nano-banana-3", flow: "modeled", size: "1536x1024", imageSize: "1K", textIn: 2240, imageOut: 1120 });

  // Corrupt lines are skipped, not fatal.
  const { appendFile } = await import("node:fs/promises");
  await appendFile(file, "not json\n");

  const entries = await loadUsageEntries(file);
  assert.equal(entries.length, 3);
  const summary = summarizeUsage(entries, { now, budgetUsd: 25 });
  assert.equal(summary.monthCount, 2);
  assert.equal(summary.prevMonthCount, 1);
  assert.equal(summary.allTimeCount, 3);
  assert.equal(summary.budgetUsd, 25);
  // Dec: (100*5 + 1000*8 + 7024*30)/1e6 + (100*5 + 2000*8 + 7024*30)/1e6 = 0.21922 + 0.22722
  assert.equal(summary.monthCostUsd, 0.45);
  assert.equal(summary.prevMonthCostUsd, 0.04);
  assert.deepEqual(summary.breakdown, [{ provider: "openai", model: "gpt-image-2", quality: "high", imageSize: null, count: 2, costUsd: 0.45 }]);
  assert.deepEqual(await loadUsageEntries(path.join(dir, "missing.jsonl")), []);
});

test("editOpenAIImage reports actual token usage via onUsage, and falls back when usage is absent", async (t) => {
  const outPng = await solidPng(16, 16, { r: 1, g: 2, b: 3 });
  const seen = [];
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({
    model: "gpt-image-2-2026-04-21",
    data: [{ b64_json: outPng.toString("base64") }],
    usage: { input_tokens: 2100, input_tokens_details: { text_tokens: 100, image_tokens: 2000 }, output_tokens: 7024, output_tokens_details: { image_tokens: 7024, text_tokens: 0 } },
  }), { status: 200 }));
  await editOpenAIImage({ key: "k", prompt: "x", images: [outPng], flow: "garment", onUsage: async (entry) => { seen.push(entry); } });
  assert.deepEqual(seen, [{
    provider: "openai", model: "gpt-image-2-2026-04-21", flow: "garment", size: "1024x1024", quality: "high",
    textIn: 100, imageIn: 2000, textOut: 0, imageOut: 7024, estimated: false,
  }]);
  t.mock.restoreAll();

  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({ data: [{ b64_json: outPng.toString("base64") }] }), { status: 200 }));
  await editOpenAIImage({ key: "k", prompt: "x", images: [outPng], quality: "medium", onUsage: async (entry) => { seen.push(entry); } });
  assert.equal(seen[1].estimated, true);
  assert.equal(seen[1].imageOut, 1756, "missing usage falls back to the published size/quality output tokens");
});

test("editGeminiImage reports usageMetadata via onUsage", async (t) => {
  const ref = await solidPng(16, 16, { r: 1, g: 2, b: 3 });
  const seen = [];
  t.mock.method(globalThis, "fetch", async () => new Response(JSON.stringify({
    modelVersion: "gemini-nano-banana-3",
    candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: ref.toString("base64") } }] } }],
    usageMetadata: { promptTokenCount: 1200, candidatesTokenCount: 1120, thoughtsTokenCount: 0, candidatesTokensDetails: [{ modality: "IMAGE", tokenCount: 1120 }] },
  }), { status: 200 }));
  await editGeminiImage({ key: "k", prompt: "x", images: [ref], flow: "modeled", onUsage: async (entry) => { seen.push(entry); } });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].provider, "gemini");
  assert.equal(seen[0].flow, "modeled");
  assert.equal(seen[0].textIn, 1200);
  assert.equal(seen[0].imageOut, 1120);
  assert.equal(seen[0].estimated, false);
  assert.equal(priceUsage(seen[0]), 0.0354); // 1200*1.5/1e6 + 1120*30/1e6
});
