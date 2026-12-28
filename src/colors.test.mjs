import assert from "node:assert/strict";
import test from "node:test";
import { COLOR_SWATCHES, colorFamily, matchesColorFamily } from "./colors.js";

test("all 12 swatch colors map to their own shade family", () => {
  assert.equal(COLOR_SWATCHES.length, 12);
  for (const swatch of COLOR_SWATCHES) {
    assert.equal(colorFamily(swatch.hex), swatch.id, swatch.label);
    assert.equal(colorFamily(swatch.hex.toUpperCase()), swatch.id);
  }
});

test("wardrobe shade families group shades intuitively and without overlap", () => {
  const cases = [
    ["#111111", "black"],
    ["#000000", "black"],
    ["#333333", "black"],
    ["#1b2233", "navy"],
    ["#1a2332", "navy"],
    ["#1f2d4a", "navy"],
    ["#4a6a8c", "blue"],
    ["#2f6f9f", "blue"],
    ["#8db3d4", "blue"],
    ["#2456c4", "blue"],
    ["#f8f6f1", "white"],
    ["#efe7d6", "white"],
    ["#d8d6d0", "grey"],
    ["#8d8b86", "grey"],
    ["#a6888f", "grey"],
    ["#b09aa4", "grey"],
    ["#9a8fa0", "grey"],
    ["#5a3220", "brown"],
    ["#c9ad78", "beige"],
    ["#cbb189", "beige"],
    ["#f6c39a", "beige"],
    ["#f2a68d", "beige"],
    ["#c2b9a6", "beige"],
    ["#6e1f2a", "red"],
    ["#b6372f", "red"],
    ["#3d1a29", "red"],
    ["#4a2438", "red"],
    ["#d98ba6", "pink"],
    ["#eab3c0", "pink"],
    ["#c2256e", "pink"],
    ["#7a5496", "purple"],
    ["#b4a2d6", "purple"],
    ["#3f6e4e", "green"],
    ["#6b7042", "green"],
    ["#d9b23c", "yellow"],
    ["#d1a126", "yellow"],
  ];
  for (const [hex, family] of cases) {
    assert.equal(colorFamily(hex), family, `${hex} should map to ${family}`);
    assert.equal(matchesColorFamily(hex, family), true);
  }

  assert.equal(matchesColorFamily("#1b2233", "blue"), false);
  assert.equal(matchesColorFamily("#1b2233", "navy"), true);
});

test("invalid or missing hex colors never throw and never match a swatch", () => {
  for (const bad of [null, undefined, "", "#fff", "#12345", "#12345g", "blue", "rgb(1,2,3)", 123]) {
    assert.equal(colorFamily(bad), null);
    assert.equal(matchesColorFamily(bad, "blue"), false);
  }
  assert.equal(matchesColorFamily("#4a6a8c", "not-a-swatch"), false);
  assert.equal(matchesColorFamily("#4a6a8c", null), false);
});
