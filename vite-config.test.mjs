import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import configFactory from "./vite.config.mjs";

const ENV_KEYS = ["AUTH_PASSWORD", "WARDROBE_DATA_DIR", "WARDROBE_MODEL_REFERENCE"];

async function serveConfig(t, envVars) {
  const saved = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const key of ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, { AUTH_PASSWORD: "test-password-123", ...envVars });
  return configFactory({ mode: "development", command: "serve" });
}

function denyOf(config) {
  // Patterns escape glob-special characters; unescape so assertions read as plain paths.
  return config.server.fs.deny.map((pattern) => pattern.replace(/\\(.)/g, "$1"));
}

test("dev server denies the default data directory and model reference", async (t) => {
  const config = await serveConfig(t, { WARDROBE_DATA_DIR: "data" });
  const deny = denyOf(config);
  assert.ok(deny.includes(".env"), "Vite default .env deny is preserved");
  assert.ok(deny.some((pattern) => pattern.endsWith("/data/**")), `data dir must be denied: ${deny.join(", ")}`);
  assert.ok(deny.some((pattern) => pattern.endsWith("/model-reference.png")), "model reference must be denied");
});

test("dev server denies known data entries when the data dir is the project root", async (t) => {
  const config = await serveConfig(t, { WARDROBE_DATA_DIR: "." });
  const deny = denyOf(config);
  for (const suffix of ["/.auth-sessions.json", "/library.json", "/looks.json", "/jobs/**", "/imported/**", "/outfit-images/**"]) {
    assert.ok(deny.some((pattern) => pattern.endsWith(suffix)), `root data entry ${suffix} must be denied: ${deny.join(", ")}`);
  }
  const broad = deny.filter((pattern) => pattern.endsWith("/**") && pattern !== "**/.git/**");
  assert.ok(
    broad.every((pattern) => ["/jobs/**", "/imported/**", "/outfit-images/**"].some((suffix) => pattern.endsWith(suffix))),
    `no broad root pattern may be denied (it would block the app): ${broad.join(", ")}`,
  );
});

test("dev server does not deny the project when the data dir is above the root", async (t) => {
  const config = await serveConfig(t, { WARDROBE_DATA_DIR: ".." });
  const deny = denyOf(config);
  const broad = deny.filter((pattern) => pattern.endsWith("/**") && pattern !== "**/.git/**");
  assert.deepEqual(broad, [], `ancestor data dir must not produce a broad deny pattern: ${deny.join(", ")}`);
  assert.ok(deny.some((pattern) => pattern.endsWith("/model-reference.png")), "model reference must still be denied");
  assert.ok(path.isAbsolute(process.cwd()));
});
