#!/usr/bin/env bun

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import process from "node:process";
import sharp from "sharp";
import { DEFAULT_OPENAI_BASE_URL, DEFAULT_OPENAI_IMAGE_MODEL, editOpenAIImage } from "./openai-image.mjs";
import { appendUsageEntry } from "./usage-ledger.mjs";
import { processChromaBackground } from "./chroma.mjs";

try { process.loadEnvFile(fileURLToPath(new URL("../.env", import.meta.url))); }
catch (error) { if (error.code !== "ENOENT") throw error; }

function usage(message) {
  if (message) console.error(`Error: ${message}\n`);
  console.error(`Usage:
  bun scripts/image-tool.mjs edit --image <path> [--image <path> ...] --prompt <text> --out <path.png> [--size 1024x1024|1536x1024|1024x1536] [--quality high|medium|low]
  bun scripts/image-tool.mjs chroma --input <path.png> --out <path.png> [--key "#00ff00"] [--tolerance <18-110>]

Environment: OPENAI_API_KEY (read from .env when present), OPENAI_IMAGE_MODEL, OPENAI_IMAGE_QUALITY, OPENAI_API_BASE_URL (optional)`);
  process.exit(message ? 1 : 0);
}

function parseArgs(argv) {
  if (argv[0] === "--help" || argv[0] === "-h") usage();
  const options = { command: argv[0], images: [] };
  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") usage();
    if (!["--image", "--prompt", "--out", "--input", "--key", "--tolerance", "--size", "--quality"].includes(arg)) usage(`Unknown option: ${arg}`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) usage(`${arg} requires a value`);
    if (arg === "--image") options.images.push(value);
    else options[arg.slice(2)] = value;
    index += 1;
  }
  return options;
}

async function cornerKey(file) {
  const { data } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return `#${[0, 1, 2].map((offset) => data[offset].toString(16).padStart(2, "0")).join("")}`;
}

const options = parseArgs(process.argv.slice(2));
const baseUrl = (process.env.OPENAI_API_BASE_URL || DEFAULT_OPENAI_BASE_URL).replace(/\/$/, "");
const key = process.env.OPENAI_API_KEY || "";

try {
  if (options.command === "edit") {
    if (!options.images.length) usage("edit requires at least one --image");
    if (!options.prompt) usage("edit requires --prompt");
    if (!options.out) usage("edit requires --out");
    const inputs = await Promise.all(options.images.map((file) => readFile(path.resolve(file))));
    const bytes = await editOpenAIImage({
      key,
      baseUrl,
      model: process.env.OPENAI_IMAGE_MODEL || DEFAULT_OPENAI_IMAGE_MODEL,
      quality: options.quality || process.env.OPENAI_IMAGE_QUALITY || "high",
      size: options.size || "1024x1024",
      prompt: options.prompt,
      images: inputs,
      flow: "cli",
      onUsage: (entry) => appendUsageEntry(path.join(path.resolve(fileURLToPath(new URL("../", import.meta.url)), process.env.WARDROBE_DATA_DIR || "data"), "usage.jsonl"), entry),
    });
    await writeFile(path.resolve(options.out), bytes);
    console.log(JSON.stringify({ ok: true, command: "edit", images: options.images.length, out: path.resolve(options.out) }));
  } else if (options.command === "chroma") {
    if (!options.input) usage("chroma requires --input");
    if (!options.out) usage("chroma requires --out");
    const chromaKey = options.key || (await cornerKey(path.resolve(options.input)));
    if (!/^#[0-9a-f]{6}$/i.test(chromaKey)) usage(`Invalid chroma key: ${chromaKey}`);
    const source = await readFile(path.resolve(options.input));
    const tolerance = options.tolerance !== undefined ? Number(options.tolerance) : undefined;
    const result = await processChromaBackground(source, chromaKey, { tolerance });
    await writeFile(path.resolve(options.out), result.bytes);
    console.log(JSON.stringify({ ok: true, command: "chroma", key: chromaKey, tolerance: result.tolerance, verification: result.verification, out: path.resolve(options.out) }));
  } else {
    usage(options.command ? `Unknown command: ${options.command}` : undefined);
  }
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exit(1);
}
