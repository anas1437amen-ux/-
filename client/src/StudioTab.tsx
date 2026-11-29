import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
api,
formatDay,
PROMPT_LIBRARY,
type Creation,
} from "./lib";

interface VideoPlan {
  title: string;
  hook: string;
  scenes: { narration: string; visual: string; on_screen_text: string; seconds: number }[];
  caption: string;
  hashtags: string[];
}

function parsePlan(body: string | null): VideoPlan | null {
  if (!body) return null;
  try {
    return JSON.parse(body) as VideoPlan;
  } catch {
    return null;
  }
}

export function VideoPlanView({ plan }: { plan: VideoPlan }) {
  const total = plan.scenes.reduce((s, x) => s + (x.seconds || 0), 0);
  return (
    <div className="space-y-3 text-start">
      <div>
        <h4 className="font-bold">{plan.title}</h4>
        <p className="mt-1 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm leading-6">
          🎬 الخطاف (أول 3 ثوانٍ): {plan.hook}
          {total > 0 && <span className="text-[var(--dim)]"> • المدة الكلية ≈ {total} ثانية</span>}
        </p>
      </div>
      <ol className="space-y-2">
        {plan.scenes.map((s, i) => (
          <li key={i} className="rounded-xl border border-[var(--border)] px-3 py-2 text-sm leading-6">
            <p className="font-semibold">مشهد {i + 1} • {s.seconds} ث</p>
            <p><span className="text-[var(--dim)]">التعليق الصوتي:</span> {s.narration}</p>
            <p><span className="text-[var(--dim)]">المشهد بصرياً:</span> {s.visual}</p>
            <p><span className="text-[var(--dim)]">نص على الشاشة:</span> {s.on_screen_text}</p>
          </li>
        ))}
      </ol>
      <div className="rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm leading-6">
        <p><span className="text-[var(--dim)]">عنوان النشر:</span> {plan.caption}</p>
        <p dir="ltr" className="text-end text-[var(--accent)]">{plan.hashtags.join(" ")}</p>
      </div>
    </div>
  );
}

type StudioMode = "image" | "video" | "prompt" | "library" | "gallery";

export function StudioTab({
  token,
  onUseChatPrompt,
}: {
  token: string;
  onUseChatPrompt: (text: string) => void;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<StudioMode>("image");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  // image
  const [imgPrompt, setImgPrompt] = useState("");
  const [orientation, setOrientation] = useState<"square" | "landscape" | "portrait">("square");
  const [lastImage, setLastImage] = useState<string | null>(null);

  // prompt writer
  const [idea, setIdea] = useState("");
  const [target, setTarget] = useState<"image" | "video" | "chat">("image");
  const [writtenPrompt, setWrittenPrompt] = useState<{ text: string; tips: string[] } | null>(null);

  // video
  const [videoIdea, setVideoIdea] = useState("");
  const [platform, setPlatform] = useState<"reels" | "tiktok" | "youtube">("reels");
  const [lastPlan, setLastPlan] = useState<VideoPlan | null>(null);
  const [renderStage, setRenderStage] = useState<string | null>(null);
  const [videoResult, setVideoResult] = useState<{ url: string; ext: string } | null>(null);

  // library
  const [libCategory, setLibCategory] = useState<string>("الكل");
  const categories = useMemo(
    () => ["الكل", ...Array.from(new Set(PROMPT_LIBRARY.map((p) => p.category)))],
    [],
  );
  const libItems = PROMPT_LIBRARY.filter(
    (p) => libCategory === "الكل" || p.category === libCategory,
  );

  const creations = useQuery({
    queryKey: ["creations", token],
    queryFn: () => api.listCreations({ token }),
  });

  function refreshCreations() {
    void queryClient.invalidateQueries({ queryKey: ["creations", token] });
  }

  const genImage = useMutation({
    mutationFn: () => api.generateImage({ token, prompt: imgPrompt, orientation }),
    onSuccess: (res) => {
      setLastImage(res.image_url);
      setError(null);
      refreshCreations();
    },
    onError: (e) => setError(String(e instanceof Error ? e.message : e)),
  });

  const writePrompt = useMutation({
    mutationFn: () => api.writePrompt({ token, idea, target }),
    onSuccess: (res) => {
      setWrittenPrompt({ text: res.prompt_text, tips: res.tips });
      setError(null);
      refreshCreations();
    },
    onError: (e) => setError(String(e instanceof Error ? e.message : e)),
  });

  const planVideo = useMutation({
    mutationFn: () => api.planVideo({ token, idea: videoIdea, platform }),
    onSuccess: (res) => {
      setLastPlan(res.plan);
      setError(null);
      refreshCreations();
    },
    onError: (e) => setError(String(e instanceof Error ? e.message : e)),
  });

  const deleteCreation = useMutation({
    mutationFn: (id: number) => api.deleteCreation({ token, id }),
    onSuccess: refreshCreations,
  });

  // Compose a real, playable video file in the browser: one AI-generated
  // image per scene, the scene's on-screen text, recorded via MediaRecorder.
  async function renderVideo(plan: VideoPlan) {
    setError(null);
    setVideoResult(null);
    const scenes = plan.scenes.slice(0, 4);
    try {
      const urls: string[] = [];
      for (let i = 0; i < scenes.length; i++) {
        setRenderStage(`توليد صورة المشهد ${i + 1} من ${scenes.length}…`);
        const scene = scenes[i];
        if (!scene) continue;
        const res = await api.generateSceneImage({ token, prompt: scene.visual });
        urls.push(res.image_url);
      }
      if (urls.length === 0) throw new Error("تعذّر توليد صور المشاهد");

      setRenderStage("تحميل صور المشاهد…");
      const images = await Promise.all(
        urls.map(
          (u) =>
            new Promise<HTMLImageElement>((resolve, reject) => {
              const img = new Image();
              img.onload = () => resolve(img);
              img.onerror = () => reject(new Error("image load failed"));
              img.src = u;
            }),
        ),
      );

      setRenderStage("جارٍ تركيب الفيديو وتسجيله — لا تغلق الصفحة…");
      const W = 720;
      const H = 1280;
      const canvas = document.createElement("canvas");
      canvas.width = W;
      canvas.height = H;
      const g = canvas.getContext("2d");
      if (!g) throw new Error("canvas unavailable");

      const introSec = 2.5;
      const segments = [
        { img: null as HTMLImageElement | null, text: plan.title, sub: plan.hook, sec: introSec },
        ...scenes.map((s, i) => ({
          img: images[i] ?? null,
          text: s.on_screen_text,
          sub: "",
          sec: Math.min(Math.max(s.seconds || 4, 3), 5),
        })),
      ];
      const totalSec = segments.reduce((sum, s) => sum + s.sec, 0);

      const mimeCandidates = ["video/mp4", "video/webm;codecs=vp9", "video/webm"];
      const mime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
      const stream = canvas.captureStream(30);
      const recorder = new MediaRecorder(stream, {
        ...(mime ? { mimeType: mime } : {}),
        videoBitsPerSecond: 5_000_000,
      });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      const stopped = new Promise<void>((resolve) => {
        recorder.onstop = () => resolve();
      });

      function wrapText(text: string, maxWidth: number): string[] {
        const words = text.split(/\s+/).filter(Boolean);
        const lines: string[] = [];
        let line = "";
        for (const w of words) {
          const trial = line ? `${line} ${w}` : w;
          if (g!.measureText(trial).width > maxWidth && line) {
            lines.push(line);
            line = w;
          } else {
            line = trial;
          }
        }
        if (line) lines.push(line);
        return lines.slice(0, 4);
      }

      function drawFrame(elapsed: number) {
        let acc = 0;
        let seg = segments[segments.length - 1];
        let segStart = 0;
        for (const s of segments) {
          if (elapsed < acc + s.sec) {
            seg = s;
            segStart = acc;
            break;
          }
          acc += s.sec;
        }
        if (!seg) return;
        const progress = Math.min(1, Math.max(0, (elapsed - segStart) / seg.sec));
        g!.fillStyle = "#070d1a";
        g!.fillRect(0, 0, W, H);
        if (seg.img) {
          const img = seg.img;
          const baseScale = Math.max(W / img.naturalWidth, H / img.naturalHeight);
          const scale = baseScale * (1 + progress * 0.06);
          const dw = img.naturalWidth * scale;
          const dh = img.naturalHeight * scale;
          g!.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
        }
        // Text bar
        g!.direction = "rtl";
        g!.textAlign = "center";
        if (seg.img) {
          g!.fillStyle = "rgba(4,10,20,0.62)";
          g!.fillRect(0, H - 300, W, 300);
          g!.fillStyle = "#ffffff";
          g!.font = "bold 46px 'IBM Plex Sans Arabic', sans-serif";
          const lines = wrapText(seg.text, W - 80);
          lines.forEach((ln, i) => {
            g!.fillText(ln, W / 2, H - 210 + i * 58);
          });
        } else {
          g!.fillStyle = "#22d3ee";
          g!.font = "bold 54px 'IBM Plex Sans Arabic', sans-serif";
          const titleLines = wrapText(seg.text, W - 80);
          titleLines.forEach((ln, i) => {
            g!.fillText(ln, W / 2, 480 + i * 68);
          });
          g!.fillStyle = "#eef4fb";
          g!.font = "500 38px 'IBM Plex Sans Arabic', sans-serif";
          const hookLines = wrapText(seg.sub, W - 100);
          hookLines.forEach((ln, i) => {
            g!.fillText(ln, W / 2, 480 + titleLines.length * 68 + 70 + i * 54);
          });
        }
      }

      recorder.start(250);
      const startedAt = performance.now();
      await new Promise<void>((resolve) => {
        const step = () => {
          const elapsed = (performance.now() - startedAt) / 1000;
          drawFrame(elapsed);
          if (elapsed < totalSec) {
            requestAnimationFrame(step);
          } else {
            resolve();
          }
        };
        step();
      });
      recorder.stop();
      await stopped;
      const type = mime || "video/webm";
      const blob = new Blob(chunks, { type });
      const url = URL.createObjectURL(blob);
      setVideoResult({ url, ext: type.includes("mp4") ? "mp4" : "webm" });
      setRenderStage(null);
    } catch (e) {
      setRenderStage(null);
      setError(
        e instanceof Error
          ? `تعذّر إنتاج الفيديو: ${e.message}`
          : "تعذّر إنتاج الفيديو في هذا المتصفح",
      );
    }
  }

  async function copyText(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setError("تعذّر النسخ من المتصفح");
    }
  }

  const modes: { id: StudioMode; label: string }[] = [
    { id: "image", label: "🖼️ صور" },
    { id: "video", label: "🎬 فيديو" },
    { id: "prompt", label: "✍️ كاتب البرومبتات" },
    { id: "library", label: "📚 المكتبة" },
    { id: "gallery", label: "🗂️ إبداعاتي" },
  ];

  const inputCls =
    "w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-base outline-none focus:border-[var(--accent)]";
  const primaryBtn =
    "rounded-xl bg-[var(--accent)] px-5 py-2.5 font-bold text-[var(--accent-ink)] disabled:opacity-50";

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="أقسام الاستوديو">
        {modes.map((m) => (
          <button
            key={m.id}
            type="button"
            role="tab"
            aria-selected={mode === m.id}
            onClick={() => { setMode(m.id); setError(null); }}
            className={`rounded-full px-3.5 py-2 text-sm font-semibold ${mode === m.id ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface)] text-[var(--dim)] border border-[var(--border)]"}`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {error && (
        <p role="alert" className="mb-3 rounded-xl bg-red-950/60 px-3 py-2 text-sm text-[var(--danger)]">
          {error}
        </p>
      )}
      {copied && (
        <p className="mb-3 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm text-[var(--accent)]">
          نُسخ: {copied} ✓
        </p>
      )}

      {mode === "image" && (
        <section aria-label="توليد صورة" className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h3 className="mb-2 font-bold">ولّد صورة من وصفك</h3>
          <label htmlFor="img-prompt" className="sr-only">وصف الصورة</label>
          <textarea
            id="img-prompt"
            value={imgPrompt}
            onChange={(e) => setImgPrompt(e.target.value)}
            rows={3}
            maxLength={1000}
            placeholder="مثال: مدينة مستقبلية على البحر وقت الغروب، أسلوب سينمائي…"
            className={inputCls}
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label htmlFor="img-orient" className="text-sm text-[var(--dim)]">الأبعاد</label>
            <select
              id="img-orient"
              value={orientation}
              onChange={(e) => setOrientation(e.target.value as typeof orientation)}
              className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
            >
              <option value="square">مربعة</option>
              <option value="landscape">أفقية</option>
              <option value="portrait">عمودية</option>
            </select>
            <button
              type="button"
              onClick={() => genImage.mutate()}
              disabled={genImage.isPending || imgPrompt.trim().length < 3}
              className={primaryBtn}
            >
              {genImage.isPending ? "جارٍ التوليد…" : "توليد الصورة"}
            </button>
          </div>
          {lastImage && (
            <img
              src={lastImage}
              alt={imgPrompt}
              className="mt-4 w-full rounded-2xl border border-[var(--border)] object-cover"
            />
          )}
        </section>
      )}

      {mode === "video" && (
        <section aria-label="مخطط الفيديو" className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h3 className="mb-1 font-bold">خطط لفيديو قصير كامل</h3>
          <p className="mb-3 text-sm leading-6 text-[var(--dim)]">
            اكتب فكرة الفيديو وستحصل على خطة إنتاج كاملة: خطاف، مشاهد، تعليق صوتي،
            وبرومبت بصري لكل مشهد — جاهزة للتنفيذ بأدوات توليد الفيديو أو التصوير بنفسك.
          </p>
          <label htmlFor="video-idea" className="sr-only">فكرة الفيديو</label>
          <textarea
            id="video-idea"
            value={videoIdea}
            onChange={(e) => setVideoIdea(e.target.value)}
            rows={3}
            maxLength={1000}
            placeholder="مثال: قصة رجل يزرع شجرة كل يوم لمدة 30 سنة…"
            className={inputCls}
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label htmlFor="video-platform" className="text-sm text-[var(--dim)]">المنصة</label>
            <select
              id="video-platform"
              value={platform}
              onChange={(e) => setPlatform(e.target.value as typeof platform)}
              className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
            >
              <option value="reels">إنستغرام ريلز</option>
              <option value="tiktok">تيك توك</option>
              <option value="youtube">يوتيوب شورتس</option>
            </select>
            <button
              type="button"
              onClick={() => planVideo.mutate()}
              disabled={planVideo.isPending || videoIdea.trim().length < 3}
              className={primaryBtn}
            >
              {planVideo.isPending ? "جارٍ التخطيط…" : "إنشاء خطة الفيديو"}
            </button>
          </div>
          {lastPlan && (
            <div className="mt-4">
              <VideoPlanView plan={lastPlan} />
              <div className="mt-4 rounded-xl border border-[var(--accent)] bg-[var(--surface-2)] p-3.5">
                <h4 className="font-bold">🎥 إنتاج فيديو فعلي من هذه الخطة</h4>
                <p className="mt-1 text-sm leading-6 text-[var(--dim)]">
                  سنولّد صورة لكل مشهد من أول 4 مشاهد ونركّبها مع نصوصها في ملف فيديو
                  عمودي حقيقي يمكنك مشاهدته وتحميله فوراً. الفيديو بصري بالنصوص —
                  أضف التعليق الصوتي والموسيقى عند النشر إن أردت.
                </p>
                <button
                  type="button"
                  onClick={() => void renderVideo(lastPlan)}
                  disabled={renderStage != null}
                  className={`${primaryBtn} mt-3`}
                >
                  {renderStage ?? "إنتاج الفيديو الآن"}
                </button>
                {videoResult && (
                  <div className="mt-3">
                    <video
                      src={videoResult.url}
                      controls
                      playsInline
                      aria-label="الفيديو المنتج من الخطة"
                      className="mx-auto max-h-[480px] w-auto max-w-full rounded-2xl border border-[var(--border)] bg-black"
                    />
                    <a
                      href={videoResult.url}
                      download={`alam-video.${videoResult.ext}`}
                      className="mt-2 block rounded-xl bg-[var(--accent)] px-4 py-2.5 text-center font-bold text-[var(--accent-ink)]"
                    >
                      ⬇ تحميل الفيديو ({videoResult.ext})
                    </a>
                    <p className="mt-1.5 text-xs text-[var(--dim)]">
                      حمّل الفيديو الآن — يُنتج داخل متصفحك ولا يُحفظ على الخادم.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {mode === "prompt" && (
        <section aria-label="كاتب البرومبتات" className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h3 className="mb-1 font-bold">حوّل فكرتك إلى برومبت احترافي</h3>
          <p className="mb-3 text-sm leading-6 text-[var(--dim)]">
            اكتب فكرتك بكلمات بسيطة، وسيصيغها الذكاء الاصطناعي كبرومبت جاهز للاستخدام.
          </p>
          <label htmlFor="prompt-idea" className="sr-only">فكرتك</label>
          <textarea
            id="prompt-idea"
            value={idea}
            onChange={(e) => setIdea(e.target.value)}
            rows={3}
            maxLength={1000}
            placeholder="مثال: صورة لأسد في السافانا وقت الشروق…"
            className={inputCls}
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <label htmlFor="prompt-target" className="text-sm text-[var(--dim)]">البرومبت لـ</label>
            <select
              id="prompt-target"
              value={target}
              onChange={(e) => setTarget(e.target.value as typeof target)}
              className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm"
            >
              <option value="image">توليد الصور</option>
              <option value="video">توليد الفيديوهات</option>
              <option value="chat">المحادثة</option>
            </select>
            <button
              type="button"
              onClick={() => writePrompt.mutate()}
              disabled={writePrompt.isPending || idea.trim().length < 3}
              className={primaryBtn}
            >
              {writePrompt.isPending ? "جارٍ الكتابة…" : "اكتب البرومبت"}
            </button>
          </div>
          {writtenPrompt && (
            <div className="mt-4 rounded-xl bg-[var(--surface-2)] p-3">
              <p dir="auto" className="text-sm leading-7 whitespace-pre-wrap">{writtenPrompt.text}</p>
              {writtenPrompt.tips.length > 0 && (
                <ul className="mt-2 list-inside list-disc text-sm leading-6 text-[var(--dim)]">
                  {writtenPrompt.tips.map((t, i) => (
                    <li key={i}>{t}</li>
                  ))}
                </ul>
              )}
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void copyText(writtenPrompt.text, "البرومبت")}
                  className="rounded-lg bg-[var(--surface)] px-3 py-1.5 text-sm font-semibold"
                >
                  نسخ البرومبت
                </button>
                {target === "image" && (
                  <button
                    type="button"
                    onClick={() => { setImgPrompt(writtenPrompt.text); setMode("image"); }}
                    className="rounded-lg bg-[var(--surface)] px-3 py-1.5 text-sm font-semibold"
                  >
                    استخدامه لتوليد صورة
                  </button>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {mode === "library" && (
        <section aria-label="مكتبة البرومبتات الجاهزة">
          <div className="mb-3 flex flex-wrap gap-2">
            {categories.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setLibCategory(c)}
                aria-pressed={libCategory === c}
                className={`rounded-full px-3 py-1.5 text-sm ${libCategory === c ? "bg-[var(--accent)] font-bold text-[var(--accent-ink)]" : "bg-[var(--surface)] text-[var(--dim)] border border-[var(--border)]"}`}
              >
                {c}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {libItems.map((p) => (
              <article key={p.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
                <p className="text-xs text-[var(--accent)]">{p.category}</p>
                <h4 className="mt-0.5 font-bold">{p.title}</h4>
                <p dir="auto" className="mt-1 line-clamp-3 text-sm leading-6 text-[var(--dim)]">{p.text}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void copyText(p.text, p.title)}
                    className="rounded-lg bg-[var(--surface-2)] px-3 py-1.5 text-sm font-semibold"
                  >
                    نسخ
                  </button>
                  {p.useFor === "image" && (
                    <button
                      type="button"
                      onClick={() => { setImgPrompt(p.text); setMode("image"); }}
                      className="rounded-lg bg-[var(--surface-2)] px-3 py-1.5 text-sm font-semibold"
                    >
                      توليد صورة به
                    </button>
                  )}
                  {p.useFor === "video" && (
                    <button
                      type="button"
                      onClick={() => { setVideoIdea(p.text); setMode("video"); }}
                      className="rounded-lg bg-[var(--surface-2)] px-3 py-1.5 text-sm font-semibold"
                    >
                      خطة فيديو منه
                    </button>
                  )}
                  {p.useFor === "chat" && (
                    <button
                      type="button"
                      onClick={() => onUseChatPrompt(p.text)}
                      className="rounded-lg bg-[var(--surface-2)] px-3 py-1.5 text-sm font-semibold"
                    >
                      استخدامه في المحادثة
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      {mode === "gallery" && (
        <section aria-label="إبداعاتي المحفوظة">
          {(creations.data?.creations ?? []).length === 0 && (
            <p className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center text-sm text-[var(--dim)]">
              لا توجد إبداعات محفوظة بعد — ولّد صورة أو اكتب برومبتاً وستجده هنا.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {(creations.data?.creations ?? []).map((c) => (
              <CreationCard
                key={c.id}
                creation={c}
                onDelete={() => deleteCreation.mutate(c.id)}
                onCopy={(t, l) => void copyText(t, l)}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function CreationCard({
  creation: c,
  onDelete,
  onCopy,
}: {
  creation: Creation;
  onDelete: () => void;
  onCopy: (text: string, label: string) => void;
}) {
  const kindLabel =
    c.kind === "image"
      ? "🖼️ صورة"
      : c.kind === "video_plan"
        ? "🎬 خطة فيديو"
        : c.kind === "prompt"
          ? "✍️ برومبت"
          : c.kind === "summary"
            ? "📄 تلخيص"
            : "🌐 ترجمة";
  const plan = c.kind === "video_plan" ? parsePlan(c.body) : null;
  let promptText: string | null = null;
  let summary: { summary: string; key_points: string[] } | null = null;
  let translation: string | null = null;
  if (c.kind === "prompt" && c.body) {
    try {
      promptText = (JSON.parse(c.body) as { prompt_text: string }).prompt_text;
    } catch { /* ignore */ }
  }
  if (c.kind === "summary" && c.body) {
    try {
      summary = JSON.parse(c.body) as { summary: string; key_points: string[] };
    } catch { /* ignore */ }
  }
  if (c.kind === "translation" && c.body) {
    try {
      translation = (JSON.parse(c.body) as { translation: string }).translation;
    } catch { /* ignore */ }
  }

  return (
    <article className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
      {c.kind === "image" && c.image_url && (
        <img src={c.image_url} alt={c.title} className="aspect-square w-full object-cover" loading="lazy" />
      )}
      <div className="p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-xs text-[var(--accent)]">{kindLabel} • {formatDay(c.created_at)}</p>
            <h4 className="mt-0.5 font-bold leading-6">{c.title}</h4>
          </div>
          <button
            type="button"
            onClick={onDelete}
            aria-label={`حذف ${c.title}`}
            className="rounded-lg bg-[var(--surface-2)] px-2 py-1 text-xs text-[var(--danger)]"
          >
            حذف
          </button>
        </div>
        {plan && (
          <details className="mt-2">
            <summary className="cursor-pointer py-1 text-sm font-semibold text-[var(--accent)]">عرض الخطة كاملة</summary>
            <div className="mt-2"><VideoPlanView plan={plan} /></div>
          </details>
        )}
        {promptText && (
          <>
            <p dir="auto" className="mt-1 line-clamp-4 text-sm leading-6 text-[var(--dim)]">{promptText}</p>
            <button
              type="button"
              onClick={() => onCopy(promptText ?? "", c.title)}
              className="mt-2 rounded-lg bg-[var(--surface-2)] px-3 py-1.5 text-sm font-semibold"
            >
              نسخ البرومبت
            </button>
          </>
        )}
        {summary && (
          <div className="mt-1 text-sm leading-6">
            <p>{summary.summary}</p>
            <ul className="mt-1 list-inside list-disc text-[var(--dim)]">
              {summary.key_points.map((k, i) => (
                <li key={i}>{k}</li>
              ))}
            </ul>
          </div>
        )}
        {translation && (
          <p dir="auto" className="mt-1 line-clamp-4 text-sm leading-6 text-[var(--dim)]">{translation}</p>
        )}
        {c.kind === "image" && (
          <p dir="auto" className="mt-1 line-clamp-2 text-sm leading-6 text-[var(--dim)]">{c.prompt}</p>
        )}
      </div>
    </article>
  );
}
