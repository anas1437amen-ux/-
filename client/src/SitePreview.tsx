import { formatDay, siteKindIcon, siteKindLabel, type SiteKind } from "./lib";

// Renders a member site's page. AI-generated sites carry their full HTML,
// shown inside a sandboxed iframe with NO script privileges (sandbox=""
// blocks scripts, forms, and navigation), so generated markup can never
// run code inside the platform. Sites created manually (no HTML yet)
// render a clean info page built from their name/kind/description.
export function SitePageView({
  name,
  kind,
  description,
  content,
  ownerName,
  createdAt,
}: {
  name: string;
  kind: SiteKind;
  description: string;
  content: string | null;
  ownerName?: string;
  createdAt?: string;
}) {
  if (content) {
    return (
      <iframe
        title={`معاينة موقع ${name}`}
        sandbox=""
        srcDoc={content}
        className="h-[60vh] w-full rounded-xl border border-[var(--border)] bg-white"
      />
    );
  }
  return (
    <div className="rounded-xl bg-[var(--surface-2)] p-5 text-center">
      <p className="text-4xl" aria-hidden>
        {siteKindIcon(kind)}
      </p>
      <h3 className="mt-2 text-xl font-bold">{name}</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">
        موقع {siteKindLabel(kind)}
        {ownerName && ` • لصاحبه ${ownerName}`}
        {createdAt && ` • أُنشئ ${formatDay(createdAt)}`}
      </p>
      {description ? (
        <p className="mx-auto mt-3 max-w-md leading-7">{description}</p>
      ) : (
        <p className="mt-3 text-sm text-[var(--dim)]">لا وصف مكتوب لهذا الموقع بعد.</p>
      )}
      <p className="mx-auto mt-4 max-w-md rounded-xl bg-[var(--surface)] px-3 py-2 text-xs leading-5 text-[var(--dim)]">
        صفحة هذا الموقع تُبنى بالذكاء الاصطناعي: اطلب من المساعد في تبويب
        «المحادثة» بناءه أو تطويره، وستظهر صفحته الكاملة هنا.
      </p>
    </div>
  );
}

// Full-screen preview dialog used by the chat, «مواقعي», and the members
// directory. Includes a real download of the site's HTML file when the
// site has generated code, so the owner can keep or share the file.
export function SitePreviewDialog({
  name,
  kind,
  description,
  content,
  ownerName,
  createdAt,
  slug,
  onClose,
}: {
  name: string;
  kind: SiteKind;
  description: string;
  content: string | null;
  ownerName?: string;
  createdAt?: string;
  slug?: string | null;
  onClose: () => void;
}) {
  function downloadHtml() {
    if (!content) return;
    const blob = new Blob([content], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${name.replace(/[\\/:*?"<>|]/g, "-").slice(0, 60) || "site"}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  return (
    <div
      role="dialog"
      aria-label={`معاينة موقع ${name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3"
    >
      <div className="flex max-h-[92dvh] w-full max-w-3xl flex-col rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="min-w-0 flex-1 truncate text-lg font-bold">
            {siteKindIcon(kind)} {name}
          </h2>
          {slug && (
            <span
              dir="ltr"
              className="rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-xs text-[var(--dim)]"
            >
              alam-aldigit / {slug}
            </span>
          )}
          {content && (
            <button
              type="button"
              onClick={downloadHtml}
              className="rounded-xl bg-[var(--surface-2)] px-3.5 py-2 text-sm font-bold"
            >
              ⬇️ تنزيل الموقع (HTML)
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق المعاينة"
            className="rounded-xl bg-[var(--surface-2)] px-3.5 py-2 text-sm font-bold"
          >
            ✕ إغلاق
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto">
          <SitePageView
            name={name}
            kind={kind}
            description={description}
            content={content}
            ownerName={ownerName}
            createdAt={createdAt}
          />
        </div>
        <p className="mt-3 text-xs leading-5 text-[var(--dim)]">
          هذه معاينة آمنة داخل المنصة: الصفحة معروضة في إطار معزول لا يستطيع
          تشغيل أي كود داخل حسابك.
        </p>
      </div>
    </div>
  );
}
