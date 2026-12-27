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
2. Start the dev server and open [http://localhost:5173](http://localhost:5173):

```bash
npm run dev
```

The model reference photo (used for modeled photos of you) can either be placed at `data/model-reference.png` beforehand **or uploaded right in the web UI** — click the import button when prompted, choose a photo, and save. It is normalized to PNG and written to `data/model-reference.png` immediately (no restart needed). You can also replace or remove it anytime at the bottom of the import panel. Servers bind to `127.0.0.1` by default.

## Features

- **Photo import (drag, drop, paste, or file picker):** Mistral vision detects each garment, category, colors, and detail tags with live progress feedback.
- **Adjustable crops:** Auto-crops are shown on the original photo with drag-to-move, corner resize, live preview, and reset-to-auto before generation (re-cropping is local and free).
- **Clean cutouts & modeled photos:** OpenAI `gpt-image` creates product cutouts (cleaned locally with chroma-key removal and an edge-tolerance fallback slider) and modeled previews of you wearing the item. Click any review image to enlarge it.
- **Wardrobe gallery:** Filter by category, edit names/tags/colors (with image color picker and palette extraction), and save everything to `data/library.json`.
- **Outfit ideas:** Click **Create outfit**, pick 2–8 pieces across categories, and save to the **Outfits** tab — optionally generating a modeled photo of yourself wearing the full combination. Outfit records are saved in `data/looks.json` and generated images in `data/outfit-images/`; deleting an outfit never deletes your clothes.
- **Hamburger menu:** Switch between **Default** and **Soft pink** themes (saved per browser), and preview (click to enlarge) or replace your model reference photo anytime.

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
- **Keep the server local-only unless you add authentication.** The API has no built-in login — it is designed for loopback (`127.0.0.1`). Never expose its port directly to the internet or LAN, and never put it behind a public reverse proxy that sets `Host: localhost` without requiring authentication at the proxy (Basic Auth, OAuth, Cloudflare Access, or Tailscale) — otherwise anyone reaching it could read your reference/uploaded photos and spend your OpenAI and Mistral credits. Keep Docker mapped to `-p 127.0.0.1:3000:3000` (not `-p 3000:3000`).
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

Run locally with your `.env` (API keys only — no reference photo file needed on the host):

```bash
docker run -d --name wardrobe \
  --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  --env-file .env \
  -v wardrobe-data:/app/data \
  ghcr.io/altan-me/wardrobe:latest
```

Open [http://localhost:3000](http://localhost:3000) and **upload your model reference photo in the web UI** when prompted — it is saved to `/app/data/model-reference.png` inside the `wardrobe-data` volume, so it persists across container restarts and updates. Notes:
- If you prefer to mount `model-reference.png` read-only from the host instead, add `-v "$PWD/data/model-reference.png:/app/data/model-reference.png:ro"` (Web UI upload/replace is then disabled by the read-only mount). If you mount a whole host folder to `/app/data`, run `chown -R 65532:65532 ./data` on Linux first so the non-root container user can write to it.
- Keep `-p 127.0.0.1:3000:3000` so it stays loopback-only; the API enforces localhost `Host`/`Origin` headers and is not a substitute for login. Only expose it remotely via a reverse proxy that **requires authentication** (e.g. Tailscale, Basic Auth, OAuth, or Cloudflare Access) and sets `Host: localhost`.

## License

[MIT](LICENSE). Original project by [tandpfun/wardrobe](https://github.com/tandpfun/wardrobe) — MIT license retained.
