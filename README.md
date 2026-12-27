<div align="center">

# Wardrobe

Your clothes, detected with Mistral vision and extracted and styled with OpenAI `gpt-image`.

[![License: MIT](https://img.shields.io/badge/license-MIT-191919?style=flat-square)](LICENSE)
[![Node 22+](https://img.shields.io/badge/node-22%2B-191919?style=flat-square)](package.json)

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

## License

[MIT](LICENSE)
