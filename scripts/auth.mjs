import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const COOKIE_NAME = "wardrobe_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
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

export function createAuth({ password, username = "admin" } = {}) {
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

  const sessions = new Map(); // token -> expiresAt (ms)
  const failures = new Map(); // ip -> { count, resetAt }

  function isValidSession(req) {
    const token = readCookie(req.headers.cookie, COOKIE_NAME);
    if (!token) return false;
    const expiresAt = sessions.get(token);
    if (!expiresAt) return false;
    if (expiresAt <= Date.now()) { sessions.delete(token); return false; }
    return true;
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
        return json(res, 200, { authenticated: isValidSession(req), username: effectiveUsername });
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
        for (const [token, expiresAt] of sessions) if (expiresAt <= now) sessions.delete(token);
        const token = randomBytes(32).toString("base64url");
        const maxAge = Math.floor(SESSION_TTL_MS / 1000);
        sessions.set(token, now + SESSION_TTL_MS);
        return json(res, 200, { authenticated: true }, { "Set-Cookie": sessionCookie(token, req, maxAge) });
      }

      if (pathname === "/api/auth/logout" && req.method === "POST") {
        if (!isSameOrigin(req)) return json(res, 403, { error: "Forbidden origin" });
        const token = readCookie(req.headers.cookie, COOKIE_NAME);
        if (token) sessions.delete(token);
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
