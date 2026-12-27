<div align="center">

# Wardrobe

Your wardrobe, extracted and organized with AI.

[![License: MIT](https://img.shields.io/badge/license-MIT-191919?style=flat-square)](LICENSE)
[![Node 26 LTS+](https://img.shields.io/badge/node-26%20LTS%2B-191919?style=flat-square)](package.json)

Forked from **[tandpfun/wardrobe](https://github.com/tandpfun/wardrobe)** by [@thijs](https://x.com/thijs) ([original post](https://x.com/thijs/status/2076812846793650485)).
This fork uses **Mistral vision** for garment detection, **OpenAI `gpt-image`** for cutouts and modeled photos, and adds crop editing, outfit building, color themes, and a distroless Docker image.

</div>

![Wardrobe gallery](docs/screenshots/gallery.png)

![Modeled wardrobe editor](docs/screenshots/editor.png)

## Quick start

Prerequisites: **Node.js 26 LTS or newer**, a Mistral API key, and an OpenAI API key (OpenAI API billing is separate from a ChatGPT subscription).

```bash
git clone https://github.com/altan-me/wardrobe.git
cd wardrobe
npm install
cp .env.example .env
```

1. Fill in `MISTRAL_API_KEY` and `OPENAI_API_KEY` in `.env`.
2. Place a clear PNG photo of yourself at `data/model-reference.png` (used for modeled photos).
3. Start the dev server and open [http://localhost:5173](http://localhost:5173):

```bash
npm run dev
```

The web importer stays disabled until both API keys and the model reference photo are present. Servers bind to `127.0.0.1` by default.

## Features

- **Photo import (drag, drop, paste, or file picker):** Mistral vision detects each garment, category, colors, and detail tags with live progress feedback.
- **Adjustable crops:** Auto-crops are shown on the original photo with drag-to-move, corner resize, live preview, and reset-to-auto before generation (re-cropping is local and free).
- **Clean cutouts & modeled photos:** OpenAI `gpt-image` creates product cutouts (cleaned locally with chroma-key removal and an edge-tolerance fallback slider) and modeled previews of you wearing the item. Click any review image to enlarge it.
- **Wardrobe gallery:** Filter by category, edit names/tags/colors (with image color picker and palette extraction), and save everything to `data/library.json`.
- **Outfit ideas:** Click **Create outfit**, pick 2–8 pieces across categories, and save to the **Outfits** tab — optionally generating a modeled photo of yourself wearing the full combination. Outfit records are saved in `data/looks.json` and generated images in `data/outfit-images/`; deleting an outfit never deletes your clothes.
- **Themes:** Pick **Default** (original warm paper look) or **Soft pink** in the top-right hamburger menu. Saved per browser.

## Configuration

All settings live in `.env` (never committed; restart `npm run dev` after editing `.env`).

| Variable | Default | Purpose |
| --- | --- | --- |
| `MISTRAL_API_KEY` | Required (web UI) | Garment detection and tagging |
| `OPENAI_API_KEY` | Required | Cutout and modeled photo generation (and agent skills) |
| `MISTRAL_VISION_MODEL` | `mistral-large-4` | Vision model (`mistral-small-latest` for a cheaper/faster option) |
| `MISTRAL_VISION_REASONING_EFFORT` | `high` | Reasoning effort (`low`/`medium`/`high` for Large 4; `none`/`high` for Small 4) |
| `OPENAI_IMAGE_MODEL` | `gpt-image-2` | Image generation/edit model |
| `OPENAI_IMAGE_QUALITY` | `high` | Image quality (`low`/`medium`/`high` — use `medium` to spend less while testing) |
| `WARDROBE_MODEL_REFERENCE` | `data/model-reference.png` | Path to your identity reference photo |
| `WARDROBE_DATA_DIR` | `data` | Local data directory |
| `PORT` | `3000` (prod server) | Port for `npm start` and container runtime |
| `MISTRAL_API_BASE_URL` / `OPENAI_API_BASE_URL` | Official API URLs | Optional custom endpoint overrides |

**Privacy & cost notes:**
- "Local-first" means **stored locally on your machine** (`data/` and `.env` are gitignored), not offline: photos are sent to Mistral for analysis and OpenAI for image generation.
- Vision analysis costs fractions of a cent per photo; image generation is the main cost and scales with `OPENAI_IMAGE_QUALITY` and regenerations.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server with Vite HMR (`http://localhost:5173`) |
| `npm test` / `npm run check` | Run Node test suite / run tests + production frontend build |
| `npm run build && npm start` | Build `dist/` and run the standalone Node server (`server.mjs`, no Vite at runtime) on `http://localhost:3000` |

## Agent skills (optional)

Two agent skills in `.agents/skills/` work in shell-capable coding agents (Codex, OpenCode, etc.) and use `scripts/image-tool.mjs` (OpenAI `gpt-image` via `OPENAI_API_KEY` in `.env`) plus local chroma cleanup — no Codex `imagegen` skill or Mistral key needed. Implicit invocation is disabled so they only run when explicitly called:

```text
$import-clothes Import the clothes from ~/Pictures/outfits, create modeled photos, and add them to this wardrobe.
$generate-outfits Create modeled outfit ideas from my wardrobe.
```

Details: [import-clothes/SKILL.md](.agents/skills/import-clothes/SKILL.md), [generate-outfits/SKILL.md](.agents/skills/generate-outfits/SKILL.md).

## Docker image (CI → GHCR)

[`.github/workflows/container.yml`](.github/workflows/container.yml) runs `npm run check` on Node 26 LTS and builds a `linux/amd64` image from `gcr.io/distroless/nodejs26-debian13:nonroot` (no shell or package manager, runs as non-root UID `65532`, runtime dependencies limited to `sharp` and ~4 server `.mjs` files — no Vite or React).

- Pushes to `ghcr.io/<owner>/wardrobe` on `main` (`:latest`, `:sha-...`) and `v*` tags, using the built-in `GITHUB_TOKEN`. PRs run tests and build the image without pushing.
- `.env` and `data/` are excluded via `.dockerignore` — secrets and personal photos are never baked into the image.
- New GHCR packages default to **private**: either make the package public in GitHub Packages settings or `docker login ghcr.io` before pulling.

Run locally with your `.env` and reference photo:

```bash
docker run -d --name wardrobe \
  --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  --env-file .env \
  -v wardrobe-data:/app/data \
  -v "$PWD/data/model-reference.png:/app/data/model-reference.png:ro" \
  ghcr.io/altan-me/wardrobe:latest
```

Open [http://localhost:3000](http://localhost:3000). Notes:
- Ensure `data/model-reference.png` is readable by the container user (`chmod 644 data/model-reference.png` on the host). If you mount a host folder to `/app/data` instead of the named volume, run `chown -R 65532:65532 ./data` on Linux first.
- Keep `-p 127.0.0.1:3000:3000` so it stays loopback-only; the API enforces localhost `Host`/`Origin` headers. For remote access behind a reverse proxy, have the proxy set `Host: localhost`.

## License

[MIT](LICENSE). Original project by [tandpfun/wardrobe](https://github.com/tandpfun/wardrobe) — MIT license retained.
