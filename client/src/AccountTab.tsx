import type { Me } from "./lib";

export function AccountTab({
  me,
  onLogout,
  onOpenAdmin,
  onOwnerLogin,
}: {
  token: string;
  me: Me;
  onLogout: () => void;
  onUserRefresh: () => void;
  onOpenAdmin: () => void;
  onOwnerLogin: () => void;
}) {
  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto">
      {me.is_admin && (
        <section
          aria-label="لوحة الإدارة"
          className="rounded-2xl border-2 border-[var(--amber)] bg-[var(--surface)] p-4"
        >
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <span aria-hidden>🛠️</span> أنت مالك هذه المنصة
          </h2>
          <p className="mt-1 text-sm leading-6 text-[var(--dim)]">
            حسابك هو حساب المالك والإدارة. لوحة التحكم فيها كل الحسابات
            المسجلة وحالة تفعيلها ونشاط المنصة.
          </p>
          <button
            type="button"
            onClick={onOpenAdmin}
            className="mt-3 w-full rounded-xl bg-[var(--amber)] px-4 py-3 font-bold text-black"
          >
            🛠️ فتح لوحة الإدارة
          </button>
        </section>
      )}

      <section aria-label="بيانات حسابي" className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="flex items-center gap-3">
          <span
            aria-hidden
            className="flex h-14 w-14 items-center justify-center rounded-full bg-[var(--surface-2)] text-2xl font-bold text-[var(--accent)]"
          >
            {me.name.slice(0, 1)}
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-lg font-bold">
              {me.name}
              {me.is_admin && <span className="mr-2 rounded-full bg-[var(--amber)] px-2 py-0.5 text-xs font-bold text-black">المالك / الإدارة</span>}
              {me.is_guest && <span className="mr-2 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-xs font-bold text-[var(--dim)]">زائر — بدون تسجيل</span>}
            </h2>
            {!me.is_guest && (
              <p dir="ltr" className="truncate text-end text-sm text-[var(--dim)]">{me.email}</p>
            )}
            <p className="text-sm text-[var(--dim)]">
              {me.is_guest
                ? "أنت داخل كزائر بدون تسجيل — محادثاتك ومواقعك محفوظة على هذا الجهاز وتظهر لك عند رجوعك."
                : "عضوية مجانية كاملة — المحادثة وكل الأدوات الأساسية مفتوحة لك بلا حدود وبدون أي دفع."}
            </p>
          </div>
        </div>
        {me.is_guest && (
          <button
            type="button"
            onClick={onOwnerLogin}
            className="mt-4 w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5 font-bold"
          >
            دخول المالك
          </button>
        )}
        <button
          type="button"
          onClick={onLogout}
          className="mt-4 w-full rounded-xl bg-[var(--surface-2)] px-4 py-2.5 font-bold text-[var(--danger)]"
        >
          {me.is_guest ? "بدء جلسة زائر جديدة" : "تسجيل الخروج"}
        </button>
      </section>

      <section aria-label="ما هو مفتوح لك مجاناً" className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h3 className="mb-2 font-bold">🎁 كل شيء هنا مجاني وبلا حدود</h3>
        <ul className="list-inside list-disc space-y-1 text-sm leading-6 text-[var(--dim)]">
          <li>محادثة ذكاء اصطناعي بلا حد لعدد الرسائل</li>
          <li>توليد الصور وخطط الفيديو وكتابة البرومبتات بلا حد يومي</li>
          <li>تلخيص المستندات والترجمة الفورية وتحويل الصوت إلى نص</li>
          <li>مكالمات صوتية ورسائل وملفات وغرف جماعية مع الأعضاء</li>
        </ul>
        <p className="mt-2 text-sm leading-6 text-[var(--dim)]">
          {me.is_guest
            ? "دخولك كزائر لا يحتاج بريداً ولا كلمة مرور، ولا يستطيع أي عضو آخر رؤية محادثاتك أو بياناتك. كل معلوماتك محفوظة داخل قاعدة بيانات المنصة فقط، والمكالمات الصوتية مباشرة بين الأجهزة دون أي خادم خارجي."
            : "حسابك محمي: كلمة المرور مشفّرة على الخادم، وجلستك تنتهي تلقائياً بعد 12 ساعة، والدخول يتوقف مؤقتاً بعد محاولات خاطئة متكررة، ولا يستطيع أي عضو آخر رؤية محادثاتك أو بياناتك أو بريدك. كل معلوماتك محفوظة داخل قاعدة بيانات المنصة فقط، والمكالمات الصوتية مباشرة بين الأجهزة دون أي خادم خارجي."}
        </p>
      </section>
    </div>
  );
}
