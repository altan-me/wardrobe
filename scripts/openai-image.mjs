import sharp from "sharp";
import { OPENAI_FALLBACK_OUTPUT_TOKENS } from "./usage-ledger.mjs";

export const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
export const DEFAULT_OPENAI_IMAGE_MODEL = "gpt-image-2";

export async function editOpenAIImage({
  key,
  baseUrl = DEFAULT_OPENAI_BASE_URL,
  model = DEFAULT_OPENAI_IMAGE_MODEL,
  prompt,
  images,
  size = "1024x1024",
  quality = "high",
  flow = null,
  onUsage = null,
}) {
  if (!key) throw new Error("OPENAI_API_KEY is not configured");
  if (!Array.isArray(images) || !images.length) throw new Error("editOpenAIImage requires at least one input image");

  const form = new FormData();
  form.set("model", model);
  form.set("prompt", prompt);
  form.set("size", size);
  form.set("quality", quality || "high");
  form.set("output_format", "png");
  for (const [index, image] of images.entries()) {
    const normalized = await sharp(image).rotate().toColorspace("srgb").png().toBuffer();
    form.append("image[]", new Blob([normalized], { type: "image/png" }), `image-${index + 1}.png`);
  }

  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(`${baseUrl}/images/edits`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: form,
      signal: AbortSignal.timeout(240000),
    });
    const result = await response.json().catch(() => ({}));
    // Only retry 429 (rejected before generation): 5xx can arrive after a paid image already generated.
    if (!response.ok) {
      if (response.status === 429 && attempt < 2) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Math.min(2000 * (2 ** attempt), 15000);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw new Error(result.error?.message || `OpenAI image request failed (${response.status})`);
    }
    const encoded = result.data?.[0]?.b64_json;
    if (!encoded) throw new Error("OpenAI image response did not contain image data");
    if (onUsage) {
      const usage = result.usage || null;
      const inputDetails = usage?.input_tokens_details || {};
      const fallbackImageOut = OPENAI_FALLBACK_OUTPUT_TOKENS[size]?.[quality] || 0;
      try {
        await onUsage({
          provider: "openai",
          model: result.model || model,
          flow,
          size,
          quality,
          textIn: inputDetails.text_tokens ?? (inputDetails.image_tokens ? 0 : usage?.input_tokens || 0),
          imageIn: inputDetails.image_tokens || 0,
          textOut: usage?.output_tokens_details?.text_tokens || 0,
          imageOut: usage?.output_tokens_details?.image_tokens ?? usage?.output_tokens ?? fallbackImageOut,
          estimated: !usage,
        });
      } catch { /* tracking never fails the generation (appendUsageEntry also swallows) */ }
    }
    return Buffer.from(encoded, "base64");
  }
}
