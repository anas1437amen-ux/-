import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { api, writeStoredToken, type Me } from "./lib";

type Stage =
  | { kind: "login" }
  | { kind: "register" }
  | { kind: "verify"; email: string; note: string | null };

export function Auth({ onAuthed }: { onAuthed: (token: string, user: Me) => void }) {
  const [stage, setStage] = useState<Stage>({ kind: "login" });
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const register = useMutation({
    mutationFn: () => api.register({ name, email, password }),
    onSuccess: (res) => {
      if (res.needsVerification) {
        setStage({
          kind: "verify",
          email,
          note: res.ok ? "أرسلنا رمز التفعيل إلى بريدك — تحقق من صندوق الوارد (ومجلد الرسائل غير المرغوبة)." : res.error,
        });
        setError(null);
      } else {
        setError(res.error ?? "تعذر إنشاء الحساب");
      }
    },
    onError: (e) => setError(String(e instanceof Error ? e.message : e)),
  });

  const login = useMutation({
    mutationFn: () => api.login({ email, password }),
    onSuccess: (res) => {
      if (res.ok && res.token && res.user) {
        writeStoredToken(res.token);
        onAuthed(res.token, res.user);
      } else if (res.needsVerification) {
        setStage({ kind: "verify", email, note: res.error ?? "أرسلنا رمز التفعيل إلى بريدك — تحقق من صندوق الوارد (ومجلد الرسائل غير المرغوبة)." });
        setError(null);
      } else {
        setError(res.error ?? "تعذر تسجيل الدخول");
      }
    },
    onError: (e) => setError(String(e instanceof Error ? e.message : e)),
  });

  const verify = useMutation({
    mutationFn: (em: string) => api.verifyEmail({ email: em, code }),
    onSuccess: (res) => {
      if (res.ok && res.token && res.user) {
        writeStoredToken(res.token);
        onAuthed(res.token, res.user);
      } else {
        setError(res.error ?? "تعذر التحقق من الرمز");
      }
    },
    onError: (e) => setError(String(e instanceof Error ? e.message : e)),
  });

  const resend = useMutation({
    mutationFn: (em: string) => api.resendCode({ email: em }),
    onSuccess: (res) => {
      if (res.ok) {
        setStage((s) =>
          s.kind === "verify" ? { ...s, note: "أرسلنا رمزاً جديداً إلى بريدك" } : s,
        );
        setError(null);
      } else {
        setError(res.error ?? "تعذر إرسال الرمز");
      }
    },
    onError: (e) => setError(String(e instanceof Error ? e.message : e)),
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (stage.kind === "register") register.mutate();
    else if (stage.kind === "login") login.mutate();
    else verify.mutate(stage.email);
  }

  const busy = register.isPending || login.isPending || verify.isPending;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-5 py-10">
      <div className="mb-8 text-center">
        <div
          aria-hidden
          className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--surface-2)] text-3xl"
        >
          🌐
        </div>
        <h1 className="text-3xl font-bold">عالم الرقمية</h1>
        <p className="mt-2 text-sm leading-6 text-[var(--dim)]">
          منصة ذكاء اصطناعي للجميع: محادثة ذكية، توليد صور وفيديوهات وبرومبتات،
          ومكالمات صوتية ورسائل وملفات بين الأعضاء.
        </p>
      </div>

      <form
        onSubmit={submit}
        className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5"
      >
        {stage.kind !== "verify" && (
          <>
            <div className="mb-4 grid grid-cols-2 gap-2" role="tablist" aria-label="الدخول أو التسجيل">
              <button
                type="button"
                role="tab"
                aria-selected={stage.kind === "login"}
                onClick={() => { setStage({ kind: "login" }); setError(null); }}
                className={`rounded-xl px-3 py-2 text-sm font-semibold ${stage.kind === "login" ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface-2)] text-[var(--dim)]"}`}
              >
                تسجيل الدخول
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={stage.kind === "register"}
                onClick={() => { setStage({ kind: "register" }); setError(null); }}
                className={`rounded-xl px-3 py-2 text-sm font-bold ${stage.kind === "register" ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "border-2 border-[var(--accent)] bg-[var(--surface-2)] text-[var(--accent)]"}`}
              >
                ✨ حساب جديد
              </button>
            </div>

            {stage.kind === "register" && (
              <div className="mb-3">
                <label htmlFor="auth-name" className="mb-1 block text-sm font-medium">الاسم</label>
                <input
                  id="auth-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  minLength={2}
                  autoComplete="name"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
                  placeholder="اسمك الكريم"
                />
              </div>
            )}
            <div className="mb-3">
              <label htmlFor="auth-email" className="mb-1 block text-sm font-medium">البريد الإلكتروني</label>
              <input
                id="auth-email"
                type="email"
                dir="ltr"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
                placeholder="you@example.com"
              />
            </div>
            <div className="mb-4">
              <label htmlFor="auth-password" className="mb-1 block text-sm font-medium">كلمة المرور</label>
              <input
                id="auth-password"
                type="password"
                dir="ltr"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={stage.kind === "register" ? 8 : 1}
                autoComplete={stage.kind === "register" ? "new-password" : "current-password"}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base outline-none focus:border-[var(--accent)]"
                placeholder={stage.kind === "register" ? "8 أحرف على الأقل" : "كلمة المرور"}
              />
            </div>
          </>
        )}

        {stage.kind === "verify" && (
          <>
            <h2 className="mb-1 text-lg font-bold">تفعيل الحساب</h2>
            <p className="mb-3 text-sm leading-6 text-[var(--dim)]">
              أنشأنا رمز تفعيل من 6 أرقام لحساب <span dir="ltr" className="text-[var(--text)]">{stage.email}</span>.
              الرمز صالح 10 دقائق.
            </p>
            {stage.note && (
              <p className="mb-3 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm">{stage.note}</p>
            )}
            <div className="mb-4">
              <label htmlFor="auth-code" className="mb-1 block text-sm font-medium">رمز التفعيل</label>
              <input
                id="auth-code"
                inputMode="numeric"
                dir="ltr"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                required
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-center text-xl tracking-[0.3em] outline-none focus:border-[var(--accent)]"
                placeholder="••••••"
              />
            </div>
          </>
        )}

        {error && (
          <p role="alert" className="mb-3 rounded-xl bg-red-950/60 px-3 py-2 text-sm text-[var(--danger)]">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-xl bg-[var(--accent)] px-4 py-2.5 font-bold text-[var(--accent-ink)] disabled:opacity-50"
        >
          {busy
            ? "جارٍ التنفيذ…"
            : stage.kind === "verify"
              ? "تفعيل ودخول"
              : stage.kind === "register"
                ? "إنشاء الحساب"
                : "دخول"}
        </button>

        {stage.kind === "login" && (
          <div className="mt-5 border-t border-[var(--border)] pt-4 text-center">
            <p className="mb-2 font-bold">ليس لديك حساب بعد؟</p>
            <button
              type="button"
              onClick={() => { setStage({ kind: "register" }); setError(null); }}
              className="w-full rounded-xl border-2 border-[var(--accent)] bg-[var(--surface-2)] px-4 py-3 text-base font-bold text-[var(--accent)]"
            >
              ✨ إنشاء حساب جديد مجاناً
            </button>
            <p className="mt-3 text-xs leading-5 text-[var(--dim)]">
              عند إنشاء حسابك سيظهر لك رمز تحقق من 6 أرقام <strong className="text-[var(--text)]">هنا داخل هذه الصفحة نفسها</strong> —
              لا حاجة لفتح بريدك، لأن خدمة إرسال البريد غير مربوطة بعد، فالرمز يظهر لك مباشرة داخل الموقع.
            </p>
          </div>
        )}

        {stage.kind === "register" && (
          <p className="mt-3 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-center text-xs leading-5 text-[var(--dim)]">
            بعد الضغط على «إنشاء الحساب» سيظهر لك رمز تحقق من 6 أرقام <strong className="text-[var(--text)]">هنا داخل هذه الصفحة نفسها</strong> —
            لا تبحث عنه في بريدك، لأن خدمة إرسال البريد غير مربوطة بعد.
          </p>
        )}

        {stage.kind === "verify" && (
          <div className="mt-3 flex items-center justify-between text-sm">
            <button
              type="button"
              onClick={() => resend.mutate(stage.email)}
              disabled={resend.isPending}
              className="px-2 py-1 text-[var(--accent)] disabled:opacity-50"
            >
              إرسال رمز جديد
            </button>
            <button
              type="button"
              onClick={() => { setStage({ kind: "login" }); setError(null); }}
              className="px-2 py-1 text-[var(--dim)]"
            >
              رجوع للدخول
            </button>
          </div>
        )}
      </form>

      <p className="mt-4 text-center text-xs leading-5 text-[var(--dim)]">
        صلاحيات المالك والإدارة مرتبطة بحساب مالك المنصة المسجّل لديها فقط.
      </p>
    </div>
  );
}
