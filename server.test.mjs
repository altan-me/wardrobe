import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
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

function httpRequest(base, { method = "GET", path: reqPath = "/", headers = {}, body } = {}) {
  const url = new URL(reqPath, base);
  return new Promise((resolve, reject) => {
    const req = http.request({ method, hostname: url.hostname, port: url.port, path: url.pathname, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

test("standalone server serves static shell, enforces auth, allows LAN Host, guards paths, and exits on SIGTERM", async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "wardrobe-server-test-"));
  t.after(() => rm(tempDir, { recursive: true, force: true }));

  // Isolated layout mirroring the container image without touching repo .env, data/, or dist/.
  await cp(path.join(repoRoot, "server.mjs"), path.join(tempDir, "server.mjs"));
  await symlink(path.join(repoRoot, "scripts"), path.join(tempDir, "scripts"));
  await symlink(path.join(repoRoot, "node_modules"), path.join(tempDir, "node_modules"));
  await mkdir(path.join(tempDir, "dist", "assets"), { recursive: true });
  await writeFile(path.join(tempDir, "dist", "index.html"), "<!doctype html><div id=\"root\">server-test-shell</div>");
  await writeFile(path.join(tempDir, "dist", "assets", "app.js"), "export const ok = true;\n");
  await writeFile(path.join(tempDir, ".env"), "MISTRAL_API_KEY=dotenv-mistral-key\nOPENAI_API_KEY=dotenv-openai-key\nAUTH_PASSWORD=dotenv-auth-secret\n");

  const port = await freePort();
  const env = { ...process.env, PORT: String(port), HOST: "0.0.0.0", WARDROBE_DATA_DIR: path.join(tempDir, "data") };
  delete env.MISTRAL_API_KEY;
  delete env.OPENAI_API_KEY;
  delete env.AUTH_PASSWORD;
  delete env.AUTH_USERNAME;

  // cwd: tempDir stops Bun auto-loading the repo .env into the spawned server.
  const child = spawn(process.execPath, [path.join(tempDir, "server.mjs")], { env, cwd: tempDir, stdio: ["ignore", "pipe", "pipe"] });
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

  // APIs are locked down until a session cookie is presented.
  assert.equal((await fetch(`${base}/api/import/config`)).status, 401);
  assert.equal((await fetch(`${base}/api/import/wardrobe`)).status, 401);

  const badLogin = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "nope" }),
  });
  assert.equal(badLogin.status, 401);

  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: base },
    body: JSON.stringify({ username: "admin", password: "dotenv-auth-secret" }),
  });
  assert.equal(login.status, 200);
  const cookie = (login.headers.get("set-cookie") || "").split(";")[0];
  assert.ok(cookie.startsWith("wardrobe_session="));

  const configRes = await fetch(`${base}/api/import/config`, { headers: { Cookie: cookie } });
  assert.equal(configRes.status, 200);
  const config = await configRes.json();
  assert.equal(config.hasMistralApiKey, true, "server should read MISTRAL_API_KEY from .env");
  assert.equal(config.hasOpenaiApiKey, true, "server should read OPENAI_API_KEY from .env");
  assert.deepEqual(await (await fetch(`${base}/api/import/wardrobe`, { headers: { Cookie: cookie } })).json(), []);

  const missingAsset = await fetch(`${base}/assets/missing.js`);
  assert.equal(missingAsset.status, 404);

  const traversal = await fetch(`${base}/..%2f.env`, { headers: { Cookie: cookie } });
  assert.equal(traversal.status, 404);
  assert.doesNotMatch(await traversal.text(), /dotenv-mistral-key/);

  // LAN access: a phone hitting http://<lan-ip>:<port> sends that IP in Host and Origin.
  const lanPage = await httpRequest(base, {
    path: "/api/import/wardrobe",
    headers: { Host: `192.168.1.50:${port}`, Cookie: cookie },
  });
  assert.equal(lanPage.status, 200);

  const lanPost = await httpRequest(base, {
    method: "PATCH",
    path: "/api/import/wardrobe/import-00000000-0000-0000-0000-000000000000",
    headers: {
      Host: `192.168.1.50:${port}`,
      Origin: `http://192.168.1.50:${port}`,
      Cookie: cookie,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name: "Test" }),
  });
  assert.equal(lanPost.status, 404, "LAN Origin matching LAN Host passes CSRF guard and reaches route handler (404 unknown item)");

  // Unauthenticated request is rejected regardless of Host header.
  const noCookieLan = await httpRequest(base, { path: "/api/import/wardrobe", headers: { Host: "evil.example" } });
  assert.equal(noCookieLan.status, 401);

  // Malformed request-target URLs must not crash the process (no auth needed to send them).
  const rawStatus = await new Promise((resolve, reject) => {
    let raw = "";
    const sock = net.createConnection(port, "127.0.0.1", () => {
      sock.write("GET http://[bad HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
    });
    sock.on("data", (chunk) => { raw += chunk.toString(); });
    sock.on("end", () => resolve(raw.split("\r\n")[0]));
    sock.on("error", reject);
  });
  assert.match(rawStatus, /400 Bad Request/);
  assert.equal((await fetch(`${base}/`)).status, 200, "server must still be alive after malformed URL");
  assert.equal((await fetch(`${base}/api/import/wardrobe`)).status, 401);

  // Logout revokes the session server-side.
  const logout = await fetch(`${base}/api/auth/logout`, { method: "POST", headers: { Cookie: cookie } });
  assert.equal(logout.status, 200);
  assert.equal((await fetch(`${base}/api/import/wardrobe`, { headers: { Cookie: cookie } })).status, 401);

  const start = Date.now();
  child.kill("SIGTERM");
  const [code, signal] = await new Promise((resolve) => child.once("exit", (c, s) => resolve([c, s])));
  const elapsedMs = Date.now() - start;
  assert.equal(signal, null, "process should exit on its own, not be killed by signal");
  assert.equal(code, 0);
  assert.ok(elapsedMs < 3000, `expected graceful stop well under 3s, took ${elapsedMs}ms`);
});

test("standalone server refuses to start without AUTH_PASSWORD", async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "wardrobe-server-noauth-"));
  t.after(() => rm(tempDir, { recursive: true, force: true }));
  await cp(path.join(repoRoot, "server.mjs"), path.join(tempDir, "server.mjs"));
  await symlink(path.join(repoRoot, "scripts"), path.join(tempDir, "scripts"));
  await symlink(path.join(repoRoot, "node_modules"), path.join(tempDir, "node_modules"));

  const env = { ...process.env, PORT: String(await freePort()), WARDROBE_DATA_DIR: path.join(tempDir, "data") };
  delete env.AUTH_PASSWORD;

  const child = spawn(process.execPath, [path.join(tempDir, "server.mjs")], { env, cwd: tempDir, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr += chunk.toString(); });
  const [code] = await new Promise((resolve) => child.once("exit", (...args) => resolve(args)));
  assert.equal(code, 1);
  assert.match(stderr, /AUTH_PASSWORD is required/);
});

test("Dockerfile runtime copy includes every module reachable from server.mjs", async () => {
  const dockerfile = await readFile(path.join(repoRoot, "Dockerfile"), "utf8");
  const seen = new Set();
  const queue = [path.join(repoRoot, "server.mjs")];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = await readFile(file, "utf8");
    for (const match of source.matchAll(/(?:from|import)\s+"(\.[^"]+)"/g)) {
      if (!match[1].endsWith(".mjs")) continue;
      queue.push(path.resolve(path.dirname(file), match[1]));
    }
  }
  const scriptModules = [...seen]
    .filter((file) => path.dirname(file) === path.join(repoRoot, "scripts"))
    .map((file) => path.basename(file));
  assert.ok(scriptModules.includes("chroma.mjs"), `expected chroma.mjs in import graph, got ${scriptModules.join(", ")}`);
  for (const name of scriptModules) {
    assert.ok(dockerfile.includes(`scripts/${name}`), `Dockerfile must copy scripts/${name}`);
  }
});
