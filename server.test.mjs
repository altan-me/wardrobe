import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.dirname(fileURLToPath(import.meta.url));

async function freePort() {
  const srv = net.createServer();
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const port = srv.address().port;
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

async function waitForServer(child, timeoutMs = 10000) {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("server did not start in time")), timeoutMs);
    let output = "";
    const onData = (chunk) => {
      output += chunk.toString();
      if (output.includes("Wardrobe listening on")) {
        clearTimeout(timer);
        child.stdout.off("data", onData);
        resolve();
      }
    };
    child.stdout.on("data", onData);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited early (${code}): ${output}`));
    });
  });
}

test("standalone server serves static files, loads .env, guards APIs and paths, and exits cleanly on SIGTERM", async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "wardrobe-server-test-"));
  t.after(() => rm(tempDir, { recursive: true, force: true }));

  // Isolated layout mirroring the container image without touching repo .env, data/, or dist/.
  await cp(path.join(repoRoot, "server.mjs"), path.join(tempDir, "server.mjs"));
  await symlink(path.join(repoRoot, "scripts"), path.join(tempDir, "scripts"));
  await symlink(path.join(repoRoot, "node_modules"), path.join(tempDir, "node_modules"));
  await mkdir(path.join(tempDir, "dist", "assets"), { recursive: true });
  await writeFile(path.join(tempDir, "dist", "index.html"), "<!doctype html><div id=\"root\">server-test-shell</div>");
  await writeFile(path.join(tempDir, "dist", "assets", "app.js"), "export const ok = true;\n");
  await writeFile(path.join(tempDir, ".env"), "MISTRAL_API_KEY=dotenv-mistral-key\nOPENAI_API_KEY=dotenv-openai-key\n");

  const port = await freePort();
  const env = { ...process.env, PORT: String(port), HOST: "127.0.0.1", WARDROBE_DATA_DIR: path.join(tempDir, "data") };
  delete env.MISTRAL_API_KEY;
  delete env.OPENAI_API_KEY;

  const child = spawn(process.execPath, [path.join(tempDir, "server.mjs")], { env, stdio: ["ignore", "pipe", "pipe"] });
  t.after(() => { if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); });

  await waitForServer(child);
  const base = `http://127.0.0.1:${port}`;

  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type") || "", /text\/html/);
  assert.match(await page.text(), /server-test-shell/);

  const asset = await fetch(`${base}/assets/app.js`);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("cache-control") || "", /immutable/);

  const config = await (await fetch(`${base}/api/import/config`)).json();
  assert.equal(config.hasMistralApiKey, true, "server should read MISTRAL_API_KEY from .env");
  assert.equal(config.hasOpenaiApiKey, true, "server should read OPENAI_API_KEY from .env");
  assert.deepEqual(await (await fetch(`${base}/api/import/wardrobe`)).json(), []);

  const missingAsset = await fetch(`${base}/assets/missing.js`);
  assert.equal(missingAsset.status, 404);

  const traversal = await fetch(`${base}/..%2f.env`);
  assert.equal(traversal.status, 404);
  assert.doesNotMatch(await traversal.text(), /dotenv-mistral-key/);

  // fetch() ignores custom Host headers per Fetch spec; node:http sends them on the wire.
  const evilHostStatus = await new Promise((resolve, reject) => {
    http.get(`${base}/api/import/wardrobe`, { headers: { Host: "evil.com" } }, (res) => {
      res.resume();
      res.on("end", () => resolve(res.statusCode));
    }).on("error", reject);
  });
  assert.equal(evilHostStatus, 403);

  const start = Date.now();
  child.kill("SIGTERM");
  const [code, signal] = await new Promise((resolve) => child.once("exit", (c, s) => resolve([c, s])));
  const elapsedMs = Date.now() - start;
  assert.equal(signal, null, "process should exit on its own, not be killed by signal");
  assert.equal(code, 0);
  assert.ok(elapsedMs < 3000, `expected graceful stop well under 3s, took ${elapsedMs}ms`);
});
