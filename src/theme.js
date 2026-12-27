export const THEMES = {
  default: { label: "Default", swatch: "#f4f0e8", metaColor: "#f4f0e8" },
  pink: { label: "Pink", swatch: "#f6a8c4", metaColor: "#fff5f8" },
};

export const THEME_STORAGE_KEY = "wardrobe-theme-v1";

function resolveStorage(storage) {
  if (storage !== undefined) return storage;
  try { return globalThis.localStorage || null; }
  catch { return null; }
}

export function readInitialTheme(storage) {
  try {
    const saved = resolveStorage(storage)?.getItem(THEME_STORAGE_KEY);
    return saved && Object.hasOwn(THEMES, saved) ? saved : "default";
  } catch {
    return "default";
  }
}

export function applyTheme(theme, doc = globalThis.document, storage) {
  const next = theme && Object.hasOwn(THEMES, theme) ? theme : "default";
  if (doc?.documentElement) doc.documentElement.dataset.theme = next;
  const meta = doc?.querySelector?.('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEMES[next].metaColor);
  try { resolveStorage(storage)?.setItem(THEME_STORAGE_KEY, next); } catch {}
  return next;
}
