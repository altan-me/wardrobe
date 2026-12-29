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
          part: { type: "string", enum: ["upperbody", "wholebody_up", "lowerbody", "one_piece", "accessories_up", "shoes"] },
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

function extractItemsJson(content) {
  const raw = typeof content === "string"
    ? content
    : Array.isArray(content) ? content.filter((part) => part?.type === "text" && typeof part.text === "string").map((part) => part.text).join("") : "";
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  if (!cleaned) throw new Error("empty output");
  const parsed = JSON.parse(cleaned);
  if (!Array.isArray(parsed?.items)) throw new Error("missing items array");
  return parsed.items.slice(0, 8);
}

async function requestMistralChat({ key, baseUrl, body }) {
  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
      signal: AbortSignal.timeout(180000),
      body: JSON.stringify(body),
    });
    if (response.ok) return response.json();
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
      const detail = Array.isArray(parsed.detail) ? JSON.stringify(parsed.detail) : parsed.detail;
      message = parsed.message || detail || message;
    } catch { if (text) message += `: ${text.slice(0, 200)}`; }
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
}

export async function analyzeGarments({ key, baseUrl = DEFAULT_MISTRAL_BASE_URL, model = DEFAULT_VISION_MODEL, image, reasoningEffort }) {
  if (!key) throw new Error("MISTRAL_API_KEY is not configured");
  // Small 4 documents high/none; Large 4 documents low/medium/high (and never none). Other models use their default unless overridden.
  const supportsEffort = model.startsWith("mistral-small") || model.startsWith("mistral-large-4") || model === "mistral-large-latest";
  const effort = reasoningEffort || (supportsEffort ? "high" : undefined);

  for (let pass = 0; pass < 2; pass += 1) {
    // On retry after truncated/invalid JSON, drop thinking effort so reasoning tokens cannot eat the output budget.
    const currentEffort = pass === 0 ? effort : model.startsWith("mistral-small") ? "none" : model.startsWith("mistral-large") ? "low" : effort;
    let result;
    try {
      result = await requestMistralChat({
        key,
        baseUrl,
        body: {
          model,
          max_tokens: currentEffort || model.startsWith("mistral-") ? 16000 : 2400,
          ...(currentEffort ? { reasoning_effort: currentEffort } : {}),
          ...(model.startsWith("ministral") ? { temperature: 0 } : {}),
          messages: [
            { role: "system", content: "You are a wardrobe tagging assistant with precise visual grounding. Output ONLY a JSON object matching the wardrobe_items schema — no prose, no markdown fences." },
            {
              role: "user",
              content: [
                { type: "text", text: "Identify every distinct wearable clothing item visible in this image. A photo may show one isolated garment or a person wearing several items. Return one record per actual item that should enter a wardrobe (at most 8 items, largest/most prominent first). Ignore non-wearable background objects. For each item, first locate its outer fabric edges visually, then give a tight bounding box around ONLY that garment using integer coordinates normalized to a 1000 by 1000 grid where (0, 0) is the top-left corner of the image and (1000, 1000) is the bottom-right corner: x and y are the top-left corner of the box, width and height are its size (ensure x + width <= 1000 and y + height <= 1000). Include the complete garment from outer collar/hood to bottom hem and outermost sleeve/cuff/strap tips — do not cut off sleeves, collars, cuffs, hoods, straps, or hems. Exclude the wearer's face, neck, hair, hands, bare arms, and uncovered legs/skin that extend outside this garment, and exclude overlapping adjacent garments wherever their edges separate (boxes may overlap when layers overlap, but each box frames one item). Use only these category ids: upperbody, wholebody_up, lowerbody, one_piece (a single garment covering torso and legs, such as a dress or jumpsuit), accessories_up, shoes. Suggest a concise specific name, primary hex color (#rrggbb), optional genuinely distinct secondary hex color (or null), and 1-4 useful lowercase detail tags." },
                { type: "image_url", image_url: `data:image/png;base64,${image.toString("base64")}` },
              ],
            },
          ],
          response_format: { type: "json_schema", json_schema: { name: "wardrobe_items", strict: true, schema: WARDROBE_SCHEMA } },
        },
      });
    } catch (error) {
      // Network timeout / transient fetch failure: allow one retry; HTTP 4xx errors are thrown immediately.
      if (pass === 0 && !(error?.status >= 400 && error?.status < 500)) continue;
      throw error;
    }

    try {
      return extractItemsJson(result.choices?.[0]?.message?.content);
    } catch {
      if (pass === 1) {
        const reason = result.choices?.[0]?.finish_reason === "length" ? "response was cut off at the token limit" : "model did not return valid items JSON";
        throw new Error(`Mistral analysis failed (${reason})`);
      }
    }
  }
}
