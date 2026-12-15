// AI — Google Gemini (free tier key from Google AI Studio).
// Replaces the Muse platform's ctx.inference (chat / structured JSON)
// and ctx.tool.generate_media (images).
// Without GEMINI_API_KEY every AI action fails with a clear Arabic error
// instead of pretending to work.

import { GoogleGenAI } from "@google/genai";

export function aiConfigured() {
  return Boolean(process.env.GEMINI_API_KEY);
}

function client() {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error(
      "مفتاح الذكاء الاصطناعي غير مضبوط — أضف GEMINI_API_KEY (من Google AI Studio) في متغيرات بيئة الخادم",
    );
  }
  return new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
}

const TEXT_MODEL = process.env.GEMINI_TEXT_MODEL || "gemini-2.5-flash";
const IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image";

/** Structured JSON completion: the model must answer with JSON matching `schema` (Gemini responseSchema format). */
export async function completeJson(prompt, schema, { timeoutMs = 150000 } = {}) {
  const ai = client();
  const res = await withTimeout(
    ai.models.generateContent({
      model: TEXT_MODEL,
      contents: prompt,
      config: { responseMimeType: "application/json", responseSchema: schema },
    }),
    timeoutMs,
  );
  const text = res.text ?? "";
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("تعذّر فهم رد الذكاء الاصطناعي — حاول مرة أخرى");
  }
}

/** Plain text completion (currently unused by the actions, kept for parity). */
export async function completeText(prompt, { timeoutMs = 120000 } = {}) {
  const ai = client();
  const res = await withTimeout(
    ai.models.generateContent({ model: TEXT_MODEL, contents: prompt }),
    timeoutMs,
  );
  return res.text ?? "";
}

/** Image generation. Returns { base64, mime }.
 * Gemini image models have NO free-tier API quota (429 limit: 0 without
 * billing — verified 2026-12-15), so on any Gemini failure we fall back to
 * the free keyless Pollinations classic endpoint (1 image / 45s per IP,
 * small logo, best effort). If billing is ever enabled on the Gemini key,
 * the Gemini path simply starts succeeding again and wins. */
export async function generateImage(prompt, orientation = "square") {
  if (process.env.GEMINI_API_KEY) {
    try {
      return await generateImageGemini(prompt, orientation);
    } catch (e) {
      console.error("[image] Gemini failed, falling back to Pollinations:", e?.message ?? e);
    }
  }
  return generateImagePollinations(prompt, orientation);
}

async function generateImageGemini(prompt, orientation) {
  const ai = client();
  const aspectRatio =
    orientation === "portrait" ? "9:16" : orientation === "landscape" ? "16:9" : "1:1";
  const res = await withTimeout(
    ai.models.generateContent({
      model: IMAGE_MODEL,
      contents: prompt,
      config: {
        responseModalities: ["IMAGE"],
        imageConfig: { aspectRatio },
      },
    }),
    150000,
  );
  const parts = res.candidates?.[0]?.content?.parts ?? [];
  const imagePart = parts.find((p) => p.inlineData?.data);
  if (!imagePart) {
    throw new Error("لم يُولّد الذكاء الاصطناعي صورة — حاول بصياغة أخرى");
  }
  return {
    base64: imagePart.inlineData.data,
    mime: imagePart.inlineData.mimeType || "image/png",
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Free fallback: Pollinations classic API (no key). One new image per
 * 45s per IP; a faster request gets 402 + Retry-After, so wait it out
 * once (capped) and retry. Arabic prompts are translated to English
 * first via the text model when a key exists (image models follow
 * English far better); translation failure keeps the original. */
async function generateImagePollinations(prompt, orientation) {
  let text = prompt.slice(0, 500);
  if (/[\u0600-\u06FF]/.test(text) && process.env.GEMINI_API_KEY) {
    try {
      const en = await completeText(
        `Translate this image-generation prompt to English. Reply with the English prompt only, no quotes, no explanation:\n${text}`,
        { timeoutMs: 30000 },
      );
      if (en.trim()) text = en.trim().slice(0, 500);
    } catch (e) {
      console.error("[image] prompt translation failed, using original:", e?.message ?? e);
    }
  }
  const [width, height] =
    orientation === "portrait" ? [576, 1024] : orientation === "landscape" ? [1024, 576] : [768, 768];
  const seed = Math.floor(Math.random() * 1_000_000);
  const url =
    `https://image.pollinations.ai/prompt/${encodeURIComponent(text)}` +
    `?width=${width}&height=${height}&seed=${seed}&nologo=true&safe=true`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
    const type = res.headers.get("content-type") ?? "";
    if (res.ok && type.startsWith("image/")) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.byteLength > 1000) return { base64: buf.toString("base64"), mime: type.split(";")[0] };
    }
    const retryAfter = Number(res.headers.get("retry-after"));
    console.error(`[image] Pollinations attempt ${attempt + 1}: HTTP ${res.status} ${type}`);
    if (attempt === 0 && (res.status === 402 || res.status === 429)) {
      await sleep(Math.min(Math.max(retryAfter || 45, 5), 55) * 1000);
      continue;
    }
    throw new Error("خدمة توليد الصور المجانية مشغولة الآن — جرّب بعد دقيقة");
  }
  throw new Error("خدمة توليد الصور المجانية مشغولة الآن — جرّب بعد دقيقة");
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("انتهت مهلة رد الذكاء الاصطناعي — حاول مرة أخرى")), ms),
    ),
  ]);
}
