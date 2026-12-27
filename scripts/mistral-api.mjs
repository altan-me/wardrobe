export const DEFAULT_MISTRAL_BASE_URL = "https://api.mistral.ai/v1";
export const DEFAULT_VISION_MODEL = "mistral-large-4";

const WARDROBE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          name: { type: "string" },
          part: { type: "string", enum: ["upperbody", "wholebody_up", "lowerbody", "accessories_up", "shoes"] },
          color: { type: "string" },
          secondaryColor: { anyOf: [{ type: "string" }, { type: "null" }] },
          tags: { type: "array", items: { type: "string" } },
          boundingBox: {
            type: "object",
            additionalProperties: false,
            properties: {
              x: { type: "integer" },
              y: { type: "integer" },
              width: { type: "integer" },
              height: { type: "integer" },
            },
            required: ["x", "y", "width", "height"],
          },
        },
        required: ["name", "part", "color", "secondaryColor", "tags", "boundingBox"],
      },
    },
  },
  required: ["items"],
};

export async function analyzeGarments({ key, baseUrl = DEFAULT_MISTRAL_BASE_URL, model = DEFAULT_VISION_MODEL, image, reasoningEffort }) {
  if (!key) throw new Error("MISTRAL_API_KEY is not configured");
  // Small 4 documents high/none; Large 4 documents low/medium/high (and never none). Other models use their default unless overridden.
  const supportsEffort = model.startsWith("mistral-small") || model.startsWith("mistral-large-4") || model === "mistral-large-latest";
  const effort = reasoningEffort || (supportsEffort ? "high" : undefined);

  let response;
  for (let attempt = 0; ; attempt += 1) {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
      signal: AbortSignal.timeout(180000),
      body: JSON.stringify({
        model,
        // max_tokens is a ceiling: thinking tokens plus JSON need headroom so JSON never truncates.
        max_tokens: effort || model.startsWith("mistral-") ? 6000 : 2400,
        ...(effort ? { reasoning_effort: effort } : {}),
        ...(model.startsWith("ministral") ? { temperature: 0 } : {}),
        messages: [
          { role: "system", content: "You are a wardrobe tagging assistant with precise visual grounding. Return JSON matching the wardrobe_items schema." },
          {
            role: "user",
            content: [
              { type: "text", text: "Identify every distinct wearable clothing item visible in this image. A photo may show one isolated garment or a person wearing several items. Return one record per actual item that should enter a wardrobe (at most 8 items, largest/most prominent first). Ignore non-wearable background objects. For each item, first locate its outer fabric edges visually, then give a tight bounding box around ONLY that garment using integer coordinates normalized to a 1000 by 1000 grid where (0, 0) is the top-left corner of the image and (1000, 1000) is the bottom-right corner: x and y are the top-left corner of the box, width and height are its size (ensure x + width <= 1000 and y + height <= 1000). Include the complete garment from outer collar/hood to bottom hem and outermost sleeve/cuff/strap tips — do not cut off sleeves, collars, cuffs, hoods, straps, or hems. Exclude the wearer's face, neck, hair, hands, bare arms, and uncovered legs/skin that extend outside this garment, and exclude overlapping adjacent garments wherever their edges separate (boxes may overlap when layers overlap, but each box frames one item). Use only these category ids: upperbody, wholebody_up, lowerbody, accessories_up, shoes. Suggest a concise specific name, primary hex color (#rrggbb), optional genuinely distinct secondary hex color (or null), and 1-4 useful lowercase detail tags." },
              { type: "image_url", image_url: `data:image/png;base64,${image.toString("base64")}` },
            ],
          },
        ],
        response_format: { type: "json_schema", json_schema: { name: "wardrobe_items", strict: true, schema: WARDROBE_SCHEMA } },
      }),
    });
    if (response.ok) break;
    const text = await response.text().catch(() => "");
    if (response.status === 429 && attempt < 3) {
      const retryAfter = Number(response.headers.get("retry-after"));
      const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Math.min(2000 * (2 ** attempt), 15000);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      continue;
    }
    let message = `Mistral analysis failed (${response.status})`;
    try {
      const parsed = JSON.parse(text);
      message = parsed.message || parsed.detail || (Array.isArray(parsed.detail) ? JSON.stringify(parsed.detail) : null) || message;
    } catch { if (text) message += `: ${text.slice(0, 200)}`; }
    throw new Error(message);
  }

  const result = await response.json();
  const content = result.choices?.[0]?.message?.content;
  const outputText = typeof content === "string"
    ? content
    : Array.isArray(content) ? content.filter((part) => part?.type === "text" && typeof part.text === "string").map((part) => part.text).join("") : "";
  if (!outputText.trim()) throw new Error("Mistral analysis returned no text output");
  let parsed;
  try { parsed = JSON.parse(outputText); }
  catch { throw new Error("Mistral analysis returned invalid JSON"); }
  if (!Array.isArray(parsed?.items)) throw new Error("Mistral analysis returned an invalid clothing list");
  return parsed.items.slice(0, 8);
}
