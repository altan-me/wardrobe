import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { analyzeGarments } from "./mistral-api.mjs";

function solidPng(width, height, rgb) {
  return sharp({ create: { width, height, channels: 3, background: rgb } }).png().toBuffer();
}

test("analyzeGarments posts vision request to Mistral chat completions with schema and reasoning_effort high", async (t) => {
  const calls = [];
  const items = Array.from({ length: 10 }, (_, i) => ({
    name: `Item ${i}`, part: "upperbody", color: "#112233", secondaryColor: null, tags: ["cotton"], boundingBox: { x: 0, y: 0, width: 100, height: 100 },
  }));
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items }) } }] }), { status: 200 });
  });

  const result = await analyzeGarments({ key: "sk-mistral-test", model: "mistral-small-latest", image: await solidPng(20, 20, { r: 1, g: 2, b: 3 }) });
  assert.equal(result.length, 8);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.mistral.ai/v1/chat/completions");
  assert.equal(calls[0].init.headers.Authorization, "Bearer sk-mistral-test");
  const body = JSON.parse(calls[0].init.body);
  assert.equal(body.reasoning_effort, "high");
  assert.equal(body.temperature, undefined);
  assert.equal(body.response_format.json_schema.strict, true);
  assert.ok(body.messages[1].content[1].image_url.startsWith("data:image/png;base64,"));
});

test("analyzeGarments defaults to mistral-large-4 with high reasoning and supports effort override", async (t) => {
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    return new Response(JSON.stringify({
      choices: [{ message: { content: [
        { type: "thinking", thinking: [{ type: "text", text: "Looking at the garment..." }] },
        { type: "text", text: '{"items":[{"name":"Jacket","part":"wholebody_up","color":"#223344","secondaryColor":null,"tags":[],"boundingBox":{"x":10,"y":20,"width":300,"height":400}}]}' },
      ] } }],
    }), { status: 200 });
  });
  const image = await solidPng(10, 10, { r: 1, g: 1, b: 1 });
  const result = await analyzeGarments({ key: "k", image });
  assert.equal(bodies[0].model, "mistral-large-4");
  assert.equal(bodies[0].reasoning_effort, "high");
  assert.equal(bodies[0].temperature, undefined);
  assert.equal(bodies[0].max_tokens, 16000);
  assert.equal(result[0].name, "Jacket");

  await analyzeGarments({ key: "k", image, reasoningEffort: "low" });
  assert.equal(bodies[1].reasoning_effort, "low");
});

test("analyzeGarments retries once with lower reasoning when output is truncated or invalid", async (t) => {
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    bodies.push(JSON.parse(init.body));
    if (bodies.length === 1) {
      return new Response(JSON.stringify({
        choices: [{ finish_reason: "length", message: { content: [{ type: "text", text: '{"items":[{"name":"Jacket","part":' }] } }],
      }), { status: 200 });
    }
    return new Response(JSON.stringify({
      choices: [{ finish_reason: "stop", message: { content: '```json\n{"items":[{"name":"Coat","part":"wholebody_up","color":"#111111","secondaryColor":null,"tags":[],"boundingBox":{"x":0,"y":0,"width":500,"height":500}}]}\n```' } }],
    }), { status: 200 });
  });
  const result = await analyzeGarments({ key: "k", model: "mistral-large-4", image: await solidPng(10, 10, { r: 1, g: 1, b: 1 }) });
  assert.equal(bodies.length, 2, "one retry after truncated JSON");
  assert.equal(bodies[0].reasoning_effort, "high");
  assert.equal(bodies[1].reasoning_effort, "low");
  assert.equal(bodies[1].max_tokens, 16000);
  assert.equal(result[0].name, "Coat");
});

test("analyzeGarments does not retry 4xx responses and surfaces provider message", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401, headers: { "content-type": "application/json" } });
  });
  await assert.rejects(
    analyzeGarments({ key: "k", model: "mistral-large-4", image: await solidPng(10, 10, { r: 1, g: 1, b: 1 }) }),
    /Unauthorized/,
  );
  assert.equal(calls, 1, "401 must not be retried");
});

test("analyzeGarments caps exhausted 429 retries at four total fetch calls", async (t) => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls += 1;
    return new Response(JSON.stringify({ message: "Rate limit exceeded" }), { status: 429, headers: { "content-type": "application/json", "retry-after": "0.001" } });
  });
  await assert.rejects(
    analyzeGarments({ key: "k", model: "mistral-large-4", image: await solidPng(10, 10, { r: 1, g: 1, b: 1 }) }),
    /Rate limit exceeded/,
  );
  assert.equal(calls, 4, "inner retries make 4 attempts total with no outer retry");
});

test("analyzeGarments handles chunk content and omits reasoning_effort for non-small models", async (t) => {
  let sentBody;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    sentBody = JSON.parse(init.body);
    return new Response(JSON.stringify({
      choices: [{ message: { content: [
        { type: "thinking", thinking: [{ type: "text", text: "thinking..." }] },
        { type: "text", text: '{"items":[{"name":"Hat","part":"accessories_up","color":"#000000","secondaryColor":null,"tags":[],"boundingBox":{"x":1,"y":2,"width":30,"height":40}}]}' },
      ] } }],
    }), { status: 200 });
  });
  const result = await analyzeGarments({ key: "k", model: "ministral-14b-latest", image: await solidPng(10, 10, { r: 0, g: 0, b: 0 }) });
  assert.equal(sentBody.reasoning_effort, undefined);
  assert.equal(sentBody.temperature, 0);
  assert.equal(result[0].name, "Hat");
});
