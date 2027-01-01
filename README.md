<div align="center">

# Wardrobe

Your wardrobe, extracted and organized with AI.

[![License: MIT](https://img.shields.io/badge/license-MIT-191919?style=flat-square)](LICENSE) [![Bun 1.3+](https://img.shields.io/badge/bun-1.3%2B-191919?style=flat-square&logo=bun&logoColor=FBF0DF)](package.json) [![CI](https://img.shields.io/github/actions/workflow/status/altan-me/wardrobe/container.yml?style=flat-square)](https://github.com/altan-me/wardrobe/actions/workflows/container.yml)
<br>
[![React 19](https://img.shields.io/badge/react-19.2-191919?style=flat-square&logo=react&logoColor=61DAFB)](package.json) [![Vite 8](https://img.shields.io/badge/vite-8-191919?style=flat-square&logo=vite&logoColor=646CFF)](package.json) [![Docker](https://img.shields.io/badge/docker-distroless%20nonroot-191919?style=flat-square&logo=docker&logoColor=2496ED)](Dockerfile)
<br>
[![Mistral Vision](https://img.shields.io/badge/Mistral-vision-191919?style=flat-square&logo=mistralai&logoColor=FF7000)](#configuration) [![OpenAI gpt-image](https://img.shields.io/badge/OpenAI-gpt--image-191919?style=flat-square&logo=openai&logoColor=white)](#configuration) [![Google Gemini Nano Banana 3](https://img.shields.io/badge/Gemini-Nano%20Banana%203-191919?style=flat-square&logo=googlegemini&logoColor=white)](#configuration)

Forked from **[tandpfun/wardrobe](https://github.com/tandpfun/wardrobe)** by [@thijs](https://x.com/thijs) ([original post](https://x.com/thijs/status/2076812846793650485)).
This fork uses **Mistral vision** for garment detection, **OpenAI `gpt-image`** (or **Google Gemini Nano Banana 3** via `IMAGE_PROVIDER=gemini`) for cutouts and modeled photos, and adds crop editing, outfit building, color themes, and a distroless Docker image.

</div>

![Wardrobe gallery](docs/screenshots/gallery.png)

![Modeled wardrobe editor](docs/screenshots/editor.png)

![Saved outfit viewer](docs/screenshots/outfits.png)

## Quick start

Prerequisites: **Bun 1.3 or newer**, a Mistral API key, and an image-generation API key — either an **OpenAI API key** (default; billing is separate from a ChatGPT subscription) or a **paid Google Gemini API key** when `IMAGE_PROVIDER=gemini`.

```bash
git clone https://github.com/altan-me/wardrobe.git
cd wardrobe
bun install
cp .env.example .env
```

1. Fill in `MISTRAL_API_KEY` and `OPENAI_API_KEY` in `.env` (or set `IMAGE_PROVIDER=gemini` and `GEMINI_API_KEY` instead of `OPENAI_API_KEY`), and set a strong `AUTH_PASSWORD` of at least 8 characters (login username defaults to `admin`, override with `AUTH_USERNAME`). The server refuses to start without a valid `AUTH_PASSWORD`.
2. Start the dev server and open [http://localhost:5173](http://localhost:5173) (or `http://<your-LAN-IP>:5173` from another device):

```bash
bun run dev
```

The model reference photo (used for modeled photos of you) can either be placed at `data/model-reference.png` beforehand **or uploaded right in the web UI** — click the import button when prompted, choose a photo, and save. It is normalized to PNG and written to `data/model-reference.png` immediately (no restart needed). You can also replace or remove it anytime at the bottom of the import panel. Servers bind to `0.0.0.0` (all interfaces) by default so phones and other LAN devices can connect; override with `HOST` if you want loopback-only.

## Features

- **Photo import (drag, drop, paste, or file picker):** Mistral vision detects each garment, category, colors, and detail tags with live progress feedback.
- **Adjustable crops:** Auto-crops are shown on the original photo with drag-to-move, corner resize, live preview, and reset-to-auto before generation (re-cropping is local and free).
- **Clean cutouts & modeled photos:** OpenAI `gpt-image` or Gemini Nano Banana 3 (`IMAGE_PROVIDER=gemini`) creates product cutouts (cleaned locally with chroma-key removal and an edge-tolerance fallback slider) and modeled previews of you wearing the item. Click any review image to enlarge it.
- **Wardrobe gallery:** Filter by category, edit names/tags/colors (with image color picker and palette extraction), and save everything to `data/library.json`.
- **Outfit ideas:** Click **Create outfit**, pick 2–8 pieces across categories, and save to the **Outfits** tab — optionally generating a modeled photo of yourself wearing the full combination. Outfit records are saved in `data/looks.json` and generated images in `data/outfit-images/`; deleting an outfit never deletes your clothes.
- **Hamburger menu:** Switch between **Default** and **Soft pink** themes (saved per browser), and preview (click to enlarge) or replace your model reference photo anytime.

## Configuration

All settings live in `.env` (never committed; restart `bun run dev` after editing `.env`).

| Variable | Code default (when unset) | Purpose |
| --- | --- | --- |
| `AUTH_PASSWORD` | **Required** | Single-user login password (min 8 characters; app refuses to start if unset or too short) |
| `AUTH_USERNAME` | `admin` | Single-user login username |
| `MISTRAL_API_KEY` | Required (web UI) | Garment detection and tagging |
| `IMAGE_PROVIDER` | `openai` | Image generation backend for the web app: `openai` or `gemini` (Gemini Nano Banana 3). Agent skills stay on OpenAI |
| `OPENAI_API_KEY` | Required when `IMAGE_PROVIDER=openai` | Cutout and modeled photo generation (and agent skills) |
| `GEMINI_API_KEY` | Required when `IMAGE_PROVIDER=gemini` | Google Gemini API key (**paid tier only** for `gemini-nano-banana-3`; `GOOGLE_API_KEY` also accepted as fallback) |
| `GEMINI_IMAGE_MODEL` | `gemini-nano-banana-3` | Gemini image model ID |
| `GEMINI_IMAGE_SIZE` | `1K` | Gemini output resolution (`1K`, `2K`, `4K`, `8K` on Nano Banana 3 — `1K` is cheapest at ~$0.034/image; `2K` ~$0.05) |
| `MISTRAL_VISION_MODEL` | `mistral-large-4` | Vision model (`mistral-small-latest` or `mistral-5-flash` for cheaper/faster options) |
| `MISTRAL_VISION_REASONING_EFFORT` | `high` | Reasoning effort (`low`/`medium`/`high` for Large 4; `none`/`high` for Small 4; `low`/`high`/`max` for `mistral-5-flash` — it does not accept `medium` or `none`) |
| `OPENAI_IMAGE_MODEL` | `gpt-image-2` | Image generation/edit model |
| `OPENAI_IMAGE_QUALITY` | `high` | Image quality (`low`/`medium`/`high` — use `medium` to spend less while testing) |
| `IMAGE_BUDGET_USD` | _(unset)_ | Optional monthly image-generation budget in USD; shown as a progress bar in the header menu. Local spend is estimated from provider token counts recorded in `data/usage.jsonl` (list prices, not your remaining prepaid balance) |
| `WARDROBE_MODEL_REFERENCE` | `data/model-reference.png` | Path to your identity reference photo |
| `WARDROBE_DATA_DIR` | `data` | Local data directory |
| `PORT` | `3000` (prod server) | Port for `bun start` and container runtime |
| `HOST` | `0.0.0.0` | Bind address (`127.0.0.1` to restrict to this machine only) |
| `MISTRAL_API_BASE_URL` / `OPENAI_API_BASE_URL` / `GEMINI_API_BASE_URL` | Official API URLs | Optional custom endpoint overrides |

The table lists the code defaults used when a variable is unset. `.env.example` prefills newer models for cheaper/faster use: `MISTRAL_VISION_MODEL=mistral-5-flash`, `MISTRAL_VISION_REASONING_EFFORT=low`, and `OPENAI_IMAGE_MODEL=gpt-image-2.5-sunburst`.

**Privacy & security notes:**
- **Single-user session login:** All `/api/` routes (including photos and generation endpoints) require a signed-in session. Sessions use an `HttpOnly`, `SameSite=Lax` cookie (`Secure` is added automatically over HTTPS) and **do not expire** — they persist in `data/.auth-sessions.json` across server and container restarts, and the browser cookie's 400-day lifetime (browser maximum) is refreshed every time the app opens. You stay signed in until you tap **Sign out** (hamburger menu) or change `AUTH_PASSWORD`. Passwords are checked with `scrypt` + constant-time comparison, and logins are rate-limited (5 failures per 5 minutes per IP). Cross-origin `Origin` / `Sec-Fetch-Site` headers and non-JSON bodies on state-changing requests are rejected as CSRF protection.
- **LAN HTTP is not encrypted:** Traffic between your phone and the server on `http://<lan-ip>:3000` is plain HTTP, so use it on a trusted home network — not public Wi-Fi. Never port-forward port `3000` directly to the internet; for access away from home use [Tailscale](https://tailscale.com/) or an HTTPS reverse proxy in front of it.
- For loopback-only use, set `HOST=127.0.0.1` and map Docker with `-p 127.0.0.1:3000:3000`.
- "Local-first" means **stored locally on your machine** (`data/` and `.env` are gitignored), not offline: photos are sent to Mistral for analysis and to OpenAI or Google Gemini (whichever `IMAGE_PROVIDER` selects) for image generation.
- Vision analysis costs fractions of a cent per photo; image generation is the main cost and scales with `OPENAI_IMAGE_QUALITY` / `GEMINI_IMAGE_SIZE` and regenerations.

## Scripts

| Command | What it does |
| --- | --- |
| `bun run dev` | Development server with Vite HMR (`http://localhost:5173`) |
| `bun test` / `bun run check` | Run the test suite / run tests + production frontend build |
| `bun run build && bun start` | Build `dist/` and run the standalone Bun server (`server.mjs`, no Vite at runtime) on `http://<your-LAN-IP>:3000` (requires `AUTH_PASSWORD` in `.env`) |

## Agent skills (optional)

Two agent skills in `.agents/skills/` work in shell-capable coding agents (Codex, OpenCode, etc.) and use `scripts/image-tool.mjs` (OpenAI `gpt-image` via `OPENAI_API_KEY` in `.env`) plus local chroma cleanup — no Codex `imagegen` skill or Mistral key needed. Implicit invocation is disabled so they only run when explicitly called:

```text
$import-clothes Import the clothes from ~/Pictures/outfits, create modeled photos, and add them to this wardrobe.
$generate-outfits Create modeled outfit ideas from my wardrobe.
```

Details: [import-clothes/SKILL.md](.agents/skills/import-clothes/SKILL.md), [generate-outfits/SKILL.md](.agents/skills/generate-outfits/SKILL.md).

## Docker image (CI → GHCR)

[`.github/workflows/container.yml`](.github/workflows/container.yml) runs `bun run check` on Bun and builds a `linux/amd64` image on `gcr.io/distroless/cc-debian13:nonroot` with the Bun binary copied in (no Node.js or shell in the image, runs as non-root UID `65532`, runtime dependencies limited to `sharp` and the server `.mjs` files — no Vite or React).

- Pushes to `ghcr.io/<owner>/wardrobe` on `main` (`:latest`, `:sha-...`) and `v*` tags, using the built-in `GITHUB_TOKEN`. PRs run tests and build the image without pushing.
- `.env` and `data/` are excluded via `.dockerignore` — secrets and personal photos are never baked into the image.
- New GHCR packages default to **private**: either make the package public in GitHub Packages settings or `docker login ghcr.io` before pulling.

### Run on your LAN and open on your phone

1. Make sure `.env` has `MISTRAL_API_KEY`, an image key (`OPENAI_API_KEY`, or `GEMINI_API_KEY` with `IMAGE_PROVIDER=gemini`), and a strong `AUTH_PASSWORD` (copy `.env.example` if starting fresh).
2. Build and start with Docker Compose (included `docker-compose.yml` publishes port `3000` on all interfaces and persists data in a named volume):

   ```bash
   docker compose up -d --build
   ```

   Or with plain Docker (builds locally so it works on any CPU architecture):

   ```bash
   docker build -t wardrobe .
   docker run -d --name wardrobe \
     --restart unless-stopped \
     -p 3000:3000 \
     --env-file .env \
     -v wardrobe-data:/app/data \
     wardrobe
   ```

   Or pull the prebuilt GHCR image instead of `wardrobe` in `docker run` (log in to `ghcr.io` first if the package is private; `linux/amd64` only from CI).

3. Find your server's LAN IP (e.g. `hostname -I` or `ip addr` on Linux, `ipconfig getifaddr en0` on macOS, `ipconfig` on Windows — usually something like `192.168.1.42`).
4. On your phone **connected to the same Wi-Fi**, open `http://192.168.1.42:3000` (replace with your IP), enter username `admin` (or your `AUTH_USERNAME`) and your `AUTH_PASSWORD`. You can use your browser's **Add to Home Screen** to keep it as an icon — it opens full-screen like an app. Your password manager / autofill will offer to save the login.
5. If the phone cannot connect, check that the host firewall allows inbound TCP port `3000` (e.g. `sudo ufw allow 3000/tcp`) and that your Wi-Fi does not have client/AP isolation enabled.

Notes:
- Open [http://localhost:3000](http://localhost:3000) on the host machine and **upload your model reference photo in the web UI** when prompted — it is saved to `/app/data/model-reference.png` inside the `wardrobe-data` volume, so it persists across container restarts and updates.
- If you prefer to mount `model-reference.png` read-only from the host instead, add `-v "$PWD/data/model-reference.png:/app/data/model-reference.png:ro"` (Web UI upload/replace is then disabled by the read-only mount). If you mount a whole host folder to `/app/data`, run `chown -R 65532:65532 ./data` on Linux first so the non-root container user can write to it.
- Updating `AUTH_PASSWORD` in `.env` and restarting (`docker compose up -d`) invalidates all existing sessions, so you'll sign in again on your phone.
- To keep the container reachable only from the host itself, change the port mapping to `"127.0.0.1:3000:3000"`.

## License

[MIT](LICENSE). Original project by [tandpfun/wardrobe](https://github.com/tandpfun/wardrobe) — MIT license retained.
