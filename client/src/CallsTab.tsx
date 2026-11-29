import { useQuery } from "@tanstack/react-query";
import { api, type Member } from "./lib";

// Dedicated voice-calls screen: every other verified member with a direct
// "📞 اتصال صوتي" button. Reuses the same listMembers data and the same
// startCall flow as the members tab — this screen changes nothing about
// how calls work, it only gives them their own clearly-labelled home.
export function CallsTab({
  token,
  onCall,
  callBusy,
}: {
  token: string;
  onCall: (peer: Member) => void;
  callBusy: boolean;
}) {
  const members = useQuery({
    queryKey: ["members", token],
    queryFn: () => api.listMembers({ token }),
    refetchInterval: 15000,
  });

  const memberList = members.data?.members ?? [];

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <h2 className="mb-1 text-lg font-bold">المكالمات الصوتية 📞</h2>
      <p className="mb-4 text-sm leading-6 text-[var(--dim)]">
        اتصل صوتياً بأي عضو موثّق في المنصة — الصوت ينتقل مباشرة بين جهازيكما
        (اتصال نظير-لنظير) ولا يُسجَّل ولا يُحفظ. إذا لم يرد الطرف الآخر خلال
        ٤٥ ثانية تنتهي المكالمة تلقائياً.
      </p>

      {members.isPending && <p className="text-sm text-[var(--dim)]">جارٍ التحميل…</p>}
      {members.isError && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
          <p className="mb-3 text-sm leading-6 text-[var(--dim)]">
            تعذّر تحميل قائمة الأعضاء — تحقق من الاتصال وحاول مرة أخرى.
          </p>
          <button
            type="button"
            onClick={() => void members.refetch()}
            className="rounded-xl bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--accent-ink)]"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {memberList.length === 0 && !members.isPending && !members.isError && (
        <p className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-sm leading-7 text-[var(--dim)]">
          لا يوجد أعضاء آخرون بعد — سجّل حساباً ثانياً موثّقاً ليظهر هنا وتتمكن
          من الاتصال به؛ لا يمكنك الاتصال بنفسك.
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
            <span className="min-w-0 flex-1">
              <span className="block truncate font-bold">{m.name}</span>
              <span className="block truncate text-sm text-[var(--dim)]">
                عضو موثّق — جاهز للمكالمات الصوتية
              </span>
            </span>
            <button
              type="button"
              onClick={() => onCall(m)}
              disabled={callBusy}
              aria-label={`اتصال صوتي بـ ${m.name}`}
              className="shrink-0 rounded-xl bg-[var(--accent)] px-4 py-2.5 text-sm font-bold text-[var(--accent-ink)] disabled:opacity-50"
            >
              📞 اتصال صوتي
            </button>
          </li>
        ))}
      </ul>

      <p className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm leading-6 text-[var(--dim)]">
        💬 ملاحظة: تبويب «الغرف» دردشة جماعية نصية فقط — لتبادل الرسائل والملفات
        مع مجموعة أعضاء — وليس مكالمات. المكالمات الصوتية تكون من هنا، بين
        عضوين، واحداً لواحد.
      </p>
    </div>
  );
}
