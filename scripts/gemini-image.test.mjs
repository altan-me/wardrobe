import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { editGeminiImage } from "./gemini-image.mjs";
import { wardrobeImportApi } from "./import-job-api.mjs";

function solidImage(format, width, height, rgb) {
  const base = sharp({ create: { width, height, channels: 3, background: rgb } });
  return format === "jpeg" ? base.jpeg().toBuffer() : base.png().toBuffer();
}

test("editGeminiImage posts multi-image generateContent with aspect ratio and returns PNG bytes skipping thought parts", async (t) => {
  const ref = await solidImage("png", 40, 40, { r: 10, g: 20, b: 30 });
  const garment = await solidImage("jpeg", 30, 50, { r: 200, g: 20, b: 20 });
  const modelJpeg = await solidImage("jpeg", 80, 100, { r: 120, g: 90, b: 70 });

  let seen;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    seen = { url, init, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({
      candidates: [{
        content: {
          parts: [
            { thought: true, inlineData: { mimeType: "image/png", data: ref.toString("base64") } },
            { inlineData: { mimeType: "image/jpeg", data: modelJpeg.toString("base64") } },
            { inlineData: { mimeType: "image/png", data: garment.toString("base64") } },
          ],
        },
      }],
    }), { status: 200 });
  });

  const out = await editGeminiImage({
    key: "gem-key-123",
    prompt: "Dress Image 1 in Image 2",
    images: [ref, garment],
    size: "1536x1024",
    imageSize: "2K",
  });

  assert.equal(seen.url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent");
  assert.equal(seen.init.method, "POST");
  assert.equal(seen.init.headers["x-goog-api-key"], "gem-key-123");
  assert.equal(seen.init.headers.Authorization, undefined, "API key goes in x-goog-api-key, not Authorization");

  const parts = seen.body.contents[0].parts;
  assert.equal(parts[0].text, "Dress Image 1 in Image 2");
  assert.equal(parts.length, 3, "1 prompt text part + 2 image parts");
  assert.equal(parts[1].inlineData.mimeType, "image/png");
  assert.equal(seen.body.generationConfig.responseModalities.join(","), "IMAGE");
  assert.equal(seen.body.generationConfig.imageConfig.aspectRatio, "3:2");
  assert.equal(seen.body.generationConfig.imageConfig.imageSize, "2K");

  const meta = await sharp(out).metadata();
  assert.equal(meta.format, "png", "JPEG response is normalized to PNG");
  assert.equal(meta.width, 80, "first non-thought image part is chosen, not later parts");

  // Default 1:1 mapping for square jobs
  await editGeminiImage({ key: "k", prompt: "x", images: [ref], size: "1024x1024" });
  assert.equal(seen.body.generationConfig.imageConfig.aspectRatio, "1:1");

  // Optional "models/" prefix in GEMINI_IMAGE_MODEL does not duplicate /models/ in URL.
  await editGeminiImage({ key: "k", model: "models/gemini-nano-banana-3", prompt: "x", images: [ref] });
  assert.equal(seen.url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-3:generateContent");
});

test("editGeminiImage surfaces Gemini error messages and only retries 429", async (t) => {
  const img = await solidImage("png", 8, 8, { r: 1, g: 2, b: 3 });
  await assert.rejects(editGeminiImage({ key: "", prompt: "x", images: [img] }), /GEMINI_API_KEY is not configured/);

  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    if (calls === 1) return new Response(JSON.stringify({ error: { message: "quota exceeded" } }), { status: 429, headers: { "retry-after": "0.01" } });
    return new Response(JSON.stringify({ error: { message: "model not found or billing not enabled" } }), { status: 403 });
  });
  await assert.rejects(editGeminiImage({ key: "k", prompt: "x", images: [img] }), /model not found or billing not enabled/);
  assert.equal(calls, 2, "429 retried once, 403 surfaced immediately without retry");

  calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    return new Response(JSON.stringify({ error: { message: "internal backend error" } }), { status: 500 });
  });
  await assert.rejects(editGeminiImage({ key: "k", prompt: "x", images: [img] }), /internal backend error/);
  assert.equal(calls, 1, "5xx never retried to avoid double billing");
});

test("setupStatus honors GOOGLE_API_KEY fallback and blocks unknown IMAGE_PROVIDER instead of silently using OpenAI", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "wardrobe-setup-check-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "data"), { recursive: true });
  await writeFile(path.join(root, "data", "model-reference.png"), await solidImage("png", 16, 16, { r: 10, g: 10, b: 10 }));

  const runApi = async (env, method, url) => {
    let handler;
    const plugin = wardrobeImportApi({ env: { WARDROBE_DATA_DIR: "data", ...env } });
    await plugin.configResolved({ root });
    plugin.configureServer({ middlewares: { use(fn) { handler = fn; } } });
    const req = { method, url, headers: { host: "localhost:5173", "content-type": "application/json" }, async *[Symbol.asyncIterator]() {} };
    const res = { headers: {}, statusCode: 200, setHeader(k, v) { this.headers[k] = v; }, end(chunk) { this.body = chunk ? chunk.toString() : ""; } };
    await handler(req, res, () => {});
    return { status: res.statusCode, json: JSON.parse(res.body || "{}") };
  };

  // GOOGLE_API_KEY fallback works for readiness.
  const viaGoogleKey = await runApi({ IMAGE_PROVIDER: "gemini", GEMINI_API_KEY: "", GOOGLE_API_KEY: "google-key-1", MISTRAL_API_KEY: "m-key" }, "GET", "/api/import/config");
  assert.equal(viaGoogleKey.json.hasImageApiKey, true);
  assert.equal(viaGoogleKey.json.ready, true);

  // Typo in IMAGE_PROVIDER must not report OpenAI readiness or allow uploads against OpenAI.
  const typoEnv = { IMAGE_PROVIDER: "gemni", OPENAI_API_KEY: "sk-openai", MISTRAL_API_KEY: "m-key" };
  const typoConfig = await runApi(typoEnv, "GET", "/api/import/config");
  assert.equal(typoConfig.json.ready, false);
  assert.equal(typoConfig.json.hasImageApiKey, false);
  assert.match(typoConfig.json.providerError, /Unknown IMAGE_PROVIDER/);

  const typoUpload = await runApi(typoEnv, "POST", "/api/import/jobs");
  assert.equal(typoUpload.status, 503);
  assert.match(typoUpload.json.error, /Unknown IMAGE_PROVIDER/);

  const typoOutfit = await runApi(typoEnv, "POST", "/api/import/outfits/outfit-00000000-0000-4000-8000-000000000000/generate");
  assert.equal(typoOutfit.status, 503);
  assert.match(typoOutfit.json.error, /Unknown IMAGE_PROVIDER/);
});

test("IMAGE_PROVIDER=gemini runs setup, upload guard, and garment cutout via Gemini without OPENAI_API_KEY", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "wardrobe-gemini-e2e-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "data"), { recursive: true });
  await writeFile(path.join(root, "data", "model-reference.png"), await solidImage("png", 64, 64, { r: 120, g: 90, b: 70 }));

  // Start without GEMINI_API_KEY -> ready must be false and error must name GEMINI_API_KEY.
  let handler;
  const makePlugin = (env) => wardrobeImportApi({ env: { WARDROBE_DATA_DIR: "data", ...env } });
  const missingKeyPlugin = makePlugin({ MISTRAL_API_KEY: "sk-mistral", IMAGE_PROVIDER: "gemini", OPENAI_API_KEY: "sk-openai-should-be-ignored" });
  await missingKeyPlugin.configResolved({ root });
  missingKeyPlugin.configureServer({ middlewares: { use(fn) { handler = fn; } } });

  const api = async (method, url, body) => {
    const req = { method, url, headers: { host: "localhost:5173", "content-type": "application/json" }, async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)); } };
    const res = { headers: {}, statusCode: 200, setHeader(k, v) { this.headers[k] = v; }, end(chunk) { this.body = chunk ? chunk.toString() : ""; } };
    await handler(req, res, () => {});
    return { status: res.statusCode, json: JSON.parse(res.body || "{}") };
  };

  const configMissing = await api("GET", "/api/import/config");
  assert.equal(configMissing.json.hasImageApiKey, false);
  assert.equal(configMissing.json.ready, false, "an OpenAI key must not satisfy IMAGE_PROVIDER=gemini");
  const blockedUpload = await api("POST", "/api/import/jobs", {});
  assert.equal(blockedUpload.status, 503);
  assert.match(blockedUpload.json.error, /GEMINI_API_KEY/);

  // Now with GEMINI_API_KEY: run full Mistral-detect + Gemini garment cutout flow.
  const greenRedJpeg = await sharp({ create: { width: 128, height: 128, channels: 3, background: { r: 0, g: 255, b: 0 } } })
    .composite([{ input: await solidImage("png", 64, 64, { r: 200, g: 20, b: 20 }), left: 32, top: 32 }])
    .jpeg()
    .toBuffer();

  const geminiBodies = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    if (String(url).endsWith("/chat/completions")) {
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ items: [{ name: "Red Tee", part: "upperbody", color: "#c81414", secondaryColor: null, tags: ["tee"], boundingBox: { x: 200, y: 200, width: 600, height: 600 } }] }) } }],
      }), { status: 200 });
    }
    if (String(url).includes(":generateContent")) {
      assert.equal(init.headers["x-goog-api-key"], "gem-test-key");
      geminiBodies.push(JSON.parse(init.body));
      // Return JPEG image bytes to verify editGeminiImage converts them to PNG before chroma cleanup.
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/jpeg", data: greenRedJpeg.toString("base64") } }] } }],
      }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });

  const plugin = makePlugin({
    MISTRAL_API_KEY: "sk-mistral",
    IMAGE_PROVIDER: "gemini",
    GEMINI_API_KEY: "gem-test-key",
    OPENAI_API_KEY: "sk-openai",
  });
  await plugin.configResolved({ root });
  plugin.configureServer({ middlewares: { use(fn) { handler = fn; } } });

  const config = await api("GET", "/api/import/config");
  assert.equal(config.json.ready, true);
  assert.equal(config.json.imageProvider, "gemini");
  assert.equal(config.json.imageApiKeyEnv, "GEMINI_API_KEY");
  assert.equal(config.json.hasImageApiKey, true);

  const uploadPng = await solidImage("png", 100, 100, { r: 200, g: 20, b: 20 });
  const created = await api("POST", "/api/import/jobs", { imageDataUrl: `data:image/png;base64,${uploadPng.toString("base64")}` });
  assert.equal(created.status, 202);
  const jobId = created.json.jobs[0].id;
  assert.equal((await api("POST", `/api/import/jobs/${jobId}/stages/crop/approve`)).status, 200);

  let job;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    job = (await api("GET", `/api/import/jobs/${jobId}`)).json;
    if (job.stages.garment.status === "review" || job.stages.garment.status === "failed") break;
  }
  assert.equal(job.stages.garment.status, "review", `garment stage error: ${job.stages.garment.error}`);
  assert.equal(geminiBodies.length, 1, "garment cutout used Gemini once");
  assert.equal(geminiBodies[0].generationConfig.imageConfig.aspectRatio, "1:1");
  assert.equal(geminiBodies[0].generationConfig.imageConfig.imageSize, "1K");

  // Saved cutout asset is a real PNG with transparency.
  const assetUrl = new URL(job.stages.garment.assetUrl, "http://localhost").pathname;
  const reqAsset = { method: "GET", url: assetUrl, headers: { host: "localhost:5173" }, async *[Symbol.asyncIterator]() {} };
  let assetBuffer;
  const resAsset = { headers: {}, statusCode: 200, setHeader(k, v) { this.headers[k] = v; }, end(c) { assetBuffer = c ? Buffer.from(c) : Buffer.alloc(0); } };
  await handler(reqAsset, resAsset, () => {});
  const meta = await sharp(assetBuffer).metadata();
  assert.equal(meta.format, "png");
  assert.equal(meta.hasAlpha, true);
});
