import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createAuth, isSameOrigin } from "./auth.mjs";

function mockReqRes({ method = "GET", url = "/", headers = {}, body, ip = "192.168.1.20", encrypted = false } = {}) {
  const req = {
    method,
    url,
    headers,
    socket: { remoteAddress: ip, encrypted },
    async *[Symbol.asyncIterator]() { if (body !== undefined) yield Buffer.from(body); },
  };
  const res = {
    headers: {},
    statusCode: 200,
    body: "",
    setHeader(name, value) { this.headers[name] = value; },
    end(chunk) { if (chunk) this.body += chunk.toString(); },
  };
  return { req, res };
}

async function call(middleware, options) {
  const { req, res } = mockReqRes(options);
  let nextCalled = false;
  await middleware(req, res, () => { nextCalled = true; });
  let json = null;
  try { json = res.body ? JSON.parse(res.body) : null; } catch { /* not json */ }
  return { status: res.statusCode, headers: res.headers, body: res.body, json, nextCalled };
}

function cookieFrom(res) {
  const setCookie = res.headers["Set-Cookie"];
  assert.ok(setCookie, "expected Set-Cookie header");
  return setCookie.split(";")[0];
}

test("requires a password of at least 8 characters", () => {
  assert.throws(() => createAuth({ password: "" }), /AUTH_PASSWORD is required/);
  assert.throws(() => createAuth({}), /AUTH_PASSWORD is required/);
  assert.throws(() => createAuth({ password: "short" }), /at least 8 characters/);
});

test("isSameOrigin allows matching Host/Origin and missing Origin, rejects cross-site and mismatched origins", () => {
  assert.equal(isSameOrigin({ headers: { host: "192.168.1.50:3000" } }), true);
  assert.equal(isSameOrigin({ headers: { host: "192.168.1.50:3000", origin: "http://192.168.1.50:3000" } }), true);
  assert.equal(isSameOrigin({ headers: { host: "wardrobe.local:3000", origin: "http://wardrobe.local:3000" } }), true);
  assert.equal(isSameOrigin({ headers: { host: "192.168.1.50:3000", origin: "http://evil.example" } }), false);
  assert.equal(isSameOrigin({ headers: { host: "192.168.1.50:3000", origin: "http://192.168.1.50:3001" } }), false);
  assert.equal(isSameOrigin({ headers: { host: "192.168.1.50:3000", "sec-fetch-site": "cross-site" } }), false);
});

test("malformed request URLs and throwing downstream handlers return clean errors instead of rejecting", async () => {
  const { middleware } = createAuth({ password: "s3cret-pass" });
  const badUrl = await call(middleware, { url: "http://[bad", headers: { host: "localhost" } });
  assert.equal(badUrl.status, 400);

  const throwingNext = await call(middleware, { url: "/" });
  assert.equal(throwingNext.status, 200);

  const { req, res } = mockReqRes({ url: "/" });
  await middleware(req, res, async () => { throw new Error("boom"); });
  assert.equal(res.statusCode, 500);
  assert.deepEqual(JSON.parse(res.body), { error: "Internal server error" });
});

test("session lifecycle: API guarded, login issues HttpOnly cookie, logout revokes server-side", async () => {
  const { middleware } = createAuth({ password: "s3cret-pass", username: "owner" });

  const sessionBefore = await call(middleware, { url: "/api/auth/session" });
  assert.deepEqual(sessionBefore.json, { authenticated: false, username: "owner" });

  const unauthApi = await call(middleware, { url: "/api/import/library/piece.png" });
  assert.equal(unauthApi.status, 401);
  assert.equal(unauthApi.nextCalled, false);

  const staticPage = await call(middleware, { url: "/" });
  assert.equal(staticPage.nextCalled, true, "static shell is public so the login page can render");

  const crossOriginLogin = await call(middleware, {
    method: "POST",
    url: "/api/auth/login",
    headers: { host: "192.168.1.50:3000", origin: "http://evil.example", "content-type": "application/json" },
    body: JSON.stringify({ username: "owner", password: "s3cret-pass" }),
  });
  assert.equal(crossOriginLogin.status, 403);

  const nonJsonLogin = await call(middleware, {
    method: "POST",
    url: "/api/auth/login",
    headers: { "content-type": "text/plain" },
    body: "{}",
  });
  assert.equal(nonJsonLogin.status, 415);

  const wrongUser = await call(middleware, {
    method: "POST",
    url: "/api/auth/login",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "someone-else", password: "s3cret-pass" }),
    ip: "192.168.1.30",
  });
  assert.equal(wrongUser.status, 401);

  const wrongPass = await call(middleware, {
    method: "POST",
    url: "/api/auth/login",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "owner", password: "wrong" }),
    ip: "192.168.1.30",
  });
  assert.equal(wrongPass.status, 401);
  assert.equal(wrongPass.headers["Set-Cookie"], undefined);

  const login = await call(middleware, {
    method: "POST",
    url: "/api/auth/login",
    headers: { host: "192.168.1.50:3000", origin: "http://192.168.1.50:3000", "content-type": "application/json" },
    body: JSON.stringify({ username: "owner", password: "s3cret-pass" }),
    ip: "192.168.1.31",
  });
  assert.equal(login.status, 200);
  const setCookie = login.headers["Set-Cookie"];
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  assert.doesNotMatch(setCookie, /Secure/, "Secure must be omitted over plain HTTP on LAN");
  assert.equal(login.headers["Cache-Control"], "no-store");
  const cookie = cookieFrom(login);

  const authedSession = await call(middleware, { url: "/api/auth/session", headers: { cookie } });
  assert.equal(authedSession.json.authenticated, true);

  const authedApi = await call(middleware, { url: "/api/import/wardrobe", headers: { cookie } });
  assert.equal(authedApi.nextCalled, true);

  const logout = await call(middleware, { method: "POST", url: "/api/auth/logout", headers: { cookie } });
  assert.equal(logout.status, 200);
  assert.match(logout.headers["Set-Cookie"], /Max-Age=0/);

  const replayAfterLogout = await call(middleware, { url: "/api/import/wardrobe", headers: { cookie } });
  assert.equal(replayAfterLogout.status, 401, "old session token must be invalid on the server after logout");

  const secureLogin = await call(middleware, {
    method: "POST",
    url: "/api/auth/login",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "owner", password: "s3cret-pass" }),
    encrypted: true,
    ip: "192.168.1.32",
  });
  assert.match(secureLogin.headers["Set-Cookie"], /; Secure/);
});

test("persisted sessions survive restarts with no expiry, refresh cookie on session check, and honor logout and password changes", async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "wardrobe-auth-persist-"));
  t.after(() => rm(dataDir, { recursive: true, force: true }));

  const first = createAuth({ password: "first-password-123", dataDir });
  const login = await call(first.middleware, {
    method: "POST",
    url: "/api/auth/login",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "first-password-123" }),
  });
  assert.equal(login.status, 200);
  const cookie = cookieFrom(login);
  assert.match(login.headers["Set-Cookie"], /Max-Age=34560000/);

  // Simulate server/container restart with a new auth instance reading the same dataDir.
  const second = createAuth({ password: "first-password-123", dataDir });
  const afterRestart = await call(second.middleware, { url: "/api/auth/session", headers: { cookie } });
  assert.equal(afterRestart.json.authenticated, true, "session survives restart");
  assert.ok(afterRestart.headers["Set-Cookie"], "session check re-issues cookie so phone expiry keeps extending");
  assert.match(afterRestart.headers["Set-Cookie"], /Max-Age=34560000/);
  const fileStat = await stat(path.join(dataDir, ".auth-sessions.json"));
  assert.equal(fileStat.mode & 0o777, 0o600, "session file is owner-only readable");

  // Logout revokes permanently (including across restart).
  await call(second.middleware, { method: "POST", url: "/api/auth/logout", headers: { cookie } });
  const third = createAuth({ password: "first-password-123", dataDir });
  const afterLogoutRestart = await call(third.middleware, { url: "/api/import/wardrobe", headers: { cookie } });
  assert.equal(afterLogoutRestart.status, 401, "logged-out session stays invalid after restart");

  // Password change invalidates previously saved sessions.
  const fourth = createAuth({ password: "first-password-123", dataDir });
  const login4 = await call(fourth.middleware, {
    method: "POST",
    url: "/api/auth/login",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "first-password-123" }),
  });
  const cookie4 = cookieFrom(login4);
  const newPassword = createAuth({ password: "new-password-456", dataDir });
  const withNewPassword = await call(newPassword.middleware, { url: "/api/auth/session", headers: { cookie: cookie4 } });
  assert.equal(withNewPassword.json.authenticated, false);
});

test("rate limits repeated failed logins per client IP", async () => {
  const { middleware } = createAuth({ password: "correct-horse-battery" });
  for (let i = 0; i < 5; i += 1) {
    const res = await call(middleware, {
      method: "POST",
      url: "/api/auth/login",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "bad" }),
      ip: "192.168.1.99",
    });
    assert.equal(res.status, 401);
  }
  const blocked = await call(middleware, {
    method: "POST",
    url: "/api/auth/login",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "correct-horse-battery" }),
    ip: "192.168.1.99",
  });
  assert.equal(blocked.status, 429, "blocked even with right password until window expires");
  assert.ok(Number(blocked.headers["Retry-After"]) > 0);

  const otherIp = await call(middleware, {
    method: "POST",
    url: "/api/auth/login",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "correct-horse-battery" }),
    ip: "192.168.1.100",
  });
  assert.equal(otherIp.status, 200, "rate limit is per IP, not global");
});
