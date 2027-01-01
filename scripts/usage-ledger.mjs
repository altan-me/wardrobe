import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

// Local list-price cost tracking: token counts come from provider responses,
// prices are the published standard rates below (USD per 1M tokens).
// shortcut: rates are hardcoded for the models Wardrobe uses (gpt-image-*,
// gemini-nano-banana-*); update here when providers reprice. Snapshotting
// costUsd per entry means later rate changes don't rewrite history.
export const OPENAI_RATES = { textIn: 5, imageIn: 8, textOut: 10, imageOut: 30 };
export const GEMINI_RATES = { input: 1.5, textOut: 7.5, imageOut: 30 };

// Fallback image output tokens when a response carries no usage object
// (custom base URLs/proxies), from the published gpt-image-2 size/quality table.
export const OPENAI_FALLBACK_OUTPUT_TOKENS = {
  "1024x1024": { low: 196, medium: 1756, high: 7024 },
  "1536x1024": { low: 167, medium: 1367, high: 5500 },
  "1024x1536": { low: 167, medium: 1367, high: 5500 },
};

// Gemini image output tokens by output resolution (Nano Banana 3 pricing table).
export const GEMINI_IMAGE_OUTPUT_TOKENS = { "512": 672, "1K": 1120, "2K": 1680, "4K": 3780, "8K": 11340 };

export function priceUsage({ provider, textIn = 0, imageIn = 0, textOut = 0, imageOut = 0 }) {
  const cost = provider === "gemini"
    ? ((textIn + imageIn) * GEMINI_RATES.input + textOut * GEMINI_RATES.textOut + imageOut * GEMINI_RATES.imageOut) / 1e6
    : (textIn * OPENAI_RATES.textIn + imageIn * OPENAI_RATES.imageIn + textOut * OPENAI_RATES.textOut + imageOut * OPENAI_RATES.imageOut) / 1e6;
  return Math.round(cost * 1e6) / 1e6;
}

// Append one priced entry; never throws — tracking must not fail a paid generation.
export async function appendUsageEntry(file, entry) {
  try {
    const record = {
      ts: entry.ts || new Date().toISOString(),
      provider: entry.provider,
      model: entry.model || null,
      flow: entry.flow || null,
      size: entry.size || null,
      quality: entry.quality || null,
      imageSize: entry.imageSize || null,
      textIn: entry.textIn || 0,
      imageIn: entry.imageIn || 0,
      textOut: entry.textOut || 0,
      imageOut: entry.imageOut || 0,
      estimated: Boolean(entry.estimated),
      costUsd: priceUsage(entry),
    };
    await mkdir(path.dirname(file), { recursive: true });
    await appendFile(file, `${JSON.stringify(record)}\n`, "utf8");
    return record;
  } catch (error) {
    console.error("Usage tracking failed:", error.message);
    return null;
  }
}

export async function loadUsageEntries(file) {
  try {
    const text = await readFile(file, "utf8");
    return text.split("\n").filter(Boolean).map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

const round2 = (value) => Math.round(value * 100) / 100;

export function summarizeUsage(entries, { now = new Date(), budgetUsd = null } = {}) {
  const monthStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  const prevStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1);
  let monthCostUsd = 0;
  let prevMonthCostUsd = 0;
  let monthCount = 0;
  let prevMonthCount = 0;
  let allTimeCostUsd = 0;
  const breakdown = new Map();
  for (const entry of entries) {
    const at = Date.parse(entry.ts);
    if (!Number.isFinite(at)) continue;
    const cost = Number(entry.costUsd) || 0;
    allTimeCostUsd += cost;
    if (at >= prevStart && at < monthStart) { prevMonthCostUsd += cost; prevMonthCount += 1; }
    if (at < monthStart) continue;
    monthCostUsd += cost; monthCount += 1;
    const key = [entry.provider, entry.model, entry.quality || entry.imageSize].join("|");
    const row = breakdown.get(key) || { provider: entry.provider, model: entry.model, quality: entry.quality || null, imageSize: entry.imageSize || null, count: 0, costUsd: 0 };
    row.count += 1; row.costUsd += cost;
    breakdown.set(key, row);
  }
  return {
    monthCostUsd: round2(monthCostUsd),
    monthCount,
    prevMonthCostUsd: round2(prevMonthCostUsd),
    prevMonthCount,
    allTimeCostUsd: round2(allTimeCostUsd),
    allTimeCount: entries.length,
    budgetUsd: budgetUsd && Number.isFinite(budgetUsd) && budgetUsd > 0 ? budgetUsd : null,
    breakdown: [...breakdown.values()].map((row) => ({ ...row, costUsd: round2(row.costUsd) })).sort((a, b) => b.costUsd - a.costUsd),
  };
}
