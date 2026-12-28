import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { wardrobeImportApi } from "./scripts/import-job-api.mjs";
import { createAuth } from "./scripts/auth.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(root, "dist");

// Load local .env for `bun start` without overriding real environment variables (container -e / --env-file still win).
try { process.loadEnvFile(path.join(root, ".env")); } catch (error) { if (error.code !== "ENOENT") throw error; }

// Fail closed: never bind a network port without a login password configured.
let auth;
try {
  auth = createAuth({
    password: process.env.AUTH_PASSWORD,
    username: process.env.AUTH_USERNAME,
    dataDir: path.resolve(root, process.env.WARDROBE_DATA_DIR || "data"),
  });
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

const plugin = wardrobeImportApi({ env: process.env });
let apiHandler;
await plugin.configResolved({ root });
plugin.configureServer({ middlewares: { use(fn) { apiHandler = fn; } } });

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

async function serveStatic(req, res, pathname) {
  let relPath;
  try { relPath = decodeURIComponent(pathname).replace(/^\/+/, ""); }
  catch { res.statusCode = 400; return res.end("Bad request"); }

  const candidate = path.resolve(distDir, relPath);
  const insideDist = candidate === distDir || candidate.startsWith(distDir + path.sep);
  let filePath = insideDist ? candidate : null;
  let isFile = false;
  if (filePath) {
    try { isFile = (await stat(filePath)).isFile(); }
    catch { isFile = false; }
  }

  // SPA fallback for page navigations only (never serve index.html for missing asset files).
  if (!isFile) {
    const lastSegment = relPath.split("/").pop() || "";
    if (req.method !== "GET" && req.method !== "HEAD") { res.statusCode = 405; return res.end("Method not allowed"); }
    if (lastSegment.includes(".")) { res.statusCode = 404; return res.end("Not found"); }
    filePath = path.join(distDir, "index.html");
  }

  try {
    const bytes = await readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    res.statusCode = 200;
    res.setHeader("Content-Type", MIME_TYPES[ext] || "application/octet-stream");
    res.setHeader("Cache-Control", ext === ".html" || filePath.endsWith("sw.js") ? "no-cache" : filePath.includes(`${path.sep}assets${path.sep}`) ? "public, max-age=31536000, immutable" : "public, max-age=3600");
    if (req.method === "HEAD") return res.end();
    return res.end(bytes);
  } catch {
    res.statusCode = 404;
    return res.end("Not found");
  }
}

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || "0.0.0.0";

const server = createServer((req, res) => {
  auth.middleware(req, res, async () => {
    const url = new URL(req.url || "/", "http://localhost");
    if (url.pathname.startsWith("/api/")) {
      return apiHandler(req, res, () => {
        res.statusCode = 404;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ error: "Not found" }));
      });
    }
    return serveStatic(req, res, url.pathname);
  }).catch(() => {
    // Last-resort guard so an unexpected rejection never crashes the process.
    if (res.headersSent) return res.destroy();
    res.statusCode = 500;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.end("Internal server error");
  });
});

server.listen(port, host, () => {
  console.log(`Wardrobe listening on http://${host}:${port} (login required)`);
});

// Container runtimes signal PID 1 with SIGTERM; handle it explicitly so stop/restart exits cleanly without SIGKILL.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    server.closeIdleConnections?.();
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
