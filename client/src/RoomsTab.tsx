import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fileToBase64 } from "./lib";
import { api, formatTime, type Room } from "./lib";
import { FileBubble } from "./FileBubble";

export function RoomsTab({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const [room, setRoom] = useState<Room | null>(null);
  const [newName, setNewName] = useState("");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<{
    name: string;
    mime: string;
    dataBase64: string;
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const rooms = useQuery({
    queryKey: ["rooms", token],
    queryFn: () => api.listRooms({ token }),
    refetchInterval: 15000,
  });

  const thread = useQuery({
    queryKey: ["room-msgs", token, room?.id],
    queryFn: () => api.getRoomMessages({ token, roomId: room?.id ?? 0, afterId: 0 }),
    enabled: room != null && room.joined,
    refetchInterval: 4000,
  });

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread.data]);

  const createRoom = useMutation({
    mutationFn: () => api.createRoom({ token, name: newName }),
    onSuccess: (res) => {
      setNewName("");
      void queryClient.invalidateQueries({ queryKey: ["rooms", token] });
      setRoom({ id: res.id, name: newName, member_count: 1, joined: true, created_at: new Date().toISOString() });
    },
    onError: (e) => setError(String(e instanceof Error ? e.message : e)),
  });

  const joinRoom = useMutation({
    mutationFn: (id: number) => api.joinRoom({ token, roomId: id }),
    onSuccess: (_res, id) => {
      void queryClient.invalidateQueries({ queryKey: ["rooms", token] });
      setRoom((r) => (r && r.id === id ? { ...r, joined: true } : r));
    },
    onError: (e) => setError(String(e instanceof Error ? e.message : e)),
  });

  const send = useMutation({
    mutationFn: () =>
      api.sendRoomMessage({
        token,
        roomId: room?.id ?? 0,
        body: draft.trim(),
        file: pendingFile ?? undefined,
      }),
    onSuccess: () => {
      setDraft("");
      setPendingFile(null);
      void queryClient.invalidateQueries({ queryKey: ["room-msgs", token] });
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

  if (room == null) {
    const list = rooms.data?.rooms ?? [];
    return (
      <div className="min-h-0 flex-1 overflow-y-auto">
        <h2 className="mb-1 text-lg font-bold">الغرف والمحادثات الجماعية</h2>
        <p className="mb-4 text-sm text-[var(--dim)]">
          أنشئ غرفة لأي موضوع وانضم لغرف الأعضاء، وتبادلوا الرسائل والملفات جماعياً.
        </p>
        <form
          className="mb-4 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (newName.trim().length >= 2) createRoom.mutate();
          }}
        >
          <label htmlFor="room-name" className="sr-only">اسم الغرفة الجديدة</label>
          <input
            id="room-name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            maxLength={60}
            placeholder="اسم غرفة جديدة…"
            className="min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-base outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            disabled={createRoom.isPending || newName.trim().length < 2}
            className="shrink-0 rounded-xl bg-[var(--accent)] px-4 py-2.5 font-bold text-[var(--accent-ink)] disabled:opacity-50"
          >
            إنشاء غرفة
          </button>
        </form>
        {error && (
          <p role="alert" className="mb-3 rounded-xl bg-red-950/60 px-3 py-2 text-sm text-[var(--danger)]">
            {error}
          </p>
        )}
        {list.length === 0 && !rooms.isPending && (
          <p className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-sm text-[var(--dim)]">
            لا توجد غرف بعد — أنشئ أول غرفة من الأعلى.
          </p>
        )}
        <ul className="space-y-2">
          {list.map((r) => (
            <li
              key={r.id}
              className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5"
            >
              <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-lg">
                💬
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{r.name}</p>
                <p className="text-sm text-[var(--dim)]">{r.member_count} عضو</p>
              </div>
              <button
                type="button"
                onClick={() => setRoom(r)}
                className="shrink-0 rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-bold text-[var(--accent-ink)]"
              >
                {r.joined ? "دخول" : "عرض"}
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
          onClick={() => setRoom(null)}
          className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm font-semibold"
        >
          → كل الغرف
        </button>
        <h2 className="min-w-0 flex-1 truncate font-bold">{room.name}</h2>
        {!room.joined && (
          <button
            type="button"
            onClick={() => joinRoom.mutate(room.id)}
            disabled={joinRoom.isPending}
            className="rounded-xl bg-[var(--accent)] px-3.5 py-2 text-sm font-bold text-[var(--accent-ink)] disabled:opacity-50"
          >
            انضم للغرفة
          </button>
        )}
      </div>

      {!room.joined ? (
        <p className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-sm leading-6 text-[var(--dim)]">
          أنت لست عضواً في هذه الغرفة بعد. انضم إليها لعرض الرسائل والمشاركة.
        </p>
      ) : (
        <>
          <div
            ref={scrollRef}
            className="min-h-0 flex-1 space-y-3 overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
          >
            {msgs.length === 0 && (
              <p className="py-8 text-center text-sm text-[var(--dim)]">
                لا رسائل في الغرفة بعد — كن أول من يكتب.
              </p>
            )}
            {msgs.map((m) => (
              <div key={m.id} className={`flex ${m.from_me ? "justify-start" : "justify-end"}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 ${
                    m.from_me ? "bg-[var(--surface-2)]" : "bg-[var(--accent)] text-[var(--accent-ink)]"
                  }`}
                >
                  {!m.from_me && (
                    <p className="mb-0.5 text-xs font-bold opacity-80">{m.sender_name}</p>
                  )}
                  {m.body && <p className="text-[15px] leading-7 whitespace-pre-wrap">{m.body}</p>}
                  <FileBubble file={m} dark={!m.from_me} />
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
              aria-label="إرفاق ملف في الغرفة"
            />
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              aria-label="إرفاق ملف في الغرفة"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-lg"
            >
              📎
            </button>
            <label htmlFor="room-input" className="sr-only">رسالتك في الغرفة</label>
            <textarea
              id="room-input"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={2}
              maxLength={2000}
              placeholder="اكتب للغرفة…"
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
        </>
      )}
    </div>
  );
}
