---
name: generate-outfits
description: Curate complete outfits from the local Wardrobe database and generate identity-preserving square modeled photos for every selected look end to end. Use when a user asks Codex for outfit ideas, combinations, looks, styling suggestions, a lookbook, or modeled outfit images based on clothes already imported into this Wardrobe.
---

# Generate Outfits

Create a complete local outfit collection from `data/library.json`: select strong combinations, generate a square modeled image for each, verify every result, and deliver the finished looks and images under `data/`.

## Begin with the count

Ask `How many outfits would you like me to generate?` unless the user already provided a positive count. Do not choose a default silently.

Also obtain the intended season, occasions, dress codes, or styling direction when the user named them. Otherwise create a balanced everyday mix without blocking on more questions.

Do the workflow end to end after receiving the count. Do not stop after returning suggestions, a manifest, or prompts.

## Requirements

- Generate all modeled outfit images with the repo's bundled CLI `bun scripts/image-tool.mjs` (run from the repository root), which calls OpenAI's Images Edit API (`gpt-image-2` by default).
- Require `OPENAI_API_KEY` in `.env` (the CLI loads `.env` automatically) or the environment before generating any image.
- Require `data/library.json`, enough tops+bottoms and/or one-pieces for the requested count, and a local identity reference at `data/model-reference.png` or `WARDROBE_MODEL_REFERENCE`.
- Keep every source garment and identity image local and unchanged.
- Never add `data/`, the identity reference, garment images, or generated photos to Git.
- Use only wardrobe items that exist in the current database and whose local assets resolve successfully.
- Generate exactly the requested number of unique outfits and exactly one accepted modeled photo for each.

## Parallel work

Use subagents when the user requests more than eight outfits or explicitly asks for parallel generation. Keep one main agent responsible for the complete wardrobe inventory, global combination uniqueness, garment-usage balance, manifest reconciliation, and final QA.

Assign each worker a disjoint set of outfit IDs plus the exact identity and garment reference paths. Require every worker to return the outfit ID, filled prompt, reference list, generated path, status, and visual-review notes. Never allow two workers to generate or write the same outfit ID. Run workers in waves when concurrency is limited, reconcile results after every wave, and resume only missing or failed IDs.

## 1. Inspect the wardrobe

Read `data/library.json`. Resolve `/api/import/library/FILENAME` assets to `data/imported/FILENAME`. Group items by:

- `upperbody` — tops
- `wholebody_up` — jackets and outer layers
- `lowerbody` — bottoms
- `one_piece` — one-piece garments (dresses, jumpsuits, rompers)
- `accessories_up` — optional accessories
- `shoes` — optional shoes

Create checkerboard contact sheets of at most 12 garment cutouts and inspect them. Use both metadata and visual evidence; do not style from filenames or colors alone.

If the wardrobe cannot support the requested number of genuinely distinct outfits, tell the user the maximum useful count and ask whether to continue with that number.

## 2. Curate the combinations

Each outfit must contain either exactly one top and one bottom, or one one-piece garment paired with shoes (and optionally an outer layer or restrained accessory) — never a separate top or bottom with a one-piece, and always 2–8 pieces in total (the app requires 2–8). Use these principles recovered from the established Wardrobe outfit workflow:

- Favor tonal or analogous color harmony for cohesion.
- Use complementary contrast selectively and keep one color or garment dominant.
- Let one graphic, pattern, texture, or saturated piece carry the statement.
- Balance visual weight and silhouette: pair fuller bottoms with a cleaner top; keep heavier layers over a simple base.
- Use outer layers to frame the base look, repeat a present color, or add one controlled contrast.
- Keep layered looks physically plausible and make every selected garment visibly identifiable.
- Diversify garment usage instead of repeatedly leaning on the easiest neutral pieces.

Cover a useful mix of the user’s requested contexts. Without specific direction, balance casual, smart-casual, warm-weather, layered, dark-tonal, and statement looks as the wardrobe permits.

Build `$WORK/outfits.json` with the final target count:

```json
{
  "version": 1,
  "outfits": [
    {
      "id": "outfit-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
      "name": "Navy & Camel Classic",
      "occasion": ["smart-casual", "office"],
      "garmentIds": ["import-...", "import-..."],
      "reason": "Deep navy and camel create controlled warm-cool contrast.",
      "setting": "a quiet warm-stone courtyard with restrained greenery",
      "image": "outfit-images/outfit-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx.png",
      "status": "planned"
    }
  ]
}
```

Give each outfit a unique UUID as its ID (`outfit-<uuid>`) and use it consistently as the image filename. Reject duplicate garment combinations even when names or settings differ.

## 3. Prepare references and prompts

Create one generation package per outfit:

1. Identity reference
2. Separates outfit: exact top cutout, then exact bottom cutout. One-piece outfit: one exact one-piece cutout instead (never both, and never add a separate top or bottom).
3. Optional exact outer layer
4. Exact shoes or accessory only when deliberately selected — except with a one-piece, where shoes are required to reach the 2-piece minimum

Read [references/outfit-image-prompt.md](references/outfit-image-prompt.md) and fill its template from the exact outfit record. Inspect every outer-layer reference before choosing the layered clause; never infer a zipper, buttons, placket, opening, or closure.

Rotate restrained warm, natural settings across the collection while keeping one cohesive editorial art direction.

## 4. Generate every outfit

Create one square 1:1 modeled PNG per outfit with `scripts/image-tool.mjs edit --size 1024x1024`. Save working outputs outside `data/` until they pass review. Use the smallest valid set of references for each call and never omit a selected garment. Pass `--image` flags in the exact order from step 3 (identity reference first, then top and bottom — or the one-piece cutout instead — then optional outer layer, then optional shoes/accessory): each `--image` becomes a native OpenAI input image (`Image 1`, `Image 2`, …) in that order. In the filled prompt, keep `Image N` labels matching the `--image` flags you actually pass (with shoes and no outer layer: `Image 4` for a top and bottom outfit, `Image 3` for a one-piece outfit).

```bash
# Separates outfit: pass --image "<top cutout>" then --image "<bottom cutout>" as shown below.
# One-piece outfit: replace BOTH of those lines with one line: --image "<one-piece cutout>"
bun scripts/image-tool.mjs edit \
  --size 1024x1024 \
  --image "<identity reference>" \
  --image "<top cutout>" \
  --image "<bottom cutout>" \
  [--image "<outer layer cutout>"] \
  --prompt "<filled outfit prompt>" \
  --out "$WORK/outfit-work/OUTFIT-ID.png"
```

Create `$WORK/outfit-work/` first if needed. Generate in bounded batches to avoid OpenAI rate limits (`429`) when the collection is large. Track every outfit as `planned`, `generated`, `accepted`, or `failed`; resume only missing or failed IDs.

## 5. Verify and correct

Compare every output against the identity and all garment references. Inspect contact sheets of at most 12 modeled outfits, then open questionable images individually.

Require:

- recognizable identity, face, hair, age, build, and body proportions
- every selected garment present and recognizable
- exact garment color, material, fit, construction, graphics, logos, text, proportions, and closures
- complete head-to-shoes framing with readable outfit and realistic anatomy
- natural layering without invented openings or hidden inner pieces
- no unselected visible garments except plain neutral shoes or invisible basics when no shoes were selected
- no extra person, text overlay, watermark, product mockup, or synthetic AI polish

Regenerate identity drift, missing or redesigned garments, fake closures or text, anatomy failures, or cropped feet. Do not mark an outfit accepted based on plausibility alone.

## 6. Deliver locally

After all requested outfits pass:

1. Create `data/outfit-images/` if needed.
2. Copy each accepted PNG to `data/outfit-images/outfit-<uuid>.png` (the UUID must be 36 hex/hyphen characters).
3. Atomically write/update `data/looks.json` as a JSON array, preserving existing records, replacing any record with the same id, and adding one record per accepted outfit with this exact schema (map manifest `garmentIds` to `itemIds`, `name` to `name`, `occasion` joined to a string for `note`, and `modeledImage` to the served asset path):

```json
{
  "id": "outfit-<uuid>",
  "name": "Navy & Camel Classic",
  "itemIds": ["import-...", "import-..."],
  "note": "smart-casual, office",
  "modeledImage": "/api/import/outfit-assets/outfit-<uuid>.png",
  "status": "ready",
  "error": null,
  "createdAt": "2026-01-01T00:00:00.000Z",
  "updatedAt": "2026-01-01T00:00:00.000Z"
}
```

4. Reopen every copied file and verify that this run's image count, unique outfit IDs, and records in `data/looks.json` all equal the number requested in this run, with no duplicate IDs.

The app reads `data/looks.json` (not `data/outfits.json`) and serves images only from `/api/import/outfit-assets/outfit-<uuid>.png`, so refresh the Outfits tab to display the delivered looks.

## Finish

Report the requested and completed count, output paths, any regenerated failures, and the styling mix. Display up to 12 modeled outfits in chat and point the user to the local folder for the rest.
