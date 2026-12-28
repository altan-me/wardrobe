export const COLOR_SWATCHES = [
  { id: "black", label: "Black", hex: "#1c1c1c" },
  { id: "white", label: "White", hex: "#f7f5f0" },
  { id: "grey", label: "Grey", hex: "#8d8b86" },
  { id: "navy", label: "Navy", hex: "#1f2d4a" },
  { id: "blue", label: "Blue", hex: "#3a6ea5" },
  { id: "red", label: "Red", hex: "#b6372f" },
  { id: "green", label: "Green", hex: "#3f6e4e" },
  { id: "brown", label: "Brown", hex: "#7a5438" },
  { id: "beige", label: "Beige", hex: "#cbb189" },
  { id: "pink", label: "Pink", hex: "#d98ba6" },
  { id: "yellow", label: "Yellow", hex: "#d9b23c" },
  { id: "purple", label: "Purple", hex: "#7a5496" },
];

const cache = new Map();

function parseHexColor(hex) {
  if (typeof hex !== "string") return null;
  const value = hex.trim();
  if (!/^#[0-9a-f]{6}$/i.test(value)) return null;

  const key = value.toLowerCase();
  if (cache.has(key)) return cache.get(key);

  const n = parseInt(key.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;

  // HSL hue/lightness/saturation for hue-family boundaries.
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (delta) {
    s = delta / (1 - Math.abs(2 * l - 1));
    if (max === r) h = 60 * (((g - b) / delta) % 6);
    else if (max === g) h = 60 * ((b - r) / delta + 2);
    else h = 60 * ((r - g) / delta + 4);
    if (h < 0) h += 360;
  }

  // Lab lightness + chroma: HSL saturation is misleading near white/black.
  const linear = (channel) => (channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4));
  const lr = linear(r);
  const lg = linear(g);
  const lb = linear(b);
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((lr * 0.4124 + lg * 0.3576 + lb * 0.1805) / 0.95047);
  const y = f(lr * 0.2126 + lg * 0.7152 + lb * 0.0722);
  const z = f((lr * 0.0193 + lg * 0.1192 + lb * 0.9505) / 1.08883);
  const L = 116 * y - 16;
  const a = 500 * (x - y);
  const labB = 200 * (y - z);

  const parsed = { h, s, l, L, C: Math.hypot(a, labB) };
  if (cache.size > 2048) cache.clear();
  cache.set(key, parsed);
  return parsed;
}

// Buckets a hex color into one of the 12 swatch shade families (null for invalid hex).
export function colorFamily(hex) {
  const parsed = parseHexColor(hex);
  if (!parsed) return null;
  const { h, s, l, L, C } = parsed;

  // Near-neutral colors split by lightness so light-grey chinos stay grey, not white.
  if (C <= 10 || s < 0.16) return L < 25 ? "black" : L > 89 ? "white" : "grey";
  if (h >= 325 && h < 344) return l >= 0.34 ? "pink" : "red";
  if (h >= 344 || h < 12) return l >= 0.62 ? "pink" : "red";
  if (h >= 252 && h < 325) return "purple";
  // Dark blues (navy) stay distinct from mid/light blues like denim.
  if (h >= 185 && h < 252) return l < 0.25 ? "navy" : "blue";
  if (h >= 60 && h < 185) return "green";
  if (h >= 40 && h < 60) return s >= 0.3 ? "yellow" : "beige";
  if (h >= 12 && h < 40) return l >= 0.52 ? "beige" : "brown";
  return "red";
}

export function matchesColorFamily(hex, familyId) {
  return Boolean(familyId) && colorFamily(hex) === familyId;
}
