import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
api,
formatDay,
SITE_KINDS,
siteKindIcon,
siteKindLabel,
type Site,
type SiteKind,
} from "./lib";
import { SitePreviewDialog } from "./SitePreview";

// «مواقعي 🌐» + «مواقع الأعضاء» directory. Every verified member builds
// their own sites — by the form here, or simply by asking the AI in the
// chat («اعمل لي موقع…») — and manages them here. Sites are private by
// default: the owner can publish a site to the members directory, where
// anyone can open it read-only through its own slug link. Nobody can
// edit or delete another member's site, published or not; the server
// enforces ownership on every mutation.
type PreviewRequest =
  | { source: "mine"; siteId: number }
  | { source: "published"; slug: string }
  | null;

export function SitesTab({ token }: { token: string }) {
  const queryClient = useQueryClient();
  const [view, setView] = useState<"mine" | "directory">("mine");
  const [preview, setPreview] = useState<PreviewRequest>(null);

  const mySitePreview = useQuery({
    queryKey: ["site", token, preview?.source === "mine" ? preview.siteId : null],
    queryFn: () =>
      api.getSite({
        token,
        siteId: preview?.source === "mine" ? preview.siteId : 0,
      }),
    enabled: preview?.source === "mine",
  });
  const publishedPreview = useQuery({
    queryKey: [
      "published-site",
      token,
      preview?.source === "published" ? preview.slug : null,
    ],
    queryFn: () =>
      api.getPublishedSite({
        token,
        slug: preview?.source === "published" ? preview.slug : "",
      }),
    enabled: preview?.source === "published",
  });

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <h2 className="mb-1 text-lg font-bold">المواقع 🌐</h2>

      {/* One-step explanation: how a member gets their site, for free. */}
      <div className="mb-4 rounded-2xl border border-[var(--accent)] bg-[var(--surface)] p-4">
        <p className="font-bold">✨ موقعك الخاص بخطوة واحدة — ومجاناً</p>
        <p className="mt-1 text-sm leading-7 text-[var(--dim)]">
          افتح تبويب «المحادثة» واكتب مثلاً: «اعمل لي موقع متجر لبيع العطور»
          — وسيبنيه الذكاء الاصطناعي كاملاً ويحفظه هنا جاهزاً للفتح فوراً.
          ولأي تعديل لاحق اكتب في نفس المحادثة: «غيّر اللون» أو «أضف قسماً».
          وعندما يعجبك موقعك اضغط «نشر» ليظهر في «مواقع الأعضاء» برابط خاص
          بك يفتحه الجميع.
        </p>
      </div>

      <div
        role="tablist"
        aria-label="أقسام المواقع"
        className="mb-4 grid grid-cols-2 gap-2"
      >
        <button
          type="button"
          role="tab"
          aria-selected={view === "mine"}
          onClick={() => setView("mine")}
          className={`rounded-2xl px-4 py-3 font-bold ${view === "mine" ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"}`}
        >
          🌐 مواقعي
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === "directory"}
          onClick={() => setView("directory")}
          className={`rounded-2xl px-4 py-3 font-bold ${view === "directory" ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "border border-[var(--border)] bg-[var(--surface)] text-[var(--dim)]"}`}
        >
          🌍 مواقع الأعضاء
        </button>
      </div>

      {view === "mine" ? (
        <MySites token={token} onPreview={(siteId) => setPreview({ source: "mine", siteId })} />
      ) : (
        <Directory token={token} onPreview={(slug) => setPreview({ source: "published", slug })} />
      )}

      {preview?.source === "mine" && mySitePreview.data && (
        <SitePreviewDialog
          name={mySitePreview.data.site.name}
          kind={mySitePreview.data.site.kind}
          description={mySitePreview.data.site.description}
          content={mySitePreview.data.site.content}
          createdAt={mySitePreview.data.site.created_at}
          slug={mySitePreview.data.site.published ? mySitePreview.data.site.slug : null}
          onClose={() => setPreview(null)}
        />
      )}
      {preview?.source === "published" && publishedPreview.data && (
        <SitePreviewDialog
          name={publishedPreview.data.site.name}
          kind={publishedPreview.data.site.kind}
          description={publishedPreview.data.site.description}
          content={publishedPreview.data.site.content}
          ownerName={publishedPreview.data.site.owner_name}
          createdAt={publishedPreview.data.site.created_at}
          slug={publishedPreview.data.site.slug}
          onClose={() => setPreview(null)}
        />
      )}
      {preview != null &&
        ((preview.source === "mine" && mySitePreview.isError) ||
          (preview.source === "published" && publishedPreview.isError)) && (
          <div
            role="alertdialog"
            aria-label="تعذّر فتح الموقع"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          >
            <div className="w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
              <p className="leading-7">
                تعذّر فتح هذا الموقع — ربما ألغى صاحبه نشره، أو حدث خطأ في
                الاتصال.
              </p>
              <button
                type="button"
                onClick={() => setPreview(null)}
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

// ---------- My sites ----------

function MySites({
  token,
  onPreview,
}: {
  token: string;
  onPreview: (siteId: number) => void;
}) {
  const queryClient = useQueryClient();
  const sites = useQuery({
    queryKey: ["my-sites", token],
    queryFn: () => api.listMySites({ token }),
    refetchInterval: 15000,
  });
  const siteList = sites.data?.sites ?? [];

  const [showCreate, setShowCreate] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<SiteKind>("store");
  const [newDescription, setNewDescription] = useState("");

  const [editName, setEditName] = useState("");
  const [editKind, setEditKind] = useState<SiteKind>("store");
  const [editDescription, setEditDescription] = useState("");

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["my-sites", token] });
    void queryClient.invalidateQueries({ queryKey: ["published-sites", token] });
  };

  const createSite = useMutation({
    mutationFn: () =>
      api.createSite({
        token,
        name: newName.trim(),
        kind: newKind,
        description: newDescription.trim(),
      }),
    onSuccess: () => {
      setNewName("");
      setNewKind("store");
      setNewDescription("");
      setShowCreate(false);
      setActionError(null);
      invalidate();
    },
    onError: (e) =>
      setActionError(e instanceof Error ? e.message : "تعذّر إنشاء الموقع"),
  });

  const updateSite = useMutation({
    mutationFn: (siteId: number) =>
      api.updateSite({
        token,
        siteId,
        name: editName.trim(),
        kind: editKind,
        description: editDescription.trim(),
      }),
    onSuccess: () => {
      setEditingId(null);
      setActionError(null);
      invalidate();
    },
    onError: (e) =>
      setActionError(e instanceof Error ? e.message : "تعذّر حفظ التعديلات"),
  });

  const deleteSite = useMutation({
    mutationFn: (siteId: number) => api.deleteSite({ token, siteId }),
    onSuccess: () => {
      setConfirmDeleteId(null);
      setActionError(null);
      invalidate();
    },
    onError: (e) =>
      setActionError(e instanceof Error ? e.message : "تعذّر حذف الموقع"),
  });

  const setPublished = useMutation({
    mutationFn: (args: { siteId: number; published: boolean }) =>
      api.setSitePublished({ token, siteId: args.siteId, published: args.published }),
    onSuccess: () => {
      setActionError(null);
      invalidate();
    },
    onError: (e) =>
      setActionError(e instanceof Error ? e.message : "تعذّر تغيير حالة النشر"),
  });

  function startEdit(site: Site) {
    setEditingId(site.id);
    setEditName(site.name);
    setEditKind(site.kind);
    setEditDescription(site.description);
    setConfirmDeleteId(null);
    setActionError(null);
  }

  return (
    <div>
      <p className="mb-4 text-sm leading-6 text-[var(--dim)]">
        مواقعك خاصة بك: لا يراها أحد غيرك ما لم تنشرها بنفسك. النشر يعرض
        الموقع للقراءة فقط — لا يستطيع أي عضو تعديل موقعك أو حذفه أبداً.
      </p>

      <button
        type="button"
        onClick={() => {
          setShowCreate((s) => !s);
          setActionError(null);
        }}
        aria-expanded={showCreate}
        className="mb-4 w-full rounded-2xl bg-[var(--accent)] px-5 py-3 font-bold text-[var(--accent-ink)] sm:w-auto"
      >
        ➕ إنشاء موقع جديد
      </button>

      {showCreate && (
        <form
          className="mb-4 space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (newName.trim()) createSite.mutate();
          }}
        >
          <div>
            <label htmlFor="site-name" className="mb-1 block text-sm font-bold">
              اسم الموقع
            </label>
            <input
              id="site-name"
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              maxLength={80}
              required
              placeholder="مثال: متجر النور للهدايا"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5"
            />
          </div>
          <div>
            <label htmlFor="site-kind" className="mb-1 block text-sm font-bold">
              نوع الموقع
            </label>
            <select
              id="site-kind"
              value={newKind}
              onChange={(e) => setNewKind(e.target.value as SiteKind)}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5"
            >
              {SITE_KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.icon} {k.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="site-desc" className="mb-1 block text-sm font-bold">
              وصف قصير
            </label>
            <textarea
              id="site-desc"
              value={newDescription}
              onChange={(e) => setNewDescription(e.target.value)}
              maxLength={500}
              rows={3}
              placeholder="سطر أو سطران يصفان موقعك وما يقدمه"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3 py-2.5"
            />
          </div>
          <p className="text-xs leading-5 text-[var(--dim)]">
            تلميح: صفحة الموقع الكاملة يبنيها لك الذكاء الاصطناعي من تبويب
            «المحادثة» — اكتب له ما تريد وسيجهّز التصميم والمحتوى.
          </p>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={!newName.trim() || createSite.isPending}
              className="rounded-xl bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--accent-ink)] disabled:opacity-50"
            >
              {createSite.isPending ? "جارٍ الإنشاء…" : "إنشاء الموقع"}
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5 font-semibold text-[var(--dim)]"
            >
              إلغاء
            </button>
          </div>
        </form>
      )}

      {actionError && (
        <p role="alert" className="mb-3 rounded-xl bg-red-950 px-3 py-2 text-sm text-[var(--danger)]">
          {actionError}
        </p>
      )}

      {sites.isPending && <p className="text-sm text-[var(--dim)]">جارٍ التحميل…</p>}
      {sites.isError && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
          <p className="mb-3 text-sm leading-6 text-[var(--dim)]">
            تعذّر تحميل مواقعك — تحقق من الاتصال وحاول مرة أخرى.
          </p>
          <button
            type="button"
            onClick={() => void sites.refetch()}
            className="rounded-xl bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--accent-ink)]"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {sites.data && siteList.length === 0 && (
        <p className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-sm leading-7 text-[var(--dim)]">
          لا مواقع لديك بعد. أسهل طريقة: اكتب في «المحادثة» — «اعمل لي موقع…»
          — وسيبنيه الذكاء الاصطناعي ويحفظه هنا. أو أنشئ موقعاً بنفسك من زر
          «إنشاء موقع جديد».
        </p>
      )}

      <ul className="space-y-3">
        {siteList.map((site) => (
          <li
            key={site.id}
            className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
          >
            <div className="flex items-start gap-3">
              <span
                aria-hidden
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-xl"
              >
                {siteKindIcon(site.kind)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">{site.name}</p>
                <p className="text-sm text-[var(--dim)]">
                  {siteKindLabel(site.kind)} • أُنشئ {formatDay(site.created_at)}
                  {site.has_content ? " • صفحته جاهزة ✅" : " • بلا صفحة بعد"}
                </p>
                {site.description && (
                  <p className="mt-1 text-sm leading-6 text-[var(--dim)]">
                    {site.description}
                  </p>
                )}
                <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                  {site.published ? (
                    <>
                      <span className="rounded-full bg-emerald-900 px-2 py-0.5 font-bold text-emerald-300">
                        منشور في مواقع الأعضاء
                      </span>
                      {site.slug && (
                        <span dir="ltr" className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[var(--dim)]">
                          alam-aldigit / {site.slug}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 font-bold text-[var(--dim)]">
                      خاص — لا يراه غيرك
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onPreview(site.id)}
                className="rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-bold text-[var(--accent-ink)]"
              >
                🌐 فتح الموقع
              </button>
              <button
                type="button"
                onClick={() =>
                  setPublished.mutate({ siteId: site.id, published: !site.published })
                }
                disabled={setPublished.isPending}
                aria-pressed={site.published}
                className={`rounded-xl px-4 py-2 text-sm font-bold disabled:opacity-50 ${site.published ? "bg-[var(--surface-2)] text-[var(--amber)]" : "bg-[var(--surface-2)]"}`}
              >
                {site.published ? "إلغاء النشر" : "📣 نشر في مواقع الأعضاء"}
              </button>
              <button
                type="button"
                onClick={() => startEdit(site)}
                className="rounded-xl bg-[var(--surface-2)] px-4 py-2 text-sm font-bold"
              >
                ✏️ تعديل
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmDeleteId(site.id);
                  setEditingId(null);
                }}
                className="rounded-xl bg-[var(--surface-2)] px-4 py-2 text-sm font-bold text-[var(--danger)]"
              >
                🗑️ حذف
              </button>
            </div>

            {editingId === site.id && (
              <form
                className="mt-3 space-y-3 rounded-xl bg-[var(--surface-2)] p-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (editName.trim()) updateSite.mutate(site.id);
                }}
              >
                <div>
                  <label htmlFor={`edit-name-${site.id}`} className="mb-1 block text-sm font-bold">
                    اسم الموقع
                  </label>
                  <input
                    id={`edit-name-${site.id}`}
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    maxLength={80}
                    required
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5"
                  />
                </div>
                <div>
                  <label htmlFor={`edit-kind-${site.id}`} className="mb-1 block text-sm font-bold">
                    نوع الموقع
                  </label>
                  <select
                    id={`edit-kind-${site.id}`}
                    value={editKind}
                    onChange={(e) => setEditKind(e.target.value as SiteKind)}
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5"
                  >
                    {SITE_KINDS.map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.icon} {k.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor={`edit-desc-${site.id}`} className="mb-1 block text-sm font-bold">
                    وصف قصير
                  </label>
                  <textarea
                    id={`edit-desc-${site.id}`}
                    value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)}
                    maxLength={500}
                    rows={3}
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5"
                  />
                </div>
                <p className="text-xs leading-5 text-[var(--dim)]">
                  لتعديل تصميم الصفحة ومحتواها، اطلب ذلك من الذكاء الاصطناعي
                  في المحادثة التي بُني فيها الموقع.
                </p>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={!editName.trim() || updateSite.isPending}
                    className="rounded-xl bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--accent-ink)] disabled:opacity-50"
                  >
                    {updateSite.isPending ? "جارٍ الحفظ…" : "حفظ التعديلات"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 font-semibold text-[var(--dim)]"
                  >
                    إلغاء
                  </button>
                </div>
              </form>
            )}

            {confirmDeleteId === site.id && (
              <div
                role="alertdialog"
                aria-label={`تأكيد حذف موقع ${site.name}`}
                className="mt-3 rounded-xl border border-[var(--danger)] bg-[var(--surface-2)] p-4"
              >
                <p className="text-sm leading-6">
                  حذف موقع «{site.name}» نهائياً؟ لا يمكن التراجع عن الحذف.
                </p>
                <div className="mt-3 flex gap-2">
                  <button
                    type="button"
                    onClick={() => deleteSite.mutate(site.id)}
                    disabled={deleteSite.isPending}
                    className="rounded-xl bg-[var(--danger)] px-5 py-2.5 font-bold text-white disabled:opacity-50"
                  >
                    {deleteSite.isPending ? "جارٍ الحذف…" : "نعم، احذف الموقع"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 font-semibold text-[var(--dim)]"
                  >
                    إبقاء الموقع
                  </button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- Members directory ----------

function Directory({
  token,
  onPreview,
}: {
  token: string;
  onPreview: (slug: string) => void;
}) {
  const [search, setSearch] = useState("");
  const published = useQuery({
    queryKey: ["published-sites", token],
    queryFn: () => api.listPublishedSites({ token }),
    refetchInterval: 20000,
  });
  const all = published.data?.sites ?? [];
  const q = search.trim().toLowerCase();
  const list = q
    ? all.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.owner_name.toLowerCase().includes(q) ||
          s.slug.toLowerCase().includes(q) ||
          siteKindLabel(s.kind).includes(q),
      )
    : all;

  return (
    <div>
      <p className="mb-3 text-sm leading-6 text-[var(--dim)]">
        هنا المواقع التي نشرها أعضاء المنصة بأنفسهم — تصفّحها وافتح أي موقع
        برابطه. المواقع للعرض فقط: لا يستطيع أحد تعديل موقع غيره.
      </p>
      <label htmlFor="directory-search" className="sr-only">
        بحث في مواقع الأعضاء
      </label>
      <input
        id="directory-search"
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="ابحث باسم الموقع أو صاحبه أو رابطه…"
        className="mb-4 w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5"
      />

      {published.isPending && <p className="text-sm text-[var(--dim)]">جارٍ التحميل…</p>}
      {published.isError && (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
          <p className="mb-3 text-sm leading-6 text-[var(--dim)]">
            تعذّر تحميل مواقع الأعضاء — تحقق من الاتصال وحاول مرة أخرى.
          </p>
          <button
            type="button"
            onClick={() => void published.refetch()}
            className="rounded-xl bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--accent-ink)]"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {published.data && all.length === 0 && (
        <p className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-sm leading-7 text-[var(--dim)]">
          لا مواقع منشورة بعد — كن أول من ينشر موقعه: ابنِ موقعك من
          «المحادثة» ثم اضغط «نشر في مواقع الأعضاء» من تبويب «مواقعي».
        </p>
      )}
      {published.data && all.length > 0 && list.length === 0 && (
        <p className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-sm leading-7 text-[var(--dim)]">
          لا نتائج مطابقة لبحثك — جرّب كلمة أخرى.
        </p>
      )}

      <ul className="space-y-3">
        {list.map((site) => (
          <li
            key={site.id}
            className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"
          >
            <div className="flex items-start gap-3">
              <span
                aria-hidden
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-xl"
              >
                {siteKindIcon(site.kind)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-bold">
                  {site.name}
                  {site.is_mine && (
                    <span className="ms-2 rounded-full bg-[var(--amber)] px-2 py-0.5 text-xs font-bold text-black">
                      موقعك
                    </span>
                  )}
                </p>
                <p className="text-sm text-[var(--dim)]">
                  {siteKindLabel(site.kind)} • لصاحبه {site.owner_name} • نُشر{" "}
                  {formatDay(site.created_at)}
                </p>
                {site.description && (
                  <p className="mt-1 text-sm leading-6 text-[var(--dim)]">
                    {site.description}
                  </p>
                )}
                <p className="mt-1.5">
                  <span dir="ltr" className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-xs text-[var(--dim)]">
                    alam-aldigit / {site.slug}
                  </span>
                </p>
              </div>
            </div>
            <div className="mt-3">
              <button
                type="button"
                onClick={() => onPreview(site.slug)}
                aria-label={`فتح موقع ${site.name}`}
                className="rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-bold text-[var(--accent-ink)]"
              >
                🌐 فتح الموقع
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
