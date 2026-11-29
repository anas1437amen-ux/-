import { useRef, useState, type ChangeEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { api, useSpeechRecognition } from "./lib";

// The worker is served as a bundled asset URL (Vite ?url import).
GlobalWorkerOptions.workerSrc = workerUrl;

const LANGUAGES = [
  "العربية",
  "الإنجليزية",
  "الفرنسية",
  "الإسبانية",
  "الألمانية",
  "التركية",
  "الأردية",
  "الهندية",
  "الصينية",
  "اليابانية",
] as const;

async function extractPdfText(file: File): Promise<{ text: string; pages: number }> {
  const buf = await file.arrayBuffer();
  const pdf = await getDocument({ data: new Uint8Array(buf) }).promise;
  const parts: string[] = [];
  const maxPages = Math.min(pdf.numPages, 30);
  for (let i = 1; i <= maxPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const line = content.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ");
    parts.push(line);
  }
  return { text: parts.join("\n"), pages: pdf.numPages };
}

export function ToolsTab({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  // PDF summary
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const [pdfName, setPdfName] = useState<string | null>(null);
  const [extracting, setExtracting] = useState(false);
  const [summary, setSummary] = useState<{ summary: string; key_points: string[] } | null>(null);

  const summarize = useMutation({
    mutationFn: (args: { title: string; text: string }) =>
      api.summarizeText({ token, title: args.title, text: args.text }),
    onSuccess: (res) => {
      setSummary({ summary: res.summary, key_points: res.key_points });
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ["creations", token] });
    },
    onError: (e) => setError(String(e instanceof Error ? e.message : e)),
  });

  async function onPdfPicked(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    setNote(null);
    setSummary(null);
    setPdfName(file.name);
    setExtracting(true);
    try {
      const { text, pages } = await extractPdfText(file);
      const clean = text.trim();
      if (clean.length < 50) {
        setError("لم أجد نصاً قابلاً للقراءة في هذا الملف — قد يكون PDF مصوّراً (صوراً ممسوحة) بلا نص.");
        return;
      }
      const truncated = clean.length > 20000;
      setNote(
        `استخرجت النص من ${pages} صفحة${truncated ? " — لخّصت أول 20 ألف حرف منه" : ""}. جارٍ التلخيص…`,
      );
      summarize.mutate({ title: file.name, text: clean.slice(0, 20000) });
    } catch {
      setError("تعذّرت قراءة ملف PDF — تأكد أنه ملف سليم وغير محمي بكلمة مرور.");
    } finally {
      setExtracting(false);
    }
  }

  // Translation
  const [srcText, setSrcText] = useState("");
  const [target, setTarget] = useState<(typeof LANGUAGES)[number]>("الإنجليزية");
  const [translation, setTranslation] = useState<string | null>(null);

  const translate = useMutation({
    mutationFn: () => api.translateText({ token, text: srcText, target }),
    onSuccess: (res) => {
      setTranslation(res.translation);
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ["creations", token] });
    },
    onError: (e) => setError(String(e instanceof Error ? e.message : e)),
  });

  // Speech to text
  const [speechText, setSpeechText] = useState("");
  const speech = useSpeechRecognition((text) =>
    setSpeechText((t) => (t ? `${t} ${text}` : text)),
  );

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNote("نُسخ النص بنجاح ✓");
    } catch {
      setError("تعذّر النسخ من المتصفح");
    }
  }

  const cardCls = "rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4";
  const primaryBtn =
    "rounded-xl bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--accent-ink)] disabled:opacity-50";
  const inputCls =
    "w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base outline-none focus:border-[var(--accent)]";

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
      {error && (
        <p role="alert" className="rounded-xl bg-red-950/60 px-3 py-2 text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
      {note && (
        <p className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm text-[var(--accent)]">{note}</p>
      )}

      <section aria-label="تلخيص ملفات PDF" className={cardCls}>
        <h3 className="font-bold">📄 تلخيص ملفات PDF</h3>
        <p className="mt-1 text-sm leading-6 text-[var(--dim)]">
          ارفع ملف PDF وسيستخرج النص منه ويُلخّصه الذكاء الاصطناعي، ويُحفظ التلخيص في «إبداعاتي».
        </p>
        <input
          ref={pdfInputRef}
          type="file"
          accept="application/pdf,.pdf"
          onChange={(e) => void onPdfPicked(e)}
          className="hidden"
          aria-label="اختيار ملف PDF للتلخيص"
        />
        <button
          type="button"
          onClick={() => pdfInputRef.current?.click()}
          disabled={extracting || summarize.isPending}
          className={`${primaryBtn} mt-3`}
        >
          {extracting ? "جارٍ قراءة الملف…" : summarize.isPending ? "جارٍ التلخيص…" : "اختر ملف PDF"}
        </button>
        {pdfName && <p className="mt-2 text-sm text-[var(--dim)]">الملف: {pdfName}</p>}
        {summary && (
          <div className="mt-3 rounded-xl bg-[var(--surface-2)] p-3 text-sm leading-7">
            <p>{summary.summary}</p>
            <ul className="mt-2 list-inside list-disc text-[var(--dim)]">
              {summary.key_points.map((k, i) => (
                <li key={i}>{k}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section aria-label="الترجمة الفورية" className={cardCls}>
        <h3 className="font-bold">🌐 ترجمة فورية</h3>
        <label htmlFor="translate-src" className="sr-only">النص المراد ترجمته</label>
        <textarea
          id="translate-src"
          value={srcText}
          onChange={(e) => setSrcText(e.target.value)}
          rows={3}
          maxLength={5000}
          placeholder="اكتب أو الصق النص هنا بأي لغة…"
          className={`${inputCls} mt-2`}
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label htmlFor="translate-target" className="text-sm text-[var(--dim)]">الترجمة إلى</label>
          <select
            id="translate-target"
            value={target}
            onChange={(e) => setTarget(e.target.value as typeof target)}
            className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
          >
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>{l}</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => translate.mutate()}
            disabled={translate.isPending || !srcText.trim()}
            className={primaryBtn}
          >
            {translate.isPending ? "جارٍ الترجمة…" : "ترجم الآن"}
          </button>
        </div>
        {translation && (
          <div className="mt-3 rounded-xl bg-[var(--surface-2)] p-3">
            <p dir="auto" className="text-sm leading-7 whitespace-pre-wrap">{translation}</p>
            <button
              type="button"
              onClick={() => void copyText(translation)}
              className="mt-2 rounded-lg bg-[var(--surface)] px-3 py-1.5 text-sm font-semibold"
            >
              نسخ الترجمة
            </button>
          </div>
        )}
      </section>

      <section aria-label="تحويل الصوت إلى نص" className={cardCls}>
        <h3 className="font-bold">🎙️ تحويل الصوت إلى نص</h3>
        <p className="mt-1 text-sm leading-6 text-[var(--dim)]">
          اضغط الميكروفون وتحدث بالعربية، وسيتحول كلامك إلى نص مكتوب يمكنك نسخه أو تعديله.
          {speech.supported
            ? " يعمل عبر ميزة التعرف على الكلام في متصفح جهازك (الأفضل في كروم أو إيدج)."
            : " متصفحك الحالي لا يدعم التعرف على الكلام — جرّب متصفح كروم أو إيدج."}
        </p>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            onClick={speech.toggle}
            disabled={!speech.supported}
            aria-pressed={speech.listening}
            className={`rounded-full px-5 py-2.5 font-bold disabled:opacity-50 ${speech.listening ? "bg-[var(--amber)] text-black" : "bg-[var(--accent)] text-[var(--accent-ink)]"}`}
          >
            {speech.listening ? "⏹ إيقاف الاستماع" : "🎙️ ابدأ التحدث"}
          </button>
          {speech.listening && <span className="text-sm text-[var(--amber)]">أستمع إليك الآن…</span>}
        </div>
        <label htmlFor="speech-out" className="sr-only">النص المحوّل من الصوت</label>
        <textarea
          id="speech-out"
          value={speechText}
          onChange={(e) => setSpeechText(e.target.value)}
          rows={4}
          placeholder="سيظهر كلامك هنا كنص…"
          className={`${inputCls} mt-3`}
        />
        {speechText && (
          <button
            type="button"
            onClick={() => void copyText(speechText)}
            className="mt-2 rounded-lg bg-[var(--surface-2)] px-3 py-1.5 text-sm font-semibold"
          >
            نسخ النص
          </button>
        )}
      </section>
    </div>
  );
}
