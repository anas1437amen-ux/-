import { useEffect, useRef, useState } from "react";
import { api, type ApiResponse } from "./api";

export type Me = NonNullable<ApiResponse<typeof api, "me">["user"]>;
export type Creation = ApiResponse<typeof api, "listCreations">["creations"][number];
export type Member = ApiResponse<typeof api, "listMembers">["members"][number];
export type Site = ApiResponse<typeof api, "listMySites">["sites"][number];
export type SiteKind = Site["kind"];

export const SITE_KINDS: { id: SiteKind; label: string; icon: string }[] = [
  { id: "store", label: "متجر", icon: "🛍️" },
  { id: "blog", label: "مدونة", icon: "📝" },
  { id: "business", label: "أعمال", icon: "💼" },
  { id: "personal", label: "شخصي", icon: "👤" },
  { id: "other", label: "أخرى", icon: "🌐" },
];

export function siteKindLabel(kind: SiteKind): string {
  return SITE_KINDS.find((k) => k.id === kind)?.label ?? "أخرى";
}

export function siteKindIcon(kind: SiteKind): string {
  return SITE_KINDS.find((k) => k.id === kind)?.icon ?? "🌐";
}
export type Room = ApiResponse<typeof api, "listRooms">["rooms"][number];
export type NotificationItem =
  ApiResponse<typeof api, "listNotifications">["notifications"][number];

export const TOKEN_KEY = "alam-token";

// ---------- Session token storage ----------
// On some phones — notably Android WebViews embedded in other apps, which
// is how this platform is opened from the sidebar — merely touching
// localStorage throws (storage/cookies disabled for the WebView, quota, or
// a storage policy). A throw in the first render (reading the saved token)
// or in a login callback (saving it) takes the whole app down before
// anything paints, which is exactly the reported "black screen, no loading
// screen, no login screen". All token storage therefore goes through these
// guarded helpers, with an in-memory fallback so the session still works
// for the current visit when persistent storage is unavailable.
let memoryToken: string | null = null;

export function readStoredToken(): string | null {
  try {
    return window.localStorage.getItem(TOKEN_KEY) ?? memoryToken;
  } catch {
    return memoryToken;
  }
}

export function writeStoredToken(token: string): void {
  memoryToken = token;
  try {
    window.localStorage.setItem(TOKEN_KEY, token);
  } catch {
    /* Storage unavailable on this device: the in-memory copy above keeps
       the session alive until the page is closed. */
  }
}

export function clearStoredToken(): void {
  memoryToken = null;
  try {
    window.localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* Nothing persistent to clear when storage is unavailable. */
  }
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("ar", {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString("ar", {
    day: "numeric",
    month: "short",
  });
}

export function formatSize(bytes: number | null): string {
  if (bytes == null) return "";
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

// ---------- Ready prompt library ----------

export interface LibraryPrompt {
  id: number;
  category: string;
  title: string;
  text: string;
  useFor: "image" | "video" | "chat";
}

export const PROMPT_LIBRARY: LibraryPrompt[] = [
  {
    id: 1,
    category: "صور",
    title: "بورتريه سينمائي",
    text: "Cinematic portrait of a person in warm golden-hour light, shallow depth of field, 85mm lens look, rich skin tones, soft shadows, ultra detailed, photorealistic",
    useFor: "image",
  },
  {
    id: 2,
    category: "صور",
    title: "مدينة مستقبلية",
    text: "Futuristic smart city at dusk, glass towers with warm lights, flying vehicles, wet streets reflecting neon, cinematic wide shot, ultra detailed digital art",
    useFor: "image",
  },
  {
    id: 3,
    category: "صور",
    title: "منتج تجاري فاخر",
    text: "Luxury product photography of a perfume bottle on dark marble, dramatic side lighting, water droplets, black background, advertising quality, ultra sharp",
    useFor: "image",
  },
  {
    id: 4,
    category: "صور",
    title: "طبيعة سعودية",
    text: "Saudi Arabian desert at sunrise, golden sand dunes, a lone camel silhouette, dramatic sky with soft clouds, National Geographic style photography",
    useFor: "image",
  },
  {
    id: 5,
    category: "صور",
    title: "شخصية كرتونية ثلاثية الأبعاد",
    text: "Adorable 3D Pixar-style character, big expressive eyes, soft studio lighting, colorful background, high quality render, cheerful expression",
    useFor: "image",
  },
  {
    id: 6,
    category: "فيديو",
    title: "خطاف قصة قصيرة",
    text: "A shocking opening scene for a 60-second vertical story video: an old man opens a mysterious locked box he kept for 40 years, dramatic close-up, cinematic lighting, emotional tension, 9:16",
    useFor: "video",
  },
  {
    id: 7,
    category: "فيديو",
    title: "إعلان منتج سريع",
    text: "Fast-paced 15-second product commercial: the product rotates on a pedestal with dynamic light sweeps, bold text overlays with the three key benefits, energetic music beats, vertical 9:16",
    useFor: "video",
  },
  {
    id: 8,
    category: "فيديو",
    title: "قصة تحفيزية",
    text: "An inspiring 45-second story: a young person fails repeatedly at dawn training, then succeeds at sunrise, emotional arc, warm colors, motivational on-screen quotes in Arabic, vertical format",
    useFor: "video",
  },
  {
    id: 9,
    category: "تسويق",
    title: "منشور إنستغرام لمنتج",
    text: "اكتب منشور إنستغرام تسويقياً جذاباً لمنتج جديد: ابدأ بخطاف قوي في أول سطر، اذكر 3 فوائد عملية، أضف دعوة واضحة للشراء، واختم بـ 8 هاشتاغات عربية وإنجليزية مناسبة",
    useFor: "chat",
  },
  {
    id: 10,
    category: "تسويق",
    title: "خطة محتوى أسبوعية",
    text: "ضع خطة محتوى لسبعة أيام لحساب على وسائل التواصل في مجال تخصصي أختاره: لكل يوم فكرة منشور أو فيديو، والهدف منه، وأفضل وقت للنشر",
    useFor: "chat",
  },
  {
    id: 11,
    category: "كتابة",
    title: "قصة قصيرة مشوقة",
    text: "اكتب قصة قصيرة من 300 كلمة تبدأ بمشهد صادم، بشخصية واحدة رئيسية، وحوار قليل، ونهاية غير متوقعة تترك أثراً عند القارئ",
    useFor: "chat",
  },
  {
    id: 12,
    category: "كتابة",
    title: "إعادة صياغة احترافية",
    text: "أعد صياغة النص الذي سأرسله بأسلوب احترافي واضح، مع تصحيح الأخطاء اللغوية، والحفاظ على المعنى الأصلي، وقدم نسختين: رسمية ومبسطة",
    useFor: "chat",
  },
  {
    id: 13,
    category: "أعمال",
    title: "خطة مشروع صغير",
    text: "ضع خطة عملية لإطلاق مشروع صغير برأس مال محدود: دراسة السوق باختصار، التكاليف المتوقعة، خطوات أول 90 يوماً، وأهم المخاطر وكيف أتجنبها",
    useFor: "chat",
  },
  {
    id: 14,
    category: "أعمال",
    title: "رسالة بريد رسمية",
    text: "اكتب رسالة بريد إلكتروني رسمية بالعربية لغرض سأحدده: سطر موضوع واضح، تحية مناسبة، متن مختصر ومقنع، وخاتمة مهنية مع دعوة للرد",
    useFor: "chat",
  },
  {
    id: 15,
    category: "تعليم",
    title: "شرح مبسط لأي موضوع",
    text: "اشرح لي أي موضوع أختاره كأنني مبتدئ تماماً: ابدأ بمثال من الحياة اليومية، ثم الفكرة الأساسية، ثم مثالاً عملياً، واختم بثلاثة أسئلة لاختبار فهمي",
    useFor: "chat",
  },
  {
    id: 16,
    category: "تعليم",
    title: "خطة تعلم لغة",
    text: "ضع لي خطة 30 يوماً لتعلم لغة جديدة بمعدل 30 دقيقة يومياً: مهارة كل يوم، وموارد مجانية مقترحة، وطريقة لقياس تقدمي أسبوعياً",
    useFor: "chat",
  },
];

// ---------- Speech recognition (device browser) ----------

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechResultEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}
interface SpeechResultEventLike {
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
}

export function useSpeechRecognition(onText: (text: string) => void) {
  const [listening, setListening] = useState(false);
  const [supported] = useState(() => {
    const w = window as unknown as Record<string, unknown>;
    return Boolean(w.SpeechRecognition ?? w.webkitSpeechRecognition);
  });
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const callbackRef = useRef(onText);
  callbackRef.current = onText;

  useEffect(() => {
    return () => {
      recRef.current?.stop();
    };
  }, []);

  function toggle() {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as Record<string, unknown>;
    const Ctor = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as
      | (new () => SpeechRecognitionLike)
      | undefined;
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "ar-SA";
    rec.interimResults = false;
    rec.continuous = false;
    rec.onresult = (e) => {
      const last = e.results[e.results.length - 1];
      const alt = last?.[0];
      if (alt?.transcript) callbackRef.current(alt.transcript);
    };
    rec.onend = () => setListening(false);
    rec.onerror = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  }

  return { listening, supported, toggle };
}

export { api };

// ---------- File helper (was provided by the platform SDK) ----------

export async function fileToBase64(
  file: File,
): Promise<{ dataBase64: string; mimeType: string }> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return { dataBase64: btoa(binary), mimeType: file.type || "application/octet-stream" };
}
