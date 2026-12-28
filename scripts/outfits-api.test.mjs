import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import sharp from "sharp";
import { wardrobeImportApi } from "./import-job-api.mjs";

function solidPng(width, height, rgb) {
  return sharp({ create: { width, height, channels: 3, background: rgb } }).png().toBuffer();
}

async function startOutfitServer(t, { openaiKey = "sk-openai-test" } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), "wardrobe-outfits-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));

  const importedDir = path.join(root, "data", "imported");
  await mkdir(importedDir, { recursive: true });
  const colors = [{ r: 200, g: 30, b: 30 }, { r: 20, g: 40, b: 180 }, { r: 30, g: 160, b: 60 }];
  const ids = ["import-11111111-1111-4111-8111-111111111111", "import-22222222-2222-4222-8222-222222222222", "import-33333333-3333-4333-8333-333333333333"];
  const records = [];
  for (let i = 0; i < ids.length; i += 1) {
    const fileName = `${ids[i]}-garment.png`;
    await writeFile(path.join(importedDir, fileName), await solidPng(32, 32, colors[i]));
    records.push({
      id: ids[i], name: ["Red Tee", "Blue Jeans", "Green Jacket"][i], part: ["upperbody", "lowerbody", "wholebody_up"][i],
      color: "#000000", secondaryColor: null, palette: [], tags: [],
      image: `/api/import/library/${fileName}`, thumbnail: `/api/import/library/${fileName}`, modeledImage: null, importJobId: ids[i].slice(7),
    });
  }
  await writeFile(path.join(root, "data", "library.json"), JSON.stringify(records));
  await writeFile(path.join(root, "data", "model-reference.png"), await solidPng(48, 64, { r: 160, g: 130, b: 110 }));

  let handler;
  const plugin = wardrobeImportApi({ env: { WARDROBE_DATA_DIR: "data", OPENAI_API_KEY: openaiKey, MISTRAL_API_KEY: "sk-mistral" } });
  await plugin.configResolved({ root });
  plugin.configureServer({ middlewares: { use(fn) { handler = fn; } } });

  const request = async (method, url, body) => {
    const req = {
      method,
      url,
      headers: { host: "localhost:5173", "content-type": "application/json" },
      async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(JSON.stringify(body)); },
    };
    const chunks = [];
    const res = {
      headers: {}, statusCode: 200,
      setHeader(k, v) { this.headers[k] = v; },
      end(chunk) { if (chunk) chunks.push(Buffer.from(chunk)); },
    };
    await handler(req, res, () => {});
    const buffer = Buffer.concat(chunks);
    const isJson = String(res.headers["Content-Type"] || "").startsWith("application/json");
    return { status: res.statusCode, headers: res.headers, buffer, json: isJson ? JSON.parse(buffer.toString() || "{}") : null };
  };

  return { root, ids, request };
}

async function waitForOutfit(request, id, predicate, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await request("GET", `/api/import/outfits/${id}`);
    if (predicate(res.json)) return res.json;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("Timed out waiting for outfit state change");
}

test("outfits CRUD validates pieces and persists in data/looks.json", async (t) => {
  const { root, ids, request } = await startOutfitServer(t);

  assert.equal((await request("POST", "/api/import/outfits", { itemIds: [ids[0]] })).status, 400);
  assert.equal((await request("POST", "/api/import/outfits", { itemIds: [ids[0], "import-does-not-exist"] })).status, 400);
  assert.equal((await request("POST", "/api/import/outfits", { itemIds: "bad" })).status, 400);

  const created = await request("POST", "/api/import/outfits", { name: "  Weekend Look  ", note: " Casual ", itemIds: [ids[0], ids[1]] });
  assert.equal(created.status, 201);
  assert.equal(created.json.name, "Weekend Look");
  assert.equal(created.json.note, "Casual");
  assert.deepEqual(created.json.itemIds, [ids[0], ids[1]]);
  assert.equal(created.json.modeledImage, null);
  assert.equal(created.json.status, "ready");

  const onDisk = JSON.parse(await readFile(path.join(root, "data", "looks.json"), "utf8"));
  assert.equal(onDisk.length, 1);
  assert.equal((await request("GET", "/api/import/outfits")).json.length, 1);

  const patched = await request("PATCH", `/api/import/outfits/${created.json.id}`, { name: "Date Night" });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.name, "Date Night");
  assert.equal(patched.json.itemIds.length, 2);
});

test("outfit generation sends native multi-image edit, serves image, and delete keeps clothes", async (t) => {
  const { root, ids, request } = await startOutfitServer(t);
  const generatedPng = await solidPng(64, 64, { r: 10, g: 20, b: 220 });
  const forms = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.ok(url.endsWith("/images/edits"), `expected OpenAI images endpoint, got ${url}`);
    forms.push(init.body);
    return new Response(JSON.stringify({ data: [{ b64_json: generatedPng.toString("base64") }] }), { status: 200 });
  });

  const created = await request("POST", "/api/import/outfits", { name: "Full Look", itemIds: [ids[0], ids[1], ids[2]] });
  const id = created.json.id;
  const started = await request("POST", `/api/import/outfits/${id}/generate`, { prompt: "soft studio light" });
  assert.equal(started.status, 202);
  assert.equal(started.json.status, "generating");

  const finished = await waitForOutfit(request, id, (o) => o.status === "ready" || o.status === "failed");
  assert.equal(finished.status, "ready", `generation failed: ${finished.error}`);
  assert.equal(forms.length, 1);
  assert.equal(forms[0].getAll("image[]").length, 4, "1 model reference + 3 garments sent natively");
  assert.equal(forms[0].get("size"), "1024x1024");
  const prompt = forms[0].get("prompt");
  assert.ok(prompt.includes("Red Tee") && prompt.includes("Blue Jeans") && prompt.includes("Green Jacket") && prompt.includes("soft studio light"));

  assert.ok(finished.modeledImage.startsWith("/api/import/outfit-assets/"));
  const assetPath = new URL(finished.modeledImage, "http://localhost").pathname;
  const assetRes = await request("GET", assetPath);
  assert.equal(assetRes.status, 200);
  assert.equal(assetRes.headers["Content-Type"], "image/png");
  assert.equal((await sharp(assetRes.buffer).metadata()).format, "png");

  // DELETE removes outfit + its modeled image only, never wardrobe items.
  assert.equal((await request("DELETE", `/api/import/outfits/${id}`)).status, 200);
  assert.deepEqual(await request("GET", "/api/import/outfits").then((r) => r.json), []);
  await assert.rejects(stat(path.join(root, "data", "outfit-images", `${id}.png`)), /ENOENT/);
  const remainingWardrobe = JSON.parse(await readFile(path.join(root, "data", "library.json"), "utf8"));
  assert.equal(remainingWardrobe.length, 3);
  await stat(path.join(root, "data", "imported", `${ids[0]}-garment.png`));
});

test("outfit generation lock prevents double spend and failed regen keeps previous image", async (t) => {
  const { ids, request } = await startOutfitServer(t);
  const generatedPng = await solidPng(32, 32, { r: 50, g: 60, b: 70 });
  let calls = 0;
  let failNext = false;
  t.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 80));
    if (failNext) return new Response(JSON.stringify({ error: { message: "provider overloaded" } }), { status: 503 });
    return new Response(JSON.stringify({ data: [{ b64_json: generatedPng.toString("base64") }] }), { status: 200 });
  });

  const id = (await request("POST", "/api/import/outfits", { itemIds: [ids[0], ids[1]] })).json.id;
  const [first, second] = await Promise.all([
    request("POST", `/api/import/outfits/${id}/generate`, {}),
    request("POST", `/api/import/outfits/${id}/generate`, {}),
  ]);
  assert.equal(first.status, 202);
  assert.equal(second.status, 202);
  const afterFirst = await waitForOutfit(request, id, (o) => o.status === "ready");
  assert.equal(calls, 1, "concurrent generate requests must share one OpenAI call");
  const savedImageUrl = afterFirst.modeledImage;

  failNext = true;
  await request("POST", `/api/import/outfits/${id}/generate`, {});
  const afterFail = await waitForOutfit(request, id, (o) => o.status === "failed");
  assert.ok(afterFail.error);
  assert.ok(afterFail.modeledImage, "previous modeled image is kept when regeneration fails");
  assert.equal(afterFail.modeledImage, savedImageUrl);
});

test("outfit generation requires OPENAI_API_KEY before queuing", async (t) => {
  const { ids, request } = await startOutfitServer(t, { openaiKey: "" });
  const id = (await request("POST", "/api/import/outfits", { itemIds: [ids[0], ids[1]] })).json.id;
  const res = await request("POST", `/api/import/outfits/${id}/generate`, {});
  assert.equal(res.status, 503);
  assert.match(res.json.error, /OPENAI_API_KEY/);
});

test("deleting an outfit while its modeled image is generating does not leave an orphan image", async (t) => {
  const { root, ids, request } = await startOutfitServer(t);
  const generatedPng = await solidPng(64, 64, { r: 30, g: 120, b: 220 });
  const unhandled = [];
  const onUnhandled = (err) => unhandled.push(err);
  process.on("unhandledRejection", onUnhandled);
  t.after(() => process.removeListener("unhandledRejection", onUnhandled));

  let releaseFetch;
  const fetchGate = new Promise((resolve) => { releaseFetch = resolve; });
  let fetchStarted;
  const fetchStartedPromise = new Promise((resolve) => { fetchStarted = resolve; });
  t.mock.method(globalThis, "fetch", async () => {
    fetchStarted();
    await fetchGate;
    return new Response(JSON.stringify({ data: [{ b64_json: generatedPng.toString("base64") }] }), { status: 200 });
  });

  const created = await request("POST", "/api/import/outfits", { name: "Race Look", itemIds: [ids[0], ids[1]] });
  const id = created.json.id;
  const started = await request("POST", `/api/import/outfits/${id}/generate`, {});
  assert.equal(started.status, 202);
  await fetchStartedPromise;

  const deleted = await request("DELETE", `/api/import/outfits/${id}`);
  assert.equal(deleted.status, 200);

  releaseFetch();
  await new Promise((resolve) => setTimeout(resolve, 300));
  t.mock.restoreAll();

  assert.deepEqual(unhandled, [], "deleting an outfit mid-generation must not cause unhandled rejections");
  await assert.rejects(stat(path.join(root, "data", "outfit-images", `${id}.png`)), /ENOENT/);
  const looks = JSON.parse(await readFile(path.join(root, "data", "looks.json"), "utf8"));
  assert.deepEqual(looks, []);
});

test("PATCH outfit can clear the name to an empty string", async (t) => {
  const { root, ids, request } = await startOutfitServer(t);
  const created = await request("POST", "/api/import/outfits", { name: "Initial Look", itemIds: [ids[0], ids[1]] });
  const id = created.json.id;
  const patched = await request("PATCH", `/api/import/outfits/${id}`, { name: "   " });
  assert.equal(patched.status, 200);
  assert.equal(patched.json.name, "");
  const onDisk = JSON.parse(await readFile(path.join(root, "data", "looks.json"), "utf8"));
  assert.equal(onDisk[0].name, "");

  const renamed = await request("PATCH", `/api/import/outfits/${id}`, { name: "Keep Me" });
  assert.equal(renamed.json.name, "Keep Me");
  const nulled = await request("PATCH", `/api/import/outfits/${id}`, { name: null });
  assert.equal(nulled.status, 200);
  assert.equal(nulled.json.name, "Keep Me", "non-string name input must keep the current name");
});
