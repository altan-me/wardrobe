import assert from "node:assert/strict";
import test from "node:test";
import { applyTheme, readInitialTheme, THEME_STORAGE_KEY } from "./theme.js";

function fakeDoc() {
  const attrs = {};
  return {
    documentElement: { dataset: {} },
    querySelector: (sel) => sel === 'meta[name="theme-color"]' ? { setAttribute: (k, v) => { attrs[k] = v; } } : null,
    attrs,
  };
}

function fakeStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem(key) { return Object.hasOwn(data, key) ? data[key] : null; },
    setItem(key, value) { data[key] = String(value); },
  };
}

test("theme defaults to default and persists a valid selection to storage", () => {
  const storage = fakeStorage();
  assert.equal(readInitialTheme(storage), "default");

  const doc = fakeDoc();
  assert.equal(applyTheme("pink", doc, storage), "pink");
  assert.equal(doc.documentElement.dataset.theme, "pink");
  assert.equal(doc.attrs.content, "#fff5f8");
  assert.equal(storage.data[THEME_STORAGE_KEY], "pink");
  assert.equal(readInitialTheme(storage), "pink");

  applyTheme("default", doc, storage);
  assert.equal(doc.documentElement.dataset.theme, "default");
  assert.equal(doc.attrs.content, "#f4f0e8");
  assert.equal(readInitialTheme(storage), "default");
});

test("invalid or unavailable storage falls back safely to default theme", () => {
  assert.equal(readInitialTheme(fakeStorage({ [THEME_STORAGE_KEY]: "__proto__" })), "default");
  assert.equal(readInitialTheme(fakeStorage({ [THEME_STORAGE_KEY]: "constructor" })), "default");
  assert.equal(readInitialTheme(fakeStorage({ [THEME_STORAGE_KEY]: "neon" })), "default");

  const brokenStorage = {
    getItem() { throw new Error("storage blocked"); },
    setItem() { throw new Error("storage blocked"); },
  };
  assert.equal(readInitialTheme(brokenStorage), "default");
  const doc = fakeDoc();
  assert.equal(applyTheme("pink", doc, brokenStorage), "pink");
  assert.equal(doc.documentElement.dataset.theme, "pink");
  assert.equal(applyTheme("neon", doc, brokenStorage), "default");
});
