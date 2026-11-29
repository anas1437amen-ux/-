import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fileToBase64 } from "./lib";
import { api, formatTime, type Member } from "./lib";
import { FileBubble } from "./FileBubble";

export function MembersTab({
  token,
  onCall,
  callBusy,
}: {
  token: string;
  onCall: (peer: Member) => void;
  callBusy: boolean;
}) {
  const queryClient = useQueryClient();
  const [peer, setPeer] = useState<Member | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<{
    name: string;
    mime: string;
    dataBase64: string;
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const members = useQuery({
    queryKey: ["members", token],
    queryFn: () => api.listMembers({ token }),
    refetchInterval: 15000,
  });

  const thread = useQuery({
    queryKey: ["dm", token, peer?.id],
    queryFn: () => api.getDmThread({ token, peerId: peer?.id ?? 0, afterId: 0 }),
    enabled: peer != null,
    refetchInterval: 4000,
  });

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread.data]);

  const send = useMutation({
    mutationFn: () =>
      api.sendDm({
        token,
        peerId: peer?.id ?? 0,
        body: draft.trim(),
        file: pendingFile ?? undefined,
      }),
    onSuccess: () => {
      setDraft("");
      setPendingFile(null);
      void queryClient.invalidateQueries({ queryKey: ["dm", token] });
      void queryClient.invalidateQueries({ queryKey: ["members", token] });
    },
    onError: (e) => setError(String(e instanceof Error ? e.message : e)),
  });

  async function onFilePicked(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 4_500_000) {
      setError("حجم الملف أكبر من الحد المسموح (4.5MB)");
      return;
    }
    try {
      const { dataBase64, mimeType } = await fileToBase64(file);
      setPendingFile({ name: file.name, mime: mimeType || file.type, dataBase64 });
      setError(null);
    } catch {
      setError("تعذّرت قراءة الملف");
    }
  }

  const memberList = members.data?.members ?? [];

  if (peer == null) {
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <h2 className="mb-1 text-lg font-bold">الأعضاء</h2>
        <p className="mb-4 text-sm text-[var(--dim)]">
          راسل أي عضو، أرسل له ملفات ومستندات، أو اتصل به صوتياً مباشرة من هنا.
        </p>
        {members.isPending && <p className="text-sm text-[var(--dim)]">جارٍ التحميل…</p>}
        {memberList.length === 0 && !members.isPending && (
          <p className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-sm leading-6 text-[var(--dim)]">
            لا يوجد أعضاء آخرون بعد. المنصة جديدة — شاركها مع من تحب،
            وكل من يسجّل ويُفعّل حسابه سيظهر هنا فوراً.
          </p>
        )}
        <ul className="space-y-2">
          {memberList.map((m) => (
            <li
              key={m.id}
              className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5"
            >
              <span
                aria-hidden
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-lg font-bold text-[var(--accent)]"
              >
                {m.name.slice(0, 1)}
              </span>
              <button
                type="button"
                onClick={() => setPeer(m)}
                className="min-w-0 flex-1 text-start"
                aria-label={`مراسلة ${m.name}`}
              >
                <span className="block truncate font-bold">{m.name}</span>
                <span className="block truncate text-sm text-[var(--dim)]">
                  {m.last_message
                    ? `${m.last_message.from_me ? "أنت: " : ""}${m.last_message.has_file && !m.last_message.body ? "📎 ملف" : m.last_message.body}`
                    : "لا رسائل بعد — ابدأ المحادثة"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onCall(m)}
                disabled={callBusy}
                aria-label={`اتصال صوتي بـ ${m.name}`}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-lg text-[var(--accent-ink)] disabled:opacity-50"
              >
                📞
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const msgs = thread.data?.messages ?? [];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-3 flex items-center gap-2">
        <button
          type="button"
          onClick={() => setPeer(null)}
          className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm font-semibold"
        >
          → كل الأعضاء
        </button>
        <h2 className="min-w-0 flex-1 truncate font-bold">{peer.name}</h2>
        <button
          type="button"
          onClick={() => onCall(peer)}
          disabled={callBusy}
          className="rounded-xl bg-[var(--accent)] px-3.5 py-2 text-sm font-bold text-[var(--accent-ink)] disabled:opacity-50"
        >
          📞 اتصال صوتي
        </button>
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
      >
        {msgs.length === 0 && (
          <p className="py-8 text-center text-sm text-[var(--dim)]">
            لا رسائل بينكما بعد — اكتب أول رسالة أو أرسل ملفاً.
          </p>
        )}
        {msgs.map((m) => (
          <div key={m.id} className={`flex ${m.from_me ? "justify-start" : "justify-end"}`}>
            <div
              className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 ${
                m.from_me
                  ? "bg-[var(--surface-2)]"
                  : "bg-[var(--accent)] text-[var(--accent-ink)]"
              }`}
            >
              {m.body && <p className="text-[15px] leading-7 whitespace-pre-wrap">{m.body}</p>}
              <FileBubble
                file={m}
                dark={!m.from_me}
              />
              <p className={`mt-1 text-[11px] ${m.from_me ? "text-[var(--dim)]" : "opacity-70"}`}>
                {formatTime(m.created_at)}
              </p>
            </div>
          </div>
        ))}
      </div>

      {error && (
        <p role="alert" className="mt-2 rounded-xl bg-red-950/60 px-3 py-2 text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
      {pendingFile && (
        <p className="mt-2 flex items-center justify-between rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm">
          <span className="truncate">📎 {pendingFile.name} — جاهز للإرسال</span>
          <button
            type="button"
            onClick={() => setPendingFile(null)}
            aria-label="إلغاء إرفاق الملف"
            className="px-2 text-[var(--danger)]"
          >
            ✕
          </button>
        </p>
      )}

      <form
        className="mt-3 flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (draft.trim() || pendingFile) send.mutate();
        }}
      >
        <input
          ref={fileRef}
          type="file"
          onChange={(e) => void onFilePicked(e)}
          className="hidden"
          aria-label="إرفاق ملف أو مستند"
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          aria-label="إرفاق ملف أو مستند"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-lg"
        >
          📎
        </button>
        <label htmlFor="dm-input" className="sr-only">رسالتك إلى {peer.name}</label>
        <textarea
          id="dm-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          rows={2}
          maxLength={2000}
          placeholder={`رسالة إلى ${peer.name}…`}
          className="min-w-0 flex-1 resize-none rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-base outline-none focus:border-[var(--accent)]"
        />
        <button
          type="submit"
          disabled={send.isPending || (!draft.trim() && !pendingFile)}
          className="h-11 shrink-0 rounded-2xl bg-[var(--accent)] px-5 font-bold text-[var(--accent-ink)] disabled:opacity-50"
        >
          إرسال
        </button>
      </form>
    </div>
  );
}
