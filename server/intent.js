// In-chat image-request intent detection (owner request 2026-12-14:
// «اذا اي واحد يطلب يعمل له صورة، الذكاء الاصطناعي يعمل له»).
// Pure and dependency-free so it can be unit-tested without a server.
//
// Two layers work together in sendAiMessage:
//  1. This rule-based detector catches clear imperative requests
//     («ارسم لي قطة», «اعمل صورة لمدينة مستقبلية», "draw me a cat") and
//     generates immediately, without spending a chat-model call.
//  2. Softer phrasings fall through to the chat model, whose structured
//     output also has a generate_image action.
// The detector is deliberately conservative: questions about images,
// how-to questions, and site-edit requests are NOT hijacked.

function normalize(text) {
  return String(text)
    .replace(/[ً-ٰٟ]/g, "") // Arabic diacritics (tashkeel)
    .replace(/ـ/g, "") // tatweel
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

// Requests to discuss/analyse/explain an image, or learn how — not to
// create one. Checked before any positive pattern.
const DISCUSSION = [
  /اشرح|شرح|حلّل|حلل|تحليل|رأيك|رايك|ما معنى|معنى كلمة/,
  /^(كيف|ازاي|إزاي|ازاى)(?![\u0600-\u06FF])/, // how-to: «كيف أعمل صورة؟»
  /\bhow (do|can|to)\b/,
  /الصورة (التي|اللي) (أرسلتها|ارسلتها|رفعتها|عندي)/,
  /في الصورة (يوجد|فيه|فيها)/,
];

const AR_IMAGE_NOUN =
  "(?:صورة|صوره|الصور|صور|رسمة|رسمه|لوحة|لوحه|تصميم|شعار|أيقونة|ايقونة|بوستر|ملصق|ستيكر|خلفية|خلفيه|غلاف|بنر|بانر)";
const AR_CREATE_VERB =
  "(?:ارسم|رسم|صمّم|صمم|اعمل|اعملي|عمل|سوّي|سوي|سوّ|سو|أنشئ|انشئ|انشأ|ولّد|ولد|توليد|اصنع|اخلق|جهّز|جهز|حضّر|حضر|أنتج|انتج|كوّن|كون)";
// Verb ... image-noun within a short window («اعمل لي صورة», «صمم شعاراً»).
const AR_VERB_NOUN = new RegExp(`${AR_CREATE_VERB}(?:ي|لي|لنا|لها|له)?(?![\u0600-\u06FF])[^.؟!]{0,40}?${AR_IMAGE_NOUN}(?![\u0600-\u06FF])`);
// Want-phrases («ابغى صورة…», «عايز تصميم…», «أريد شعار…»).
const AR_WANT_NOUN = new RegExp(
  `(?:ابغى|أبغى|ابغي|عايز|عاوز|بدي|أريد|اريد|نفسي في|ودّي|ودي|محتاج|يحتاج)(?![\u0600-\u06FF])[^.؟!]{0,30}?${AR_IMAGE_NOUN}(?![\u0600-\u06FF])`,
);
// Bare drawing imperatives without the word صورة («ارسم قطة على السطح»).
const AR_BARE_DRAW = /^(?:من فضلك |لو سمحت |ممكن )?(?:ارسم|صمّم|صمم)(?:ي|لي|لنا)?\s+\S+/;
// Polite capability asks («ممكن ترسم لي…», «تقدر تعمل صورة…؟»).
const AR_POLITE = new RegExp(
  `(?:ممكن|تقدر|تستطيع|هل يمكنك|يمكنك)\\s+(?:أن\\s+)?(?:ترسم|تصمم|تعمل|تسوي|تنشئ|تولد|تصنع)(?![\u0600-\u06FF])[^.؟!]{0,40}?(?:${AR_IMAGE_NOUN}(?![\u0600-\u06FF])|لي(?![\u0600-\u06FF])|لنا(?![\u0600-\u06FF]))`,
);

const EN_IMAGE_NOUN =
  "(?:image|picture|photo|drawing|illustration|logo|poster|wallpaper|icon|artwork|banner|cover)";
const EN_VERB_NOUN = new RegExp(
  `\\b(?:draw|create|generate|make|design|paint|render|produce)\\b[^.?!]{0,40}?\\b${EN_IMAGE_NOUN}\\b`,
);
const EN_BARE_DRAW = /^(?:please )?(?:draw|paint)(?: me| us)?\s+\S+/;

function detectOrientation(text) {
  if (/عمودي|طولية|طولي|ستوري|ريلز|خلفية جوال|خلفية للجوال|9:16|portrait|vertical|story|reels/.test(text)) {
    return "portrait";
  }
  if (/أفقي|افقي|عريضة|عريض|يوتيوب|16:9|landscape|horizontal|widescreen/.test(text)) {
    return "landscape";
  }
  return "square";
}

/**
 * Returns { prompt, orientation } when the message is a clear request to
 * create an image, otherwise null (ordinary conversation / other action).
 * `hasLinkedSite` guards site-edit requests («أضف صورة للموقع») so the
 * site builder keeps handling them.
 */
export function detectImageRequest(content, { hasLinkedSite = false } = {}) {
  const text = normalize(content);
  if (!text) return null;
  if (DISCUSSION.some((re) => re.test(text))) return null;
  // Asking FOR a prompt is not asking for the image itself — the chat
  // model returns a ready prompt in its reply instead.
  if (/برومبت|prompt/.test(text)) return null;
  // A video request is not an image request (the chat model answers it
  // honestly and points to the studio). «صورة» + «فيديو» together still
  // counts as an image ask only if an image pattern below matches first.
  const mentionsVideo = /فيديو|مقطع|video|clip/.test(text);
  const mentionsImageNoun = new RegExp(AR_IMAGE_NOUN).test(text) || new RegExp(`\\b${EN_IMAGE_NOUN}\\b`).test(text);
  if (mentionsVideo && !mentionsImageNoun) return null;
  if (hasLinkedSite && /موقع|الموقع|الصفحة/.test(text)) return null;

  const matched =
    AR_VERB_NOUN.test(text) ||
    AR_WANT_NOUN.test(text) ||
    AR_BARE_DRAW.test(text) ||
    AR_POLITE.test(text) ||
    EN_VERB_NOUN.test(text) ||
    EN_BARE_DRAW.test(text);
  if (!matched) return null;
  return { prompt: String(content).trim(), orientation: detectOrientation(text) };
}
