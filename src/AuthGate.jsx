import { useCallback, useEffect, useState } from "react";
import { LockKey } from "@phosphor-icons/react";
import "./auth.css";

export function AuthGate({ children }) {
  const [state, setState] = useState({ status: "checking", username: "admin" });
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const checkSession = useCallback(() => {
    setState((current) => ({ ...current, status: "checking" }));
    fetch("/api/auth/session", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("Could not reach the server."))))
      .then((data) => setState({ status: data.authenticated ? "authed" : "anon", username: data.username || "admin" }))
      .catch((err) => setState({ status: "error", username: "admin", message: err.message }));
  }, []);

  useEffect(() => { checkSession(); }, [checkSession]);

  // Return to the login screen if the session expires or is revoked during use.
  useEffect(() => {
    if (state.status !== "authed") return undefined;
    const original = window.fetch;
    const wrapped = async (...args) => {
      const response = await original.call(window, ...args);
      const input = args[0];
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url || "";
      if (response.status === 401 && url.includes("/api/") && !url.includes("/api/auth/")) {
        setState((current) => (current.status === "authed" ? { ...current, status: "anon" } : current));
      }
      return response;
    };
    window.fetch = wrapped;
    return () => { if (window.fetch === wrapped) window.fetch = original; };
  }, [state.status]);

  async function onSubmit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const username = new FormData(event.currentTarget).get("username");
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error || "Sign in failed.");
        setPassword("");
        return;
      }
      setPassword("");
      setState((current) => ({ ...current, status: "authed" }));
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (state.status === "authed") return children;

  return (
    <main className="auth-screen">
      {state.status === "checking" && <p className="auth-status">Loading…</p>}
      {state.status === "error" && (
        <div className="auth-card">
          <h1>Wardrobe</h1>
          <p className="auth-subtitle">{state.message || "Could not reach the server."}</p>
          <button type="button" className="auth-submit" onClick={checkSession}>Retry</button>
        </div>
      )}
      {state.status === "anon" && (
        <form className="auth-card" onSubmit={onSubmit}>
          <span className="auth-mark" aria-hidden="true"><LockKey size={20} weight="regular" /></span>
          <h1>Wardrobe</h1>
          <p className="auth-subtitle">Sign in to your wardrobe</p>

          <label className="auth-label" htmlFor="auth-username">Username</label>
          <input
            id="auth-username"
            name="username"
            className="auth-input"
            type="text"
            defaultValue={state.username}
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
          />

          <label className="auth-label" htmlFor="auth-password">Password</label>
          <input
            id="auth-password"
            name="password"
            className="auth-input"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            enterKeyHint="go"
            autoFocus
            required
          />

          {error && <p className="auth-error" role="alert">{error}</p>}
          <button type="submit" className="auth-submit" disabled={busy || !password}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      )}
    </main>
  );
}
