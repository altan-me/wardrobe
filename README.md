<div align="center">

# Wardrobe

Your clothes, detected with Mistral vision and extracted and styled with OpenAI `gpt-image`.

[![License: MIT](https://img.shields.io/badge/license-MIT-191919?style=flat-square)](LICENSE)
[![Node 26 LTS+](https://img.shields.io/badge/node-26%20LTS%2B-191919?style=flat-square)](package.json)

[See the original post →](https://x.com/thijs/status/2076812846793650485)

</div>

![Wardrobe gallery](docs/screenshots/gallery.png)

![Modeled wardrobe editor](docs/screenshots/editor.png)

## Quick start

```bash
git clone https://github.com/altan-me/wardrobe.git
cd wardrobe
npm install
cp .env.example .env
npm run dev
```

Fill in both keys in `.env`:
- `MISTRAL_API_KEY` (from [Mistral Studio](https://console.mistral.ai)) — vision detection of garments, colors, tags, and bounding boxes.
- `OPENAI_API_KEY` (from [OpenAI Platform](https://platform.openai.com)) — cutout extraction and modeled photo generation via `gpt-image`.

⚠️ The importer stays disabled until **both** API keys are set in `.env` and a PNG reference photo of yourself is at `data/model-reference.png` (or `WARDROBE_MODEL_REFERENCE`). The server binds to `127.0.0.1` only.

Open [localhost:5173](http://localhost:5173).

## Import with an agent

This repo includes two agent skills: one imports clothes and generates modeled item photos; the other styles complete outfits and generates a modeled lookbook. Both call OpenAI `gpt-image` through the bundled CLI (`scripts/image-tool.mjs edit`) and local `sharp` chroma removal (`scripts/image-tool.mjs chroma`) — they do **not** need Codex's built-in `imagegen` skill or a Mistral key, and they run in any shell-capable coding agent.

```text
$import-clothes Import the clothes from ~/Pictures/outfits, create modeled photos, and add them to this wardrobe.
$generate-outfits Create modeled outfit ideas from my wardrobe.
```

Implicit skill invocation is disabled (`allow_implicit_invocation: false`) so image generation only runs when you explicitly invoke a skill. Make sure `OPENAI_API_KEY` is in `.env` first. Personal photos and generated results are saved locally under `data/` (gitignored).

### For agents

If you are setting up Wardrobe for a user, ask how they want to import their clothes:

- **Agent skills:** Follow [import-clothes/SKILL.md](.agents/skills/import-clothes/SKILL.md) and [generate-outfits/SKILL.md](.agents/skills/generate-outfits/SKILL.md). Image edits go through `node scripts/image-tool.mjs edit` (OpenAI `/v1/images/edits`).
- **Web UI:** Help the user configure `MISTRAL_API_KEY`, `OPENAI_API_KEY`, and `data/model-reference.png`, then let them import through the app.

## What it does

- Detects every garment in a photo and its bounding box with **Mistral vision** (`mistral-large-4`, structured JSON output)
- Lets you **adjust or reset the auto-crop visually** on the original photo before continuing (re-crops locally, no extra AI call)
- Extracts clean product cutouts with **OpenAI `gpt-image`** (`/v1/images/edits`, `1024x1024`) and local chroma-key removal
- Generates modeled editorial previews with **OpenAI `gpt-image`** native multi-image edits (person as `Image 1`, garment as `Image 2`, `1536x1024`)
- Keeps originals, jobs, generated images, and the JSON database local in `data/`
- Supports drag, drop, paste, editing, review, regeneration, and approval
- Two UI color themes in the top-right hamburger menu: **Default** (original warm paper look, default) and **Soft pink** (soft pink palette, saved per browser)

## Outfit ideas

- Click **Create outfit** in the gallery header, then click pieces across any categories (Tops, Bottoms, Shoes…) to select 2–8 items. Give the combination a name and click **Save outfit** (or **Save & generate photo**).
- Saved combinations appear in the **Outfits** tab with a collage of their pieces until a modeled photo is generated.
- Open any saved outfit to rename it, add an occasion note, view its pieces, **Generate / Regenerate modeled photo** (with optional direction like setting or pose), or **Delete outfit** (deletes only the outfit and its generated photo — your clothes stay in the wardrobe).
- Modeled outfit photos use your `data/model-reference.png` as `Image 1` and all selected garment cutouts as native `Image 2…` inputs to OpenAI `gpt-image`, and are stored in `data/outfit-images/`.
- App outfits are stored in `data/looks.json` (separate from the `$generate-outfits` skill's manifest `data/outfits.json`).

## Models and cost notes

- **Vision analysis (`Mistral`):** `mistral-large-4` by default with `reasoning_effort: "high"` for tighter spatial grounding ($0.70/M input, $2.10/M output — roughly half a cent per photo). Set `MISTRAL_VISION_MODEL=mistral-small-latest` for a cheaper/faster option, or `MISTRAL_VISION_REASONING_EFFORT=low`/`medium` to speed up Large 4.
- **Image generation/editing (`OpenAI`):** `gpt-image-2` by default at `1024x1024` (garments) and `1536x1024` (modeled photos). OpenAI bills image generation by image tokens — `OPENAI_IMAGE_QUALITY` defaults to `high`; set `OPENAI_IMAGE_QUALITY=medium` (or `low`) in `.env` while testing to spend less.

## Configuration

| Variable | Default | Used for |
| --- | --- | --- |
| `MISTRAL_API_KEY` | Required (web import) | Mistral vision garment detection |
| `OPENAI_API_KEY` | Required | OpenAI image cutouts and modeled photos (and skills) |
| `MISTRAL_VISION_MODEL` | `mistral-large-4` | Mistral vision model |
| `MISTRAL_VISION_REASONING_EFFORT` | `high` | Reasoning effort for `mistral-large-4` (`low`/`medium`/`high`) or `mistral-small-*` (`none`/`high`) |
| `OPENAI_IMAGE_MODEL` | `gpt-image-2` | OpenAI image edit model |
| `OPENAI_IMAGE_QUALITY` | `high` | OpenAI image quality (`low`/`medium`/`high`) |
| `MISTRAL_API_BASE_URL` | `https://api.mistral.ai/v1` | Optional Mistral endpoint override |
| `OPENAI_API_BASE_URL` | `https://api.openai.com/v1` | Optional OpenAI endpoint override |
| `WARDROBE_MODEL_REFERENCE` | `data/model-reference.png` | Local PNG identity reference |
| `WARDROBE_DATA_DIR` | `data` | Local data directory |

## Production server (without Vite)

`server.mjs` is a small standalone Node server (`node:http` + `sharp` only, no Vite or React needed at runtime) that serves `dist/` and reuses the same `/api/import/*` middleware:

```bash
npm run build
npm start   # serves http://localhost:3000 (loopback-only by default; override with PORT/HOST env vars)
```

## Container image (GitHub Actions → GHCR → Distroless)

[`.github/workflows/container.yml`](.github/workflows/container.yml) builds and publishes an ultra-minimal container image to GitHub Container Registry (`ghcr.io/<owner>/wardrobe`):

- **Base image:** [`gcr.io/distroless/nodejs26-debian13:nonroot`](https://github.com/googlecontainertools/distroless) — Node 26 LTS on Debian 13 (distroless's current maintained line), runs as non-root UID `65532`, contains no shell, no package manager, and no npm.
- **What's inside:** Only the built frontend `dist/`, four `.mjs` server files (`server.mjs` plus `import-job-api.mjs`, `mistral-api.mjs`, `openai-image.mjs`), and an isolated production `node_modules` containing **only `sharp`** (~20 MB — no Vite, React, or build tooling). Secrets (`.env`) and personal data (`data/`) are excluded via `.dockerignore` and are never copied into the image.
- **Triggers:**
  - Push to `main` → pushes `:latest`, `:<branch>`, and `:sha-<short>` tags.
  - Push a `v*` tag (e.g. `git tag v1.0.0 && git push origin v1.0.0`) → pushes the version tag.
  - Pull requests → runs tests and builds the image to verify the Dockerfile, without pushing.
- Uses `GITHUB_TOKEN` (`packages: write` permission already set in the workflow) — no Docker Hub or registry secrets needed. Platform: `linux/amd64` (x86_64) only. Note: GitHub marks new GHCR packages **private** by default — either make the package public in GitHub's Packages settings or `docker login ghcr.io` before pulling.

### Run the published image

```bash
# .env on your machine contains MISTRAL_API_KEY and OPENAI_API_KEY (passed at runtime, never baked in).
docker pull ghcr.io/altan-me/wardrobe:latest
docker run -d --name wardrobe \
  --restart unless-stopped \
  -p 127.0.0.1:3000:3000 \
  --env-file .env \
  -v wardrobe-data:/app/data \
  -v "$PWD/data/model-reference.png:/app/data/model-reference.png:ro" \
  ghcr.io/altan-me/wardrobe:latest
```

Open [http://localhost:3000](http://localhost:3000). Notes:

- The container stores uploads, `library.json`, and `looks.json` in `/app/data` (persisted by the `wardrobe-data` named volume). The `model-reference.png` bind mount overlays your reference photo into that directory — make sure it's readable by the non-root user (`chmod 644 data/model-reference.png` on the host if needed).
- Publishing to `127.0.0.1:3000` keeps it reachable only from your machine, and `http://localhost:3000` satisfies the API's localhost `Host` header protection. To expose it remotely, put it behind a reverse proxy that sets `Host: localhost` (or use an SSH tunnel `ssh -L 3000:localhost:3000 user@host`).
- If you prefer a host folder instead of a named volume for `/app/data`, run `chown -R 65532:65532 ./data` on Linux first so the non-root container user can write to it.

## License

[MIT](LICENSE)
