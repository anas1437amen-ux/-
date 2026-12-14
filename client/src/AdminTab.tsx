import { useQuery } from "@tanstack/react-query";
import { api, formatDay, siteKindIcon, siteKindLabel } from "./lib";

// Owner-only admin dashboard: platform totals plus every registered
// account with its verification status and activity. Rendered only for
// the owner's account (me.is_admin); the server enforces the same rule
// in adminListUsers, so a non-admin can never load this data.
export function AdminTab({ token, onBack }: { token: string; onBack: () => void }) {
  const adminUsers = useQuery({
    queryKey: ["admin-users", token],
    queryFn: () => api.adminListUsers({ token }),
    refetchInterval: 15000,
  });

  const adminSites = useQuery({
    queryKey: ["admin-sites", token],
    queryFn: () => api.adminListSites({ token }),
    refetchInterval: 15000,
  });
  const allSites = adminSites.data?.sites ?? [];
  const publishedCount = allSites.filter((s) => s.published).length;

  const users = adminUsers.data?.users ?? [];
  const verifiedCount = users.filter((u) => u.verified).length;
  const totalCreations = users.reduce((sum, u) => sum + u.creations_count, 0);
  const totalMessages = users.reduce((sum, u) => sum + u.messages_count, 0);

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
      <div className="sticky top-0 z-20 -mx-1 bg-[var(--bg)] px-1 py-2">
        <button
          type="button"
          onClick={onBack}
          className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] px-6 py-3.5 text-lg font-bold text-[var(--accent-ink)] shadow-lg sm:w-auto"
        >
          <span aria-hidden>←</span> رجوع
        </button>
      </div>
      <section
        aria-label="لوحة تحكم الإدارة"
        className="rounded-2xl border-2 border-[var(--amber)] bg-[var(--surface)] p-4"
      >
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <span aria-hidden>🛠️</span> لوحة تحكم الإدارة
          <span className="rounded-full bg-[var(--amber)] px-2 py-0.5 text-xs font-bold text-black">
            للمالك فقط
          </span>
        </h2>
        <p className="mt-1 text-sm leading-6 text-[var(--dim)]">
          أنت مسجّل كمالك المنصة. من هنا تتابع كل الحسابات المسجلة وحالة
          تفعيلها ونشاطها. محادثات كل مستخدم وبياناته الخاصة لا تظهر هنا —
          هي محفوظة له وحده.
        </p>

        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl bg-[var(--surface-2)] p-3 text-center">
            <p className="text-2xl font-bold text-[var(--accent)]">{users.length}</p>
            <p className="text-xs text-[var(--dim)]">حساب مسجّل</p>
          </div>
          <div className="rounded-xl bg-[var(--surface-2)] p-3 text-center">
            <p className="text-2xl font-bold text-[var(--accent)]">{verifiedCount}</p>
            <p className="text-xs text-[var(--dim)]">حساب مفعّل</p>
          </div>
          <div className="rounded-xl bg-[var(--surface-2)] p-3 text-center">
            <p className="text-2xl font-bold text-[var(--accent)]">{totalCreations}</p>
            <p className="text-xs text-[var(--dim)]">إبداع منشور</p>
          </div>
          <div className="rounded-xl bg-[var(--surface-2)] p-3 text-center">
            <p className="text-2xl font-bold text-[var(--accent)]">{totalMessages}</p>
            <p className="text-xs text-[var(--dim)]">رسالة ذكاء اصطناعي</p>
          </div>
          <div className="rounded-xl bg-[var(--surface-2)] p-3 text-center">
            <p className="text-2xl font-bold text-[var(--accent)]">{allSites.length}</p>
            <p className="text-xs text-[var(--dim)]">موقع للأعضاء</p>
          </div>
          <div className="rounded-xl bg-[var(--surface-2)] p-3 text-center">
            <p className="text-2xl font-bold text-[var(--accent)]">{publishedCount}</p>
            <p className="text-xs text-[var(--dim)]">موقع منشور بالمعرض</p>
          </div>
        </div>
      </section>

      <section
        aria-label="مواقع الأعضاء"
        className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
      >
        <h3 className="mb-1 font-bold">🌐 مواقع الأعضاء</h3>
        <p className="mb-3 text-sm leading-6 text-[var(--dim)]">
          كل المواقع التي أنشأها الأعضاء داخل المنصة وأصحابها — المنشور منها
          في المعرض العام والخاص. هذه القائمة للمتابعة فقط: تعديل كل موقع
          وحذفه يبقى بيد صاحبه وحده.
        </p>
        {adminSites.isPending && (
          <p className="text-sm text-[var(--dim)]">جارٍ تحميل المواقع…</p>
        )}
        {adminSites.isError && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-[var(--danger)]">
              تعذّر تحميل قائمة المواقع.
            </p>
            <button
              type="button"
              onClick={() => void adminSites.refetch()}
              className="rounded-xl bg-[var(--surface-2)] px-4 py-2 text-sm font-bold"
            >
              حاول مرة أخرى
            </button>
          </div>
        )}
        {adminSites.data && allSites.length === 0 && (
          <p className="text-sm text-[var(--dim)]">لا مواقع منشأة بعد.</p>
        )}
        <ul className="space-y-2">
          {allSites.map((s) => (
            <li key={s.id} className="rounded-xl bg-[var(--surface-2)] p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span aria-hidden className="text-lg">
                  {siteKindIcon(s.kind)}
                </span>
                <span className="font-bold">{s.name}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-bold ${s.published ? "bg-emerald-900 text-emerald-300" : "bg-[var(--surface)] text-[var(--dim)]"}`}
                >
                  {s.published ? "منشور" : "خاص"}
                </span>
                {s.has_content && (
                  <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs text-[var(--dim)]">
                    صفحته مبنية ✅
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-[var(--dim)]">
                {siteKindLabel(s.kind)} • لصاحبه {s.owner_name} • أُنشئ{" "}
                {formatDay(s.created_at)}
                {s.slug && (
                  <>
                    {" "}• <span dir="ltr">alam-aldigit / {s.slug}</span>
                  </>
                )}
              </p>
              <p dir="ltr" className="mt-0.5 text-end text-xs text-[var(--dim)]">
                {s.owner_email}
              </p>
              {s.description && (
                <p className="mt-1 text-sm leading-6 text-[var(--dim)]">{s.description}</p>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section
        aria-label="حسابات المنصة"
        className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
      >
        <h3 className="mb-3 font-bold">👥 حسابات المنصة</h3>
        {adminUsers.isPending && (
          <p className="text-sm text-[var(--dim)]">جارٍ تحميل الحسابات…</p>
        )}
        {adminUsers.isError && (
          <div className="space-y-2">
            <p role="alert" className="text-sm text-[var(--danger)]">
              تعذّر تحميل قائمة المستخدمين.
            </p>
            <button
              type="button"
              onClick={() => void adminUsers.refetch()}
              className="rounded-xl bg-[var(--surface-2)] px-4 py-2 text-sm font-bold"
            >
              حاول مرة أخرى
            </button>
          </div>
        )}
        {adminUsers.data && users.length === 0 && (
          <p className="text-sm text-[var(--dim)]">لا حسابات مسجلة بعد.</p>
        )}
        <ul className="space-y-2">
          {users.map((u) => (
            <li key={u.id} className="rounded-xl bg-[var(--surface-2)] p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  aria-hidden
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--surface)] text-sm font-bold text-[var(--accent)]"
                >
                  {u.name.slice(0, 1)}
                </span>
                <span className="font-bold">{u.name}</span>
                {u.is_admin && (
                  <span className="rounded-full bg-[var(--amber)] px-2 py-0.5 text-xs font-bold text-black">
                    المالك / إدارة
                  </span>
                )}
                {u.is_guest ? (
                  <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs font-bold text-[var(--dim)]">
                    زائر بدون تسجيل
                  </span>
                ) : (
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-bold ${u.verified ? "bg-emerald-900 text-emerald-300" : "bg-red-950 text-[var(--danger)]"}`}
                  >
                    {u.verified ? "مفعّل" : "غير مفعّل"}
                  </span>
                )}
              </div>
              <p dir="ltr" className="mt-1 text-end text-xs text-[var(--dim)]">
                {u.email}
              </p>
              <p className="mt-1 text-xs text-[var(--dim)]">
                انضم {formatDay(u.created_at)} • {u.creations_count} إبداع •{" "}
                {u.messages_count} رسالة ذكاء اصطناعي
              </p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
