import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { wardrobeImportApi } from "./import-job-api.mjs";

async function startApi(t, extraEnv = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "wardrobe-api-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let handler;
  const plugin = wardrobeImportApi({ env: { WARDROBE_DATA_DIR: "data", ...extraEnv } });
  await plugin.configResolved({ root });
  plugin.configureServer({ middlewares: { use(fn) { handler = fn; } } });

  const request = async ({ method = "GET", url = "/api/import/wardrobe", headers = {}, body } = {}) => {
    const req = {
      method,
      url,
      headers: { host: "localhost:5173", "content-type": "application/json", ...headers },
      async *[Symbol.asyncIterator]() {
        if (body !== undefined) yield Buffer.from(body);
      },
    };
    const res = {
      headers: {},
      statusCode: 200,
      setHeader(name, value) { this.headers[name] = value; },
      end(chunk) { this.body = chunk ? chunk.toString() : ""; },
    };
    let nextCalled = false;
    await handler(req, res, () => { nextCalled = true; });
    return { status: res.statusCode, headers: res.headers, body: nextCalled ? null : JSON.parse(res.body || "{}"), nextCalled };
  };

  return { root, request, handler };
}

test("allows LAN/mDNS Host headers and rejects cross-origin Origin headers", async (t) => {
  const { request } = await startApi(t);
  for (const host of ["localhost:5173", "127.0.0.1:5173", "[::1]:5173", "192.168.1.50:5173", "wardrobe.local:3000"]) {
    const res = await request({ headers: { host } });
    assert.equal(res.status, 200, `Host ${host} should be allowed`);
    assert.deepEqual(res.body, []);
  }

  const evilOrigin = await request({ headers: { host: "192.168.1.50:5173", origin: "https://evil.example" } });
  assert.equal(evilOrigin.status, 403);

  const mismatchedOrigin = await request({ headers: { host: "192.168.1.50:5173", origin: "http://192.168.1.51:5173" } });
  assert.equal(mismatchedOrigin.status, 403);

  const sameOrigin = await request({ headers: { host: "192.168.1.50:5173", origin: "http://192.168.1.50:5173" } });
  assert.equal(sameOrigin.status, 200);
});

test("returns 400 instead of throwing on malformed request URLs", async (t) => {
  const { request } = await startApi(t);
  const res = await request({ url: "http://[bad" });
  assert.equal(res.status, 400);
  assert.deepEqual(res.body, { error: "Bad request" });
});

test("rejects cross-origin, non-JSON, and preflight requests to state-changing endpoints", async (t) => {
  const { request } = await startApi(t);
  const jobUrl = "/api/import/jobs";

  const crossOrigin = await request({
    method: "POST",
    url: jobUrl,
    headers: { origin: "https://evil.example", "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(crossOrigin.status, 403);

  const simpleRequest = await request({
    method: "POST",
    url: jobUrl,
    headers: { "content-type": "text/plain" },
    body: "{}",
  });
  assert.equal(simpleRequest.status, 415);

  const preflight = await request({ method: "OPTIONS", url: `${jobUrl}/00000000-0000-0000-0000-000000000000`, headers: { origin: "https://evil.example" } });
  assert.equal(preflight.status, 403);
  assert.equal(preflight.headers["Access-Control-Allow-Origin"], undefined);

  // Same-origin JSON request passes the guard and reaches normal setup validation (503 without model reference).
  const allowed = await request({ method: "POST", url: jobUrl, headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(allowed.status, 503);
});

test("unreadable upload images return a clear 400 instead of a generic 500", async (t) => {
  const { root, request } = await startApi(t, { MISTRAL_API_KEY: "test-mistral", OPENAI_API_KEY: "test-openai" });
  await mkdir(path.join(root, "data"), { recursive: true });
  await writeFile(path.join(root, "data", "model-reference.png"), "exists");
  const res = await request({
    method: "POST",
    url: "/api/import/jobs",
    body: JSON.stringify({ imageDataUrl: `data:image/heic;base64,${Buffer.from("not a real heic").toString("base64")}` }),
  });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /Could not read that image/);
});

test("deleting a job mid-generation discards the late result without crashing on unhandled rejections", async (t) => {
  const sharp = (await import("sharp")).default;
  const { root, request } = await startApi(t, { MISTRAL_API_KEY: "test-mistral", OPENAI_API_KEY: "test-openai" });

  // 64x64 red square centered on pure green (#00ff00) background so chroma cleanup succeeds cleanly.
  const generatedPng = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 0, g: 255, b: 0 } } })
    .composite([{ input: await sharp({ create: { width: 32, height: 32, channels: 3, background: { r: 200, g: 20, b: 20 } } }).png().toBuffer(), left: 16, top: 16 }])
    .png()
    .toBuffer();
  const originalPng = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 120, g: 110, b: 100 } } }).png().toBuffer();

  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on("unhandledRejection", onUnhandled);
  t.after(() => process.removeListener("unhandledRejection", onUnhandled));

  for (const mode of ["error-response", "success-image"]) {
    const id = `77777777-7777-4777-8777-7777777777${mode === "error-response" ? "01" : "02"}`;
    const dir = path.join(root, "data", "jobs", id);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "original.png"), originalPng);
    await writeFile(path.join(dir, "crop.png"), originalPng);
    await writeFile(path.join(dir, "job.json"), JSON.stringify({
      id,
      status: "active",
      metadata: { name: "Race tee", part: "upperbody", color: "#c81414", secondaryColor: null, tags: [] },
      stages: {
        crop: { status: "review", decision: null, attempts: 0, assetUrl: `/api/import/assets/${id}/crop.png`, error: null, updatedAt: null },
        garment: { status: "pending", decision: null, attempts: 0, assetUrl: null, error: null, updatedAt: null },
        modeled: { status: "pending", decision: null, attempts: 0, assetUrl: null, error: null, updatedAt: null },
      },
      internal: { originalFile: "original.png", cropFile: "crop.png" },
    }));

    let releaseOpenAI;
    const openAIGate = new Promise((resolve) => { releaseOpenAI = resolve; });
    t.mock.method(globalThis, "fetch", async () => {
      await openAIGate;
      return mode === "error-response"
        ? new Response(JSON.stringify({ error: { message: "upstream failed" } }), { status: 503 })
        : new Response(JSON.stringify({ data: [{ b64_json: generatedPng.toString("base64") }] }), { status: 200 });
    });

    const approved = await request({ method: "POST", url: `/api/import/jobs/${id}/stages/crop/approve`, body: "{}" });
    assert.equal(approved.status, 200);

    // Job deleted while OpenAI generation is still in flight.
    const deleted = await request({ method: "DELETE", url: `/api/import/jobs/${id}` });
    assert.equal(deleted.status, 200);

    releaseOpenAI();
    await new Promise((resolve) => setTimeout(resolve, 300));
    t.mock.restoreAll();

    assert.deepEqual(unhandled, [], `unhandled rejection after deleting job (${mode})`);
    await assert.rejects(stat(dir), /ENOENT/, `deleted job folder must not be resurrected (${mode})`);
  }
});

test("blocks regeneration until the previous stage is approved", async (t) => {
  const { root, request } = await startApi(t);
  const id = "11111111-1111-4111-8111-111111111111";
  const dir = path.join(root, "data", "jobs", id);
  await mkdir(dir, { recursive: true });
  const stage = (status) => ({ status, attempts: 0, prompt: null });
  const job = {
    id,
    status: "active",
    metadata: { name: "Test tee", part: "upperbody", color: "#112233", tags: [] },
    stages: { crop: stage("review"), garment: stage("pending"), modeled: stage("pending") },
  };
  await writeFile(path.join(dir, "job.json"), JSON.stringify(job));

  for (const target of ["garment", "modeled"]) {
    const res = await request({ method: "POST", url: `/api/import/jobs/${id}/stages/${target}/regenerate`, headers: { "content-type": "application/json" }, body: '{"prompt":"test"}' });
    assert.equal(res.status, 409);
  }

  // Approving crop unlocks garment but still not modeled.
  job.stages.crop.status = "approved";
  await writeFile(path.join(dir, "job.json"), JSON.stringify(job));
  const modeledRes = await request({ method: "POST", url: `/api/import/jobs/${id}/stages/modeled/regenerate`, headers: { "content-type": "application/json" }, body: '{"prompt":"test"}' });
  assert.equal(modeledRes.status, 409);

  const saved = JSON.parse(await readFile(path.join(dir, "job.json"), "utf8"));
  assert.equal(saved.stages.modeled.prompt, null);
  assert.equal(saved.stages.modeled.attempts, 0);
});

async function seedReviewJob(root, id, name) {
  const dir = path.join(root, "data", "jobs", id);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "garment-1.png"), Buffer.from(`fake-png-${id}`));
  const stage = (status) => ({ status, attempts: 1, prompt: null });
  const job = {
    id,
    status: "active",
    metadata: { name, part: "upperbody", color: "#112233", secondaryColor: null, tags: ["test"] },
    stages: {
      crop: { ...stage("approved"), assetUrl: `/api/import/assets/${id}/crop.png` },
      garment: { ...stage("review"), assetUrl: `/api/import/assets/${id}/garment-1.png` },
      // Non-pending so approving garment does not auto-start a modeled Mistral job.
      modeled: stage("failed"),
    },
  };
  await writeFile(path.join(dir, "job.json"), JSON.stringify(job));
  return `import-${id}`;
}

test("model reference photo can be uploaded, converted to PNG, served, and removed via API without restart", async (t) => {
  const sharp = (await import("sharp")).default;
  const { root, request, handler } = await startApi(t, { MISTRAL_API_KEY: "test-mistral", OPENAI_API_KEY: "test-openai" });

  const before = await request({ url: "/api/import/config" });
  assert.equal(before.body.hasModelReference, false);

  const bad = await request({ method: "POST", url: "/api/import/model-reference", body: JSON.stringify({ imageDataUrl: "data:image/png;base64,bm90LWFuLWltYWdl" }) });
  assert.equal(bad.status, 400);
  assert.equal((await request({ url: "/api/import/config" })).body.hasModelReference, false);

  const jpegBytes = await sharp({ create: { width: 120, height: 160, channels: 3, background: { r: 140, g: 110, b: 90 } } }).jpeg().toBuffer();
  const saved = await request({ method: "POST", url: "/api/import/model-reference", body: JSON.stringify({ imageDataUrl: `data:image/jpeg;base64,${jpegBytes.toString("base64")}` }) });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.hasModelReference, true);
  assert.equal(saved.body.modelReference, "data/model-reference.png");
  assert.equal(saved.body.hasMistralApiKey, true);
  assert.equal(saved.body.hasOpenaiApiKey, true);
  assert.equal(saved.body.ready, true, "setup becomes ready immediately after upload without restart");

  const onDiskPath = path.join(root, "data", "model-reference.png");
  assert.equal((await sharp(onDiskPath).metadata()).format, "png", "uploaded JPEG is normalized to PNG on disk");

  const chunks = [];
  const getRes = { headers: {}, statusCode: 200, setHeader(k, v) { this.headers[k] = v; }, end(c) { if (c) chunks.push(Buffer.from(c)); } };
  await handler({ method: "GET", url: "/api/import/model-reference", headers: { host: "localhost:5173" }, async *[Symbol.asyncIterator]() {} }, getRes, () => {});
  assert.equal(getRes.statusCode, 200);
  assert.equal(getRes.headers["Content-Type"], "image/png");
  assert.equal((await sharp(Buffer.concat(chunks)).metadata()).width, 120);

  const missingBody = await request({ method: "POST", url: "/api/import/model-reference", body: JSON.stringify({}) });
  assert.equal(missingBody.status, 400);

  const removed = await request({ method: "DELETE", url: "/api/import/model-reference" });
  assert.equal(removed.status, 200);
  assert.equal(removed.body.hasModelReference, false);
  assert.equal(removed.body.ready, false);
});

test("model reference DELETE refuses custom paths outside dataDir and POST honors custom path", async (t) => {
  const sharp = (await import("sharp")).default;
  const { root, request } = await startApi(t, { WARDROBE_MODEL_REFERENCE: "custom-ref.png" });
  const customPath = path.join(root, "custom-ref.png");
  await sharp({ create: { width: 40, height: 50, channels: 3, background: { r: 10, g: 20, b: 30 } } }).png().toFile(customPath);

  const removed = await request({ method: "DELETE", url: "/api/import/model-reference" });
  assert.equal(removed.status, 400);
  assert.equal((await sharp(customPath).metadata()).width, 40, "custom file must not be deleted");

  const jpegBytes = await sharp({ create: { width: 60, height: 80, channels: 3, background: { r: 50, g: 60, b: 70 } } }).jpeg().toBuffer();
  const saved = await request({ method: "POST", url: "/api/import/model-reference", body: JSON.stringify({ imageDataUrl: `data:image/jpeg;base64,${jpegBytes.toString("base64")}` }) });
  assert.equal(saved.status, 200);
  assert.equal((await sharp(customPath).metadata()).width, 60, "POST writes to configured custom path");
});

test("adjusts crop box from original.png with exact bounds and guards review state", async (t) => {
  const sharp = (await import("sharp")).default;
  const { root, request } = await startApi(t);
  const id = "66666666-6666-4666-8666-666666666666";
  const dir = path.join(root, "data", "jobs", id);
  await mkdir(dir, { recursive: true });

  // Left half red, right half blue so we can verify exact pixel extraction from original.png.
  const original = await sharp({ create: { width: 200, height: 200, channels: 3, background: { r: 220, g: 20, b: 20 } } })
    .composite([{ input: await sharp({ create: { width: 100, height: 200, channels: 3, background: { r: 20, g: 40, b: 230 } } }).png().toBuffer(), left: 100, top: 0 }])
    .png()
    .toBuffer();
  await writeFile(path.join(dir, "original.png"), original);
  await writeFile(path.join(dir, "crop.png"), original);

  const stage = (status) => ({ status, attempts: 0, assetUrl: `/api/import/assets/${id}/crop.png` });
  const job = {
    id,
    status: "active",
    metadata: { name: "Two tone", part: "upperbody", color: "#dc1e1e", tags: [], boundingBox: { x: 0, y: 0, width: 500, height: 1000 } },
    stages: { crop: stage("review"), garment: stage("pending"), modeled: stage("pending") },
    internal: { originalFile: "original.png", cropFile: "crop.png" },
  };
  await writeFile(path.join(dir, "job.json"), JSON.stringify(job));
  const cropUrl = `/api/import/jobs/${id}/crop`;

  const badBody = await request({ method: "PATCH", url: cropUrl, body: JSON.stringify({ boundingBox: "nope" }) });
  assert.equal(badBody.status, 400);

  const patched = await request({ method: "PATCH", url: cropUrl, body: JSON.stringify({ boundingBox: { x: 500, y: 0, width: 500, height: 1000 } }) });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.metadata.boundingBox.x, 500);
  assert.ok(patched.body.stages.crop.assetUrl.includes("?v="));
  assert.equal(patched.body.stages.crop.status, "review");

  const cropMeta = await sharp(path.join(dir, "crop.png")).metadata();
  assert.equal(cropMeta.width, 100);
  assert.equal(cropMeta.height, 200);
  const [r, g, b] = await sharp(path.join(dir, "crop.png")).extract({ left: 50, top: 100, width: 1, height: 1 }).raw().toBuffer();
  assert.ok(b > 200 && r < 60 && g < 80, `expected blue right half, got rgb(${r},${g},${b})`);

  // Out-of-bounds numbers are clamped safely instead of crashing sharp.
  const clamped = await request({ method: "PATCH", url: cropUrl, body: JSON.stringify({ boundingBox: { x: 995, y: 995, width: 5000, height: -10 } }) });
  assert.equal(clamped.status, 200);
  const clampedMeta = await sharp(path.join(dir, "crop.png")).metadata();
  assert.ok(clampedMeta.width >= 1 && clampedMeta.width <= 200);
  assert.ok(clampedMeta.height >= 1 && clampedMeta.height <= 200);

  // Once garment is no longer pending / crop is not in review, crop cannot be changed.
  job.stages.garment.status = "processing";
  await writeFile(path.join(dir, "job.json"), JSON.stringify(job));
  const tooLate = await request({ method: "PATCH", url: cropUrl, body: JSON.stringify({ boundingBox: { x: 0, y: 0, width: 500, height: 1000 } }) });
  assert.equal(tooLate.status, 409);
});

test("persists metadata edits to library.json while protecting immutable fields", async (t) => {
  const { root, request } = await startApi(t);
  const id = await seedReviewJob(root, "22222222-2222-4222-8222-222222222222", "Original tee");
  const approved = await request({ method: "POST", url: `/api/import/jobs/${id.slice(7)}/stages/garment/approve` });
  assert.equal(approved.status, 200);

  const patched = await request({
    method: "PATCH",
    url: `/api/import/wardrobe/${id}`,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "  Indigo Overshirt  ", color: "#ABCDEF", tags: [" Wool ", "Cotton", 42], image: "https://evil.example/x.png", id: "spoofed" }),
  });
  assert.equal(patched.status, 200);

  const onDisk = JSON.parse(await readFile(path.join(root, "data", "library.json"), "utf8"));
  assert.equal(onDisk.length, 1);
  assert.equal(onDisk[0].id, id);
  assert.equal(onDisk[0].name, "Indigo Overshirt");
  assert.equal(onDisk[0].color, "#abcdef");
  assert.deepEqual(onDisk[0].palette, ["#abcdef"]);
  assert.deepEqual(onDisk[0].tags, ["wool", "cotton"]);
  assert.equal(onDisk[0].image, `/api/import/library/${id}-garment.png`);
  assert.equal(onDisk[0].part, "upperbody");

  const missing = await request({ method: "PATCH", url: `/api/import/wardrobe/import-99999999-9999-4999-8999-999999999999`, headers: { "content-type": "application/json" }, body: '{"name":"Nope"}' });
  assert.equal(missing.status, 404);
});

test("keeps the one_piece category instead of falling back to upperbody", async (t) => {
  const { root, request } = await startApi(t);
  const id = await seedReviewJob(root, "33333333-3333-4333-8333-333333333333", "Original dress");
  const approved = await request({ method: "POST", url: `/api/import/jobs/${id.slice(7)}/stages/garment/approve` });
  assert.equal(approved.status, 200);

  const patched = await request({
    method: "PATCH",
    url: `/api/import/wardrobe/${id}`,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ part: "one_piece" }),
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.part, "one_piece");

  const onDisk = JSON.parse(await readFile(path.join(root, "data", "library.json"), "utf8"));
  assert.equal(onDisk[0].part, "one_piece");
});

test("serializes overlapping approvals, edits, and deletes without losing library.json entries", async (t) => {
  const { root, request } = await startApi(t);
  const jobA = "33333333-3333-4333-8333-333333333333";
  const jobB = "44444444-4444-4444-8444-444444444444";
  const idA = await seedReviewJob(root, jobA, "Piece A");
  const idB = await seedReviewJob(root, jobB, "Piece B");

  const [approveA, approveB] = await Promise.all([
    request({ method: "POST", url: `/api/import/jobs/${jobA}/stages/garment/approve` }),
    request({ method: "POST", url: `/api/import/jobs/${jobB}/stages/garment/approve` }),
  ]);
  assert.equal(approveA.status, 200);
  assert.equal(approveB.status, 200);

  const [patchA, patchB] = await Promise.all([
    request({ method: "PATCH", url: `/api/import/wardrobe/${idA}`, headers: { "content-type": "application/json" }, body: '{"name":"Edited A"}' }),
    request({ method: "PATCH", url: `/api/import/wardrobe/${idB}`, headers: { "content-type": "application/json" }, body: '{"name":"Edited B"}' }),
  ]);
  assert.equal(patchA.status, 200);
  assert.equal(patchB.status, 200);

  const [deleteA, listDuring] = await Promise.all([
    request({ method: "DELETE", url: `/api/import/wardrobe/${idA}` }),
    request({ method: "GET", url: "/api/import/wardrobe" }),
  ]);
  assert.equal(deleteA.status, 200);
  assert.equal(listDuring.status, 200);

  const onDisk = JSON.parse(await readFile(path.join(root, "data", "library.json"), "utf8"));
  assert.equal(onDisk.length, 1);
  assert.equal(onDisk[0].id, idB);
  assert.equal(onDisk[0].name, "Edited B");
});

test("library edits made after garment approval survive later modeled approval", async (t) => {
  const { root, request } = await startApi(t);
  const jobId = "55555555-5555-4555-8555-555555555555";
  const id = await seedReviewJob(root, jobId, "AI name");

  const approvedGarment = await request({ method: "POST", url: `/api/import/jobs/${jobId}/stages/garment/approve` });
  assert.equal(approvedGarment.status, 200);

  const patched = await request({
    method: "PATCH",
    url: `/api/import/wardrobe/${id}`,
    body: JSON.stringify({ name: "My own name", color: "#ABCDEF", tags: ["mine"] }),
  });
  assert.equal(patched.status, 200);

  const dir = path.join(root, "data", "jobs", jobId);
  await writeFile(path.join(dir, "modeled-1.png"), Buffer.from("fake-modeled-image"));
  const job = JSON.parse(await readFile(path.join(dir, "job.json"), "utf8"));
  job.stages.modeled = {
    status: "review",
    decision: null,
    attempts: 1,
    assetUrl: `/api/import/assets/${jobId}/modeled-1.png`,
    error: null,
    updatedAt: null,
  };
  await writeFile(path.join(dir, "job.json"), JSON.stringify(job));

  const approvedModeled = await request({ method: "POST", url: `/api/import/jobs/${jobId}/stages/modeled/approve` });
  assert.equal(approvedModeled.status, 200);

  const onDisk = JSON.parse(await readFile(path.join(root, "data", "library.json"), "utf8"));
  const record = onDisk.find((item) => item.id === id);
  assert.ok(record);
  assert.equal(record.name, "My own name");
  assert.equal(record.color, "#abcdef");
  assert.deepEqual(record.tags, ["mine"]);
  assert.equal(record.modeledImage, `/api/import/library/${id}-modeled.png`);
});

test("startup recovery restarts garment generation for crop-approved jobs stuck on pending", async (t) => {
  const sharp = (await import("sharp")).default;
  const root = await mkdtemp(path.join(os.tmpdir(), "wardrobe-recovery-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const id = "88888888-8888-4888-8888-888888888888";
  const dir = path.join(root, "data", "jobs", id);
  await mkdir(dir, { recursive: true });
  const png = await sharp({ create: { width: 16, height: 16, channels: 3, background: { r: 20, g: 40, b: 60 } } }).png().toBuffer();
  await writeFile(path.join(dir, "original.png"), png);
  await writeFile(path.join(dir, "crop.png"), png);
  await writeFile(path.join(dir, "job.json"), JSON.stringify({
    id,
    status: "active",
    metadata: { name: "Recovered piece", part: "upperbody", color: "#112233", secondaryColor: null, tags: [] },
    stages: {
      crop: { status: "approved", decision: "approved", attempts: 0, assetUrl: `/api/import/assets/${id}/crop.png` },
      garment: { status: "pending", decision: null, attempts: 0, assetUrl: null },
      modeled: { status: "pending", decision: null, attempts: 0, assetUrl: null },
    },
    internal: { originalFile: "original.png", cropFile: "crop.png" },
  }));

  let fetchCalls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ error: { message: "upstream failed" } }), { status: 503 });
  });

  const plugin = wardrobeImportApi({ env: { WARDROBE_DATA_DIR: "data", OPENAI_API_KEY: "test-openai" } });
  await plugin.configResolved({ root });

  const deadline = Date.now() + 1500;
  let job;
  while (Date.now() < deadline) {
    job = JSON.parse(await readFile(path.join(dir, "job.json"), "utf8"));
    if (job.stages.garment.attempts >= 1) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(job.stages.garment.attempts >= 1, "startup recovery must restart garment generation");
  assert.equal(job.stages.garment.attempts, 1);
  assert.equal(fetchCalls, 1);
});

test("empty OPENAI_API_KEY env does not fall through to process.env", async (t) => {
  const previous = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "sk-from-shell";
  t.after(() => {
    if (previous === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous;
  });
  const { request } = await startApi(t, { OPENAI_API_KEY: "", IMAGE_PROVIDER: "openai" });
  const res = await request({ url: "/api/import/config" });
  assert.equal(res.status, 200);
  assert.equal(res.body.hasOpenaiApiKey, false);
  assert.equal(res.body.hasImageApiKey, false);
  assert.equal(res.body.ready, false);
});

test("regenerate returns 409 while the stage is still generating and leaves prompt untouched", async (t) => {
  const sharp = (await import("sharp")).default;
  const { root, request } = await startApi(t, { OPENAI_API_KEY: "test-openai" });
  const id = "99999999-9999-4999-8999-999999999991";
  const dir = path.join(root, "data", "jobs", id);
  await mkdir(dir, { recursive: true });
  const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 40, g: 80, b: 120 } } }).png().toBuffer();
  await writeFile(path.join(dir, "original.png"), png);
  await writeFile(path.join(dir, "crop.png"), png);
  await writeFile(path.join(dir, "job.json"), JSON.stringify({
    id,
    status: "active",
    metadata: { name: "Locked tee", part: "upperbody", color: "#112233", secondaryColor: null, tags: [] },
    stages: {
      crop: { status: "review", decision: null, attempts: 0, assetUrl: `/api/import/assets/${id}/crop.png`, error: null },
      garment: { status: "pending", decision: null, attempts: 0, assetUrl: null, error: null, prompt: null },
      modeled: { status: "pending", decision: null, attempts: 0, assetUrl: null, error: null, prompt: null },
    },
    internal: { originalFile: "original.png", cropFile: "crop.png" },
  }));

  const generatedPng = await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 0, g: 255, b: 0 } } })
    .composite([{ input: await sharp({ create: { width: 32, height: 32, channels: 3, background: { r: 200, g: 20, b: 20 } } }).png().toBuffer(), left: 16, top: 16 }])
    .png()
    .toBuffer();

  let releaseFetch;
  const fetchGate = new Promise((resolve) => { releaseFetch = resolve; });
  let fetchStarted;
  const fetchStartedPromise = new Promise((resolve) => { fetchStarted = resolve; });
  t.mock.method(globalThis, "fetch", async () => {
    fetchStarted();
    await fetchGate;
    return new Response(JSON.stringify({ data: [{ b64_json: generatedPng.toString("base64") }] }), { status: 200 });
  });

  const approved = await request({ method: "POST", url: `/api/import/jobs/${id}/stages/crop/approve` });
  assert.equal(approved.status, 200);
  await fetchStartedPromise;

  const regenerated = await request({
    method: "POST",
    url: `/api/import/jobs/${id}/stages/garment/regenerate`,
    body: JSON.stringify({ prompt: "new direction" }),
  });
  assert.equal(regenerated.status, 409);
  const lockedJob = JSON.parse(await readFile(path.join(dir, "job.json"), "utf8"));
  assert.notEqual(lockedJob.stages.garment.prompt, "new direction");

  releaseFetch();
  const deadline = Date.now() + 3000;
  let settled;
  while (Date.now() < deadline) {
    settled = JSON.parse(await readFile(path.join(dir, "job.json"), "utf8"));
    if (["review", "failed"].includes(settled.stages.garment.status)) break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.ok(["review", "failed"].includes(settled.stages.garment.status));
});

test("failed garment cleanup preview can be accepted and approved into the library", async (t) => {
  const sharp = (await import("sharp")).default;
  const { root, request } = await startApi(t);
  const id = "99999999-9999-4999-8999-999999999992";
  const dir = path.join(root, "data", "jobs", id);
  await mkdir(dir, { recursive: true });
  const sourceName = "garment-1-source.png";
  const sourcePng = await sharp({ create: { width: 128, height: 128, channels: 3, background: { r: 0, g: 255, b: 0 } } })
    .composite([{ input: await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 200, g: 20, b: 20 } } }).png().toBuffer(), left: 32, top: 32 }])
    .png()
    .toBuffer();
  await writeFile(path.join(dir, sourceName), sourcePng);
  await writeFile(path.join(dir, "job.json"), JSON.stringify({
    id,
    status: "active",
    metadata: { name: "Cleanup jacket", part: "upperbody", color: "#112233", secondaryColor: null, tags: [] },
    stages: {
      crop: { status: "approved", decision: "approved", attempts: 0, assetUrl: `/api/import/assets/${id}/crop.png` },
      garment: {
        status: "failed",
        decision: null,
        attempts: 1,
        assetUrl: null,
        failedAssetUrl: `/api/import/assets/${id}/${sourceName}`,
        chromaKey: "#00ff00",
        error: "cleanup failed",
      },
      modeled: { status: "failed", decision: null, attempts: 1, assetUrl: null },
    },
    internal: { originalFile: "original.png", cropFile: "crop.png" },
  }));

  const preview = await request({
    method: "POST",
    url: `/api/import/jobs/${id}/stages/garment/cleanup-preview`,
    body: JSON.stringify({ tolerance: 46 }),
  });
  assert.equal(preview.status, 200);
  assert.ok(preview.body.stages.garment.cleanupPreviewUrl);
  assert.equal(typeof preview.body.stages.garment.cleanupDiagnostics.contaminatedPixels, "number");

  const accepted = await request({
    method: "POST",
    url: `/api/import/jobs/${id}/stages/garment/cleanup-accept`,
    body: JSON.stringify({ tolerance: 46 }),
  });
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.stages.garment.status, "review");
  assert.equal(accepted.body.stages.garment.assetUrl, preview.body.stages.garment.cleanupPreviewUrl);

  const approved = await request({ method: "POST", url: `/api/import/jobs/${id}/stages/garment/approve` });
  assert.equal(approved.status, 200);

  const previewName = path.basename(new URL(preview.body.stages.garment.cleanupPreviewUrl, "http://localhost").pathname);
  const previewBytes = await readFile(path.join(dir, previewName));
  const libraryBytes = await readFile(path.join(root, "data", "imported", `import-${id}-garment.png`));
  assert.ok(previewBytes.equals(libraryBytes), "approved library image must match the accepted cleanup preview");
});
