import sharp from "sharp";

export const DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";
export const DEFAULT_GEMINI_IMAGE_MODEL = "gemini-nano-banana-3";

const ASPECT_RATIOS = {
  "1024x1024": "1:1",
  "1536x1024": "3:2",
  "1024x1536": "2:3",
};

export async function editGeminiImage({
  key,
  baseUrl = DEFAULT_GEMINI_BASE_URL,
  model = DEFAULT_GEMINI_IMAGE_MODEL,
  imageSize = "1K",
  prompt,
  images,
  size = "1024x1024",
}) {
  if (!key) throw new Error("GEMINI_API_KEY is not configured");
  if (!Array.isArray(images) || !images.length) throw new Error("editGeminiImage requires at least one input image");

  const parts = [{ text: prompt }];
  for (const image of images) {
    const png = await sharp(image).rotate().toColorspace("srgb").png().toBuffer();
    parts.push({ inlineData: { mimeType: "image/png", data: png.toString("base64") } });
  }

  const payload = {
    contents: [{ role: "user", parts }],
    generationConfig: {
      responseModalities: ["IMAGE"],
      imageConfig: { aspectRatio: ASPECT_RATIOS[size] || "1:1", imageSize: imageSize || "1K" },
    },
  };

  for (let attempt = 0; ; attempt += 1) {
    const response = await fetch(`${baseUrl}/models/${model.replace(/^models\//, "")}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(240000),
    });
    const result = await response.json().catch(() => ({}));
    // Same billing guard as OpenAI: retry only 429 (rejected before generation), never 5xx.
    if (!response.ok) {
      if (response.status === 429 && attempt < 2) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const delayMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Math.min(2000 * (2 ** attempt), 15000);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw new Error(result.error?.message || `Gemini image request failed (${response.status})`);
    }
    // Nano Banana 3 may emit thought parts alongside the final image — take the first non-thought image part.
    const responseParts = result.candidates?.[0]?.content?.parts || [];
    const imagePart = responseParts.find((part) => !part.thought && part.inlineData?.data);
    const encoded = imagePart?.inlineData?.data;
    if (!encoded) {
      const reason = result.candidates?.[0]?.finishReason || result.promptFeedback?.blockReason;
      throw new Error(`Gemini image response did not contain image data${reason ? ` (${reason})` : ""}`);
    }
    // Model may return JPEG or PNG; normalize to PNG so all downstream assets are PNG as labeled.
    return sharp(Buffer.from(encoded, "base64")).png().toBuffer();
  }
}
