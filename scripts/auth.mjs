import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

const COOKIE_NAME = "wardrobe_session";
const COOKIE_MAX_AGE_SECONDS = 400 * 24 * 60 * 60; // 400 days (browser cookie cap), refreshed on every app open
const LOGIN_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const MAX_LOGIN_FAILURES = 5;

// Same-origin guard for cookie-authenticated requests (LAN IPs, localhost, and mDNS names all work).
export function isSameOrigin(req) {
  if (String(req.headers["sec-fetch-site"] || "").toLowerCase() === "cross-site") return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const host = String(req.headers.host || "").toLowerCase();
    return Boolean(host) && new URL(origin).host.toLowerCase() === host;
  } catch {
    return false;
  }
}

function readCookie(header, name) {
  for (const part of String(header || "").split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      try { return decodeURIComponent(part.slice(eq + 1).trim()); }
      catch { return null; }
    }
  }
  return null;
}

function json(res, status, value, headers = {}) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  for (const [name, value] of Object.entries(headers)) res.setHeader(name, value);
  res.end(JSON.stringify(value));
}

async function readJsonBody(req, limit = 16 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error("Request body too large"), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); }
  catch { throw Object.assign(new Error("Expected a JSON request body"), { status: 400 }); }
}

export function createAuth({ password, username = "admin", dataDir = "" } = {}) {
  if (typeof password !== "string" || !password) {
    throw new Error("AUTH_PASSWORD is required. Set a strong password in .env (see .env.example) before starting Wardrobe.");
  }
  if (password.length < 8) {
    throw new Error("AUTH_PASSWORD must be at least 8 characters long (see .env.example).");
  }
  const effectiveUsername = String(username || "admin").trim() || "admin";
  const salt = randomBytes(16);
  const expectedPassHash = scryptSync(password, salt, 32);
  const expectedUserHash = createHash("sha256").update(effectiveUsername).digest();
  // Identifies the current password without storing it, so changing AUTH_PASSWORD revokes saved sessions.
  const passwordTag = createHmac("sha256", password).update("wardrobe-session-store-v1").digest("hex");
  const sessionsFile = dataDir ? path.join(dataDir, ".auth-sessions.json") : null;

  const sessions = new Set(); // valid session tokens; never expire until logout or password change
  const failures = new Map(); // ip -> { count, resetAt }

  if (sessionsFile) {
    try {
      const saved = JSON.parse(readFileSync(sessionsFile, "utf8"));
      if (saved?.passwordTag === passwordTag && Array.isArray(saved.tokens)) {
        for (const token of saved.tokens) if (typeof token === "string" && token) sessions.add(token);
      }
    } catch (error) {
      if (error.code !== "ENOENT") console.warn(`Could not read saved sessions: ${error.message}`);
    }
  }

  function saveSessions() {
    if (!sessionsFile) return;
    try {
      mkdirSync(dataDir, { recursive: true });
      const tmp = `${sessionsFile}.${randomBytes(4).toString("hex")}.tmp`;
      writeFileSync(tmp, JSON.stringify({ passwordTag, tokens: [...sessions] }), { mode: 0o600 });
      renameSync(tmp, sessionsFile);
    } catch (error) {
      console.warn(`Could not save sessions: ${error.message}`);
    }
  }

  function isValidSession(req) {
    const token = readCookie(req.headers.cookie, COOKIE_NAME);
    return Boolean(token) && sessions.has(token);
  }

  function sessionCookie(token, req, maxAgeSeconds) {
    const parts = [`${COOKIE_NAME}=${token}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSeconds}`];
    if (req.socket?.encrypted) parts.push("Secure");
    return parts.join("; ");
  }

  async function middleware(req, res, next) {
    try {
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Referrer-Policy", "same-origin");
      const { pathname } = new URL(req.url || "/", "http://localhost");

      if (pathname === "/api/auth/session" && req.method === "GET") {
        const authenticated = isValidSession(req);
        const headers = authenticated ? { "Set-Cookie": sessionCookie(readCookie(req.headers.cookie, COOKIE_NAME), req, COOKIE_MAX_AGE_SECONDS) } : {};
        return json(res, 200, { authenticated, username: effectiveUsername }, headers);
      }

      if (pathname === "/api/auth/login" && req.method === "POST") {
        if (!isSameOrigin(req)) return json(res, 403, { error: "Forbidden origin" });
        if (!String(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
          return json(res, 415, { error: "Expected application/json" });
        }
        const ip = req.socket?.remoteAddress || "unknown";
        const now = Date.now();
        const record = failures.get(ip);
        if (record && record.resetAt > now && record.count >= MAX_LOGIN_FAILURES) {
          const retryAfter = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
          return json(res, 429, { error: "Too many sign-in attempts. Try again later." }, { "Retry-After": String(retryAfter) });
        }

        const input = await readJsonBody(req);
        const candidatePassHash = scryptSync(String(input?.password ?? "").slice(0, 1024), salt, 32);
        const candidateUserHash = createHash("sha256").update(String(input?.username ?? "").slice(0, 256)).digest();
        const passOk = timingSafeEqual(candidatePassHash, expectedPassHash);
        const userOk = timingSafeEqual(candidateUserHash, expectedUserHash);

        if (!passOk || !userOk) {
          const current = record && record.resetAt > now ? record : { count: 0, resetAt: now + LOGIN_WINDOW_MS };
          current.count += 1;
          if (failures.size > 1000) {
            for (const [key, value] of failures) if (value.resetAt <= now) failures.delete(key);
            if (failures.size > 1000) failures.clear();
          }
          failures.set(ip, current);
          return json(res, 401, { error: "Invalid username or password" });
        }

        failures.delete(ip);
        const token = randomBytes(32).toString("base64url");
        sessions.add(token);
        saveSessions();
        return json(res, 200, { authenticated: true }, { "Set-Cookie": sessionCookie(token, req, COOKIE_MAX_AGE_SECONDS) });
      }

      if (pathname === "/api/auth/logout" && req.method === "POST") {
        if (!isSameOrigin(req)) return json(res, 403, { error: "Forbidden origin" });
        const token = readCookie(req.headers.cookie, COOKIE_NAME);
        if (token && sessions.delete(token)) saveSessions();
        return json(res, 200, { authenticated: false }, { "Set-Cookie": sessionCookie("", req, 0) });
      }

      if (pathname.startsWith("/api/") && !isValidSession(req)) {
        return json(res, 401, { error: "Authentication required" });
      }

      return await next();
    } catch (error) {
      if (res.headersSent) return;
      if (error.code === "ERR_INVALID_URL") return json(res, 400, { error: "Bad request" });
      return json(res, error.status || 500, { error: error.status ? error.message : "Internal server error" });
    }
  }

  return { middleware };
}
