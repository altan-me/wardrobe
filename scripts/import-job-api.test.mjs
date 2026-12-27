import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { wardrobeImportApi } from "./import-job-api.mjs";

async function startApi(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "wardrobe-api-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let handler;
  const plugin = wardrobeImportApi({ env: { WARDROBE_DATA_DIR: "data" } });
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

  return { root, request };
}

test("rejects non-local Host headers before touching the import API", async (t) => {
  const { request } = await startApi(t);
  for (const host of ["evil.com", "evil.com:5173", "192.168.1.50:5173"]) {
    const res = await request({ headers: { host } });
    assert.equal(res.status, 403, `Host ${host} should be forbidden`);
  }
  for (const host of ["localhost:5173", "127.0.0.1:5173", "[::1]:5173"]) {
    const res = await request({ headers: { host } });
    assert.equal(res.status, 200, `Host ${host} should be allowed`);
    assert.deepEqual(res.body, []);
  }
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
