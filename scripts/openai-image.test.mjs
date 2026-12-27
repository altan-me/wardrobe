import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { editOpenAIImage } from "./openai-image.mjs";
import { wardrobeImportApi } from "./import-job-api.mjs";

function solidPng(width, height, rgb) {
  return sharp({ create: { width, height, channels: 3, background: rgb } }).png().toBuffer();
}

test("editOpenAIImage posts native multi-image multipart edit to OpenAI and returns PNG bytes", async (t) => {
  const outPng = await solidPng(64, 64, { r: 5, g: 200, b: 50 });
  let seen;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    seen = { url, init };
    return new Response(JSON.stringify({ data: [{ b64_json: outPng.toString("base64") }] }), { status: 200 });
  });

  const result = await editOpenAIImage({
    key: "sk-openai-test",
    prompt: "Put Image 2 on the person in Image 1",
    images: [await solidPng(100, 100, { r: 10, g: 10, b: 10 }), await solidPng(80, 120, { r: 200, g: 0, b: 0 })],
    size: "1536x1024",
    quality: "high",
  });
  assert.equal(result.toString("base64"), outPng.toString("base64"));
  assert.equal(seen.url, "https://api.openai.com/v1/images/edits");
  assert.equal(seen.init.headers.Authorization, "Bearer sk-openai-test");
  const form = seen.init.body;
  assert.equal(form.get("model"), "gpt-image-2");
  assert.equal(form.get("size"), "1536x1024");
  assert.equal(form.get("quality"), "high");
  assert.equal(form.get("output_format"), "png");
  assert.equal(form.getAll("image[]").length, 2, "both references must be sent natively without a composite board");
});

test("editOpenAIImage retries 429 but never 5xx, and surfaces OpenAI error messages", async (t) => {
  const outPng = await solidPng(16, 16, { r: 1, g: 2, b: 3 });
  let calls429 = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls429 += 1;
    if (calls429 === 1) return new Response(JSON.stringify({ error: { message: "slow down" } }), { status: 429, headers: { "retry-after": "0.01" } });
    return new Response(JSON.stringify({ data: [{ b64_json: outPng.toString("base64") }] }), { status: 200 });
  });
  await editOpenAIImage({ key: "k", prompt: "x", images: [outPng] });
  assert.equal(calls429, 2);
  t.mock.restoreAll();

  let calls500 = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls500 += 1;
    return new Response(JSON.stringify({ error: { message: "upstream image timeout" } }), { status: 500 });
  });
  await assert.rejects(editOpenAIImage({ key: "k", prompt: "x", images: [outPng] }), /upstream image timeout/);
  assert.equal(calls500, 1, "5xx must not re-run a potentially billed generation");
});

test("server uses Mistral for analysis and OpenAI gpt-image for garment cutouts, gated on both API keys", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "wardrobe-hybrid-e2e-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "data"), { recursive: true });
  await writeFile(path.join(root, "data", "model-reference.png"), await solidPng(128, 128, { r: 120, g: 90, b: 70 }));

  const chromaImage = await sharp({ create: { width: 128, height: 128, channels: 3, background: { r: 0, g: 255, b: 0 } } })
    .composite([{ input: await solidPng(64, 64, { r: 200, g: 20, b: 20 }), left: 32, top: 32 }])
    .png()
    .toBuffer();

  const openaiForms = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    if (url.endsWith("/chat/completions")) {
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ items: [{ name: "Red Tee", part: "upperbody", color: "#c81414", secondaryColor: null, tags: ["tee"], boundingBox: { x: 200, y: 200, width: 600, height: 600 } }] }) } }],
      }), { status: 200 });
    }
    if (url.endsWith("/images/edits")) {
      openaiForms.push(init.body);
      return new Response(JSON.stringify({ data: [{ b64_json: chromaImage.toString("base64") }] }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });

  let handler;
  const plugin = wardrobeImportApi({ env: {
    WARDROBE_DATA_DIR: "data",
    MISTRAL_API_KEY: "sk-mistral",
    OPENAI_API_KEY: "sk-openai",
    MISTRAL_VISION_MODEL: "mistral-large-4",
    OPENAI_IMAGE_MODEL: "gpt-image-2",
    OPENAI_IMAGE_QUALITY: "high",
  } });
  await plugin.configResolved({ root });
  plugin.configureServer({ middlewares: { use(fn) { handler = fn; } } });

  const api = async (method, url, body) => {
    const req = { method, url, headers: { host: "localhost:5173", "content-type": "application/json" }, async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)); } };
    const res = { headers: {}, statusCode: 200, setHeader(k, v) { this.headers[k] = v; }, end(chunk) { this.body = chunk ? chunk.toString() : ""; } };
    await handler(req, res, () => {});
    return { status: res.statusCode, json: JSON.parse(res.body || "{}") };
  };

  const config = await api("GET", "/api/import/config");
  assert.equal(config.json.ready, true);
  assert.equal(config.json.hasMistralApiKey, true);
  assert.equal(config.json.hasOpenaiApiKey, true);

  const uploadPng = await solidPng(100, 100, { r: 200, g: 20, b: 20 });
  const created = await api("POST", "/api/import/jobs", { imageDataUrl: `data:image/png;base64,${uploadPng.toString("base64")}` });
  assert.equal(created.status, 202);
  const jobId = created.json.jobs[0].id;

  const approved = await api("POST", `/api/import/jobs/${jobId}/stages/crop/approve`);
  assert.equal(approved.status, 200);

  let job;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    job = (await api("GET", `/api/import/jobs/${jobId}`)).json;
    if (job.stages.garment.status === "review" || job.stages.garment.status === "failed") break;
  }
  assert.equal(job.stages.garment.status, "review", `garment stage error: ${job.stages.garment.error}`);
  assert.equal(openaiForms.length, 1);
  assert.equal(openaiForms[0].get("model"), "gpt-image-2");
  assert.equal(openaiForms[0].get("size"), "1024x1024");
  assert.equal(openaiForms[0].getAll("image[]").length, 1);
});
