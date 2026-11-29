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

/** Image generation. Returns { base64, mime }. */
export async function generateImage(prompt, orientation = "square") {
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

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) =>
      setTimeout(() => reject(new Error("انتهت مهلة رد الذكاء الاصطناعي — حاول مرة أخرى")), ms),
    ),
  ]);
}
