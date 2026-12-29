# Outfit image prompt

Pass references to `scripts/image-tool.mjs edit` in this exact `--image` order: identity reference first, then the exact wardrobe cutouts in the listed order. Each `--image` is sent to OpenAI as a native image input in order (`Image 1`, `Image 2`, …). Keep exactly one of the two garment-reference blocks below (top and bottom, or one-piece), never both. Delete every other bracketed clause that does not apply and keep only the references you pass, renumber `Image N` labels so they match the number of `--image` flags passed, and replace `GARMENT PHRASE` and `FIDELITY PHRASE` (with their surrounding brackets) using exactly one of their quoted strings. Examples with shoes and no outer layer: shoes are `Image 4` for a top and bottom outfit, `Image 3` for a one-piece outfit.

```text
Use case: identity-preserve
Asset type: square outfit gallery photograph

Image 1: identity reference for the exact person to preserve.
[Image 2: exact top garment reference.
Image 3: exact bottom garment reference.]
[Image 2: exact one-piece garment reference.]
[Image 4: exact outer-layer reference. Preserve its real construction and closure exactly; never invent a zipper, buttons, placket, or opening.]
[Image 5: exact shoe or accessory reference.]

Primary request: Create a professional square editorial fashion photograph of the person from Image 1 wearing all of the exact referenced garments, and only those garments.

Outfit: [OUTFIT NAME]
Scene/backdrop: [RESTRAINED REAL-WORLD SETTING].

Subject: Preserve the same person's recognizable face, hair, age, build, skin texture, and body proportions. Dress them in [GARMENT PHRASE: "the exact top and bottom references" or "the exact one-piece garment reference as a single garment covering torso and legs — never split into a top and bottom"][ plus the exact outer-layer reference][ and the exact selected shoes/accessory]. Plain understated shoes and invisible basics such as socks are allowed only where needed when no shoe reference is provided. Do not add, replace, or invent any other visible clothing or accessory.

Style/medium: Photorealistic natural editorial fashion campaign with authentic skin and fabric texture and no synthetic AI polish.

Composition/framing: Square 1:1 image. Show the complete person and outfit from head through shoes. Keep the person centered and occupying most of the frame with modest breathing room. Use a relaxed, mostly front-facing pose with arms away from the torso so every item remains readable.

Lighting/mood: Warm professional natural light, realistic shadows, and restrained editorial color grading.

Garment fidelity: Preserve every referenced garment precisely: color, material, fit, construction, pattern, graphics, logos, text, proportions, distinctive details, and real closure construction. Keep [FIDELITY PHRASE: "the top and bottom" or "the one-piece garment"] recognizable without changing their natural length, tuck, or construction.

[Layered-look clause: Layer the exact inner garment and outer layer naturally so both remain visibly identifiable at their true lengths. First inspect the outer reference. If it has a real full front button or zipper closure, it may be worn naturally open or partly open using only that closure. If it is a pullover or has no full front opening, keep it closed exactly as designed. For an inner top, reveal it only at its real collar or neckline, sleeve or cuff edge, or a natural 2–4 cm untucked hem below the outer layer. For an inner one-piece garment, keep its true full length and let it fall naturally below the outer layer or show through the real front opening — never shorten or tuck it. Never invent, add, split, unzip, unbutton, or simulate a closure. Keep the outer garment at its true length even when it overlaps the inner garment.]

Avoid: Completely hidden selected garments, invented zippers, buttons, openings or plackets, unnatural layering, extra layers, hats, bags, scarves, jewelry, visible unreferenced undershirts, crossed arms, hands blocking clothing, garment redesign, changed logos or text, cropped feet, extra people, text overlays, watermarks, studio cutout appearance, or synthetic AI polish.
```

Use a corrective pass rather than repeating the same prompt when an output fails. Pass the failed output first (`Image 1`) followed by exact references (`Image 2`…), name the concrete failure, preserve successful parts, and restate the relevant fidelity or layering constraint.
