import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, formatTime, useSpeechRecognition } from "./lib";
import { SitePreviewDialog } from "./SitePreview";

export function ChatTab({
  token,
  seedText,
  onSeedConsumed,
}: {
  token: string;
  seedText: string | null;
  onSeedConsumed: () => void;
}) {
  const queryClient = useQueryClient();
  const [threadId, setThreadId] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [showSitePreview, setShowSitePreview] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const threads = useQuery({
    queryKey: ["threads", token],
    queryFn: () => api.listThreads({ token }),
  });

  const messages = useQuery({
    queryKey: ["thread", token, threadId],
    queryFn: () => api.getThread({ token, threadId: threadId ?? 0 }),
    enabled: threadId != null,
  });

  useEffect(() => {
    if (seedText) {
      setDraft(seedText);
      onSeedConsumed();
    }
  }, [seedText, onSeedConsumed]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.data, threadId]);

  const createThread = useMutation({
    mutationFn: () => api.createThread({ token }),
    onSuccess: (res) => {
      setThreadId(res.id);
      void queryClient.invalidateQueries({ queryKey: ["threads", token] });
    },
    onError: (e) => setError(String(e instanceof Error ? e.message : e)),
  });

  const send = useMutation({
    mutationFn: async (content: string) => {
      let tid = threadId;
      if (tid == null) {
        const created = await api.createThread({ token });
        tid = created.id;
        setThreadId(tid);
      }
      return api.sendAiMessage({ token, threadId: tid, content });
    },
    onSuccess: () => {
      setDraft("");
      void queryClient.invalidateQueries({ queryKey: ["thread", token] });
      void queryClient.invalidateQueries({ queryKey: ["threads", token] });
      // A site may have been created or updated by this message.
      void queryClient.invalidateQueries({ queryKey: ["my-sites", token] });
      void queryClient.invalidateQueries({ queryKey: ["published-sites", token] });
    },
    onError: (e) => setError(String(e instanceof Error ? e.message : e)),
  });

  const removeThread = useMutation({
    mutationFn: (id: number) => api.deleteThread({ token, threadId: id }),
    onSuccess: (_res, id) => {
      if (id === threadId) setThreadId(null);
      void queryClient.invalidateQueries({ queryKey: ["threads", token] });
    },
  });

  const speech = useSpeechRecognition((text) =>
    setDraft((d) => (d ? `${d} ${text}` : text)),
  );

  const list = messages.data?.messages ?? [];
  const linkedSite = messages.data?.site ?? null;

  // Full data (including the generated page) for the preview dialog.
  const sitePreview = useQuery({
    queryKey: ["site", token, linkedSite?.id ?? null],
    queryFn: () => api.getSite({ token, siteId: linkedSite?.id ?? 0 }),
    enabled: showSitePreview && linkedSite != null,
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-3 flex items-center gap-2">
        <select
          aria-label="اختيار المحادثة"
          value={threadId ?? ""}
          onChange={(e) => setThreadId(e.target.value ? Number(e.target.value) : null)}
          className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm"
        >
          <option value="">محادثة جديدة…</option>
          {(threads.data?.threads ?? []).map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => createThread.mutate()}
          disabled={createThread.isPending}
          className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm font-semibold disabled:opacity-50"
        >
          + جديدة
        </button>
        {threadId != null && (
          <button
            type="button"
            aria-label="حذف المحادثة الحالية"
            onClick={() => removeThread.mutate(threadId)}
            className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm text-[var(--danger)]"
          >
            حذف
          </button>
        )}
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
        aria-live="polite"
      >
        {threadId == null && list.length === 0 && (
          <div className="py-10 text-center">
            <p className="text-4xl" aria-hidden>🤖</p>
            <h2 className="mt-3 text-lg font-bold">اسأل الذكاء الاصطناعي أي شيء</h2>
            <p className="mx-auto mt-1 max-w-sm text-sm leading-6 text-[var(--dim)]">
              اكتب سؤالك بالعربية أو أي لغة، أو اضغط الميكروفون وتحدث بصوتك.
              جرّب: «اشرح لي الذكاء الاصطناعي ببساطة» أو «اكتب لي خطة لتعلم البرمجة».
            </p>
            <p className="mx-auto mt-3 max-w-sm rounded-2xl bg-[var(--surface-2)] px-4 py-3 text-sm leading-6">
              🌐 <strong>جديد:</strong> اطلب موقعك من هنا مباشرة — اكتب «اعمل
              لي موقع متجر لبيع العطور» وسيبنيه الذكاء الاصطناعي كاملاً
              ويحفظه في «مواقعي» جاهزاً للفتح والنشر، مجاناً.
            </p>
            <p className="mx-auto mt-3 max-w-sm rounded-2xl bg-[var(--surface-2)] px-4 py-3 text-sm leading-6">
              🎨 <strong>وجديد أيضاً:</strong> اطلب صورة من هنا — اكتب «ارسم
              لي قطة ترتدي قبعة» وستظهر الصورة داخل الرد مباشرة.
            </p>
          </div>
        )}
        {linkedSite && (
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--accent)] bg-[var(--surface-2)] px-3.5 py-2.5">
            <p className="min-w-0 flex-1 text-sm leading-6">
              🌐 موقع هذه المحادثة: <strong>{linkedSite.name}</strong>
              <span className="block text-xs text-[var(--dim)]">
                اطلب أي تعديل هنا — «غيّر اللون إلى الأزرق»، «أضف قسماً
                للعروض» — وسيُحدَّث موقعك فوراً.
              </span>
            </p>
            <button
              type="button"
              onClick={() => setShowSitePreview(true)}
              className="shrink-0 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-bold text-[var(--accent-ink)]"
            >
              فتح الموقع
            </button>
          </div>
        )}
        {list.map((m) => (
          <div
            key={m.id}
            className={`flex ${m.role === "user" ? "justify-start" : "justify-end"}`}
          >
            <div
              className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[15px] leading-7 whitespace-pre-wrap ${
                m.role === "user"
                  ? "bg-[var(--surface-2)]"
                  : "bg-[var(--accent)] text-[var(--accent-ink)]"
              }`}
            >
              {m.image_url && (
                <span className="mb-2 block">
                  <img
                    src={m.image_url}
                    alt="صورة ولّدها الذكاء الاصطناعي"
                    loading="lazy"
                    className="max-h-[420px] w-full rounded-xl object-contain"
                  />
                  <a
                    href={m.image_url}
                    download="alam-raqamia-image.png"
                    className="mt-1.5 inline-block text-xs font-semibold underline opacity-90"
                  >
                    ⬇ تحميل الصورة
                  </a>
                </span>
              )}
              <p>{m.content}</p>
              <p className={`mt-1 text-[11px] ${m.role === "user" ? "text-[var(--dim)]" : "opacity-70"}`}>
                {m.role === "user" ? "أنت" : "المساعد"} • {formatTime(m.created_at)}
              </p>
            </div>
          </div>
        ))}
        {send.isPending && (
          <p className="text-sm text-[var(--dim)]">
            المساعد يعمل الآن… (توليد صورة أو بناء موقع قد يستغرق حتى دقيقة)
          </p>
        )}
      </div>

      {error && (
        <p role="alert" className="mt-2 rounded-xl bg-red-950/60 px-3 py-2 text-sm text-[var(--danger)]">
          {error}
        </p>
      )}

      <form
        className="mt-3 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const text = draft.trim();
          if (text) send.mutate(text);
        }}
      >
        <label htmlFor="chat-input" className="sr-only">رسالتك للذكاء الاصطناعي</label>
        <textarea
          id="chat-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={2}
          maxLength={4000}
          placeholder="اكتب سؤالك هنا… أو «ارسم لي…» أو «اعمل لي موقع…»"
          className="min-w-0 flex-1 resize-none rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-base outline-none focus:border-[var(--accent)]"
        />
        {speech.supported && (
          <button
            type="button"
            onClick={speech.toggle}
            aria-label={speech.listening ? "إيقاف الإملاء الصوتي" : "إملاء صوتي — تحدث ليتحول كلامك إلى نص"}
            aria-pressed={speech.listening}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-lg ${speech.listening ? "bg-[var(--amber)] text-black" : "bg-[var(--surface-2)]"}`}
          >
            🎙️
          </button>
        )}
        <button
          type="submit"
          disabled={send.isPending || !draft.trim()}
          className="h-11 shrink-0 rounded-2xl bg-[var(--accent)] px-5 font-bold text-[var(--accent-ink)] disabled:opacity-50"
        >
          إرسال
        </button>
      </form>
      {speech.listening && (
        <p className="mt-1 text-xs text-[var(--amber)]">أستمع إليك الآن… تحدث بالعربية</p>
      )}

      {showSitePreview && linkedSite && sitePreview.data && (
        <SitePreviewDialog
          name={sitePreview.data.site.name}
          kind={sitePreview.data.site.kind}
          description={sitePreview.data.site.description}
          content={sitePreview.data.site.content}
          createdAt={sitePreview.data.site.created_at}
          slug={sitePreview.data.site.published ? sitePreview.data.site.slug : null}
          onClose={() => setShowSitePreview(false)}
        />
      )}
      {showSitePreview && linkedSite && sitePreview.isError && (
        <div
          role="alertdialog"
          aria-label="تعذّر فتح الموقع"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
            <p className="leading-7">تعذّر فتح الموقع الآن — حاول مرة أخرى.</p>
            <button
              type="button"
              onClick={() => setShowSitePreview(false)}
              className="mt-4 rounded-xl bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--accent-ink)]"
            >
              حسناً
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
