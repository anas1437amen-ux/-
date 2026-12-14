import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
api,
clearStoredToken,
formatTime,
readStoredToken,
writeStoredToken,
type Me,
type Member,
type NotificationItem,
} from "./lib";
import { Auth } from "./Auth";
import { ChatTab } from "./ChatTab";
import { StudioTab } from "./StudioTab";
import { ToolsTab } from "./ToolsTab";
import { MembersTab } from "./MembersTab";
import { CallsTab } from "./CallsTab";
import { RoomsTab } from "./RoomsTab";
import { SitesTab } from "./SitesTab";
import { AccountTab } from "./AccountTab";
import { AdminTab } from "./AdminTab";

type Tab = "chat" | "studio" | "tools" | "members" | "calls" | "rooms" | "sites" | "account" | "admin";

const TABS: { id: Tab; label: string; icon: string }[] = [
  { id: "chat", label: "المحادثة", icon: "🤖" },
  { id: "studio", label: "الاستوديو", icon: "🎨" },
  { id: "tools", label: "الأدوات", icon: "🧰" },
  { id: "members", label: "الأعضاء", icon: "👥" },
  { id: "calls", label: "المكالمات", icon: "📞" },
  { id: "rooms", label: "الغرف", icon: "💬" },
  { id: "sites", label: "مواقعي", icon: "🌐" },
  { id: "account", label: "حسابي", icon: "⚙️" },
];

// The admin dashboard gets its own clearly-labelled tab, inserted before
// "حسابي", and it exists ONLY for the platform owner's account — regular
// members never see the tab, the header shortcut, or the panel.
const ADMIN_TAB: { id: Tab; label: string; icon: string } = {
  id: "admin",
  label: "الإدارة",
  icon: "🛠️",
};

// ---------- Voice call state ----------

type CallPhase = "idle" | "ringing-out" | "ringing-in" | "connecting" | "active" | "ended";

interface CallInfo {
  phase: CallPhase;
  callId: string | null;
  peerId: number | null;
  peerName: string;
  startedAt: number | null;
  message: string | null;
  muted: boolean;
}

const IDLE_CALL: CallInfo = {
  phase: "idle",
  callId: null,
  peerId: null,
  peerName: "",
  startedAt: null,
  message: null,
  muted: false,
};

// No external ICE/STUN servers on purpose: nothing about a call may leave
// the platform, so peers connect with direct (host) candidates only and
// no third-party server ever learns a member's address. On networks where
// a direct path cannot be established the call ends with the honest
// message in the call overlay; text chat and file sending always work.
const RTC_CONFIG: RTCConfiguration = { iceServers: [] };

export function App() {
  const queryClient = useQueryClient();
  const [token, setToken] = useState<string | null>(() => readStoredToken());
  const [me, setMe] = useState<Me | null>(null);
  const [tab, setTab] = useState<Tab>("chat");
  const [seedText, setSeedText] = useState<string | null>(null);
  const [showNotifications, setShowNotifications] = useState(false);
  const [toasts, setToasts] = useState<NotificationItem[]>([]);
  // Owner login is a discreet overlay, never a wall: visitors enter as
  // guests automatically (owner request 2026-12-14, no registration).
  const [showOwnerLogin, setShowOwnerLogin] = useState(false);
  const [guestEntryFailed, setGuestEntryFailed] = useState(false);
  const guestEntryInFlight = useRef(false);

  const enterAsGuest = useCallback(async () => {
    if (guestEntryInFlight.current) return;
    guestEntryInFlight.current = true;
    try {
      const res = await api.guestEntry({});
      if (res?.token && res?.user) {
        writeStoredToken(res.token);
        setToken(res.token);
        setMe(res.user);
        setGuestEntryFailed(false);
      } else {
        setGuestEntryFailed(true);
      }
    } catch {
      setGuestEntryFailed(true);
    } finally {
      guestEntryInFlight.current = false;
    }
  }, []);

  // No login wall: a visitor with no session is signed in as a guest
  // automatically and lands straight in the platform.
  useEffect(() => {
    if (!token) void enterAsGuest();
  }, [token, enterAsGuest]);

  const meQuery = useQuery({
    queryKey: ["me", token],
    queryFn: () => api.me({ token: token ?? "" }),
    enabled: token != null,
    // Session verification must not retry forever behind the loading
    // screen: one retry, then the failure state below offers an explicit
    // retry or a fresh sign-in.
    retry: 1,
  });

  // If session verification hangs (slow/blocked network), stop waiting
  // silently after 10s and offer an explicit retry instead.
  const [sessionSlow, setSessionSlow] = useState(false);
  useEffect(() => {
    if (!token || !meQuery.isPending) {
      setSessionSlow(false);
      return;
    }
    const timer = setTimeout(() => setSessionSlow(true), 10000);
    return () => clearTimeout(timer);
  }, [token, meQuery.isPending]);

  useEffect(() => {
    if (!token) {
      setMe(null);
      return;
    }
    if (meQuery.data) {
      if (meQuery.data.user) {
        setMe(meQuery.data.user);
      } else {
        // Stale/expired session: drop it and re-enter as a guest — never
        // bounce a visitor to a login wall.
        clearStoredToken();
        setToken(null);
        setMe(null);
      }
      return;
    }
    // A failed session check must never sit behind the loading screen:
    // after a short grace period for a transient network hiccup, drop the
    // stored token and re-enter as a guest.
    if (meQuery.isError) {
      const timer = setTimeout(() => {
        clearStoredToken();
        setToken(null);
        setMe(null);
      }, 4000);
      return () => clearTimeout(timer);
    }
  }, [meQuery.data, meQuery.isError, token]);

  const logout = useMutation({
    mutationFn: () => api.logout({ token: token ?? "" }),
    onSettled: () => {
      clearStoredToken();
      setToken(null);
      setMe(null);
      setTab("chat");
    },
  });

  // ---------- Notifications ----------

  const notifications = useQuery({
    queryKey: ["notifications", token],
    queryFn: () => api.listNotifications({ token: token ?? "" }),
    enabled: token != null && me != null,
    refetchInterval: 10000,
  });
  const unread = notifications.data?.unread ?? 0;
  const seenNotifIds = useRef<Set<number> | null>(null);

  useEffect(() => {
    const list = notifications.data?.notifications;
    if (!list) return;
    if (seenNotifIds.current == null) {
      seenNotifIds.current = new Set(list.map((n) => n.id));
      return;
    }
    const fresh = list.filter((n) => !seenNotifIds.current!.has(n.id));
    if (fresh.length > 0) {
      fresh.forEach((n) => seenNotifIds.current!.add(n.id));
      setToasts((t) => [...fresh.reverse(), ...t].slice(0, 3));
      fresh.forEach((n) => {
        try {
          if (typeof Notification !== "undefined" && Notification.permission === "granted") {
            new Notification(n.title, { body: n.body });
          }
        } catch {
          /* notifications unavailable in this context */
        }
      });
      const timer = setTimeout(() => setToasts([]), 7000);
      return () => clearTimeout(timer);
    }
  }, [notifications.data]);

  useEffect(() => {
    if (me) {
      try {
        if (typeof Notification !== "undefined" && Notification.permission === "default") {
          void Notification.requestPermission().catch(() => undefined);
        }
      } catch {
        /* ignore */
      }
    }
  }, [me]);

  const markRead = useMutation({
    mutationFn: () => api.markNotificationsRead({ token: token ?? "" }),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: ["notifications", token] }),
  });

  // ---------- Voice calls (WebRTC + action signaling) ----------

  const [call, setCall] = useState<CallInfo>(IDLE_CALL);
  const callRef = useRef<CallInfo>(IDLE_CALL);
  callRef.current = call;
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const lastSignalIdRef = useRef(0);
  const processingRef = useRef(false);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const [elapsed, setElapsed] = useState(0);

  const cleanupCall = useCallback((message: string | null) => {
    pcRef.current?.close();
    pcRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    pendingIceRef.current = [];
    setCall({ ...IDLE_CALL, phase: message ? "ended" : "idle", message });
    if (message) {
      setTimeout(() => {
        setCall((c) => (c.phase === "ended" ? IDLE_CALL : c));
      }, 3500);
    }
  }, []);

  const ensurePc = useCallback(
    (callId: string, peerId: number) => {
      if (pcRef.current) return pcRef.current;
      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcRef.current = pc;
      pc.onicecandidate = (e) => {
        if (e.candidate && token) {
          void api
            .sendSignal({
              token,
              callId,
              toUserId: peerId,
              type: "ice",
              payload: JSON.stringify(e.candidate.toJSON()),
            })
            .catch(() => undefined);
        }
      };
      pc.ontrack = (e) => {
        const stream = e.streams[0];
        if (remoteAudioRef.current && stream) {
          remoteAudioRef.current.srcObject = stream;
        }
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected") {
          setCall((c) =>
            c.callId === callId ? { ...c, phase: "active", startedAt: Date.now() } : c,
          );
        } else if (pc.connectionState === "failed") {
          cleanupCall("تعذّر إنشاء الاتصال الصوتي — قد تحجبه شبكة أحد الطرفين. المراسلة النصية والملفات تعمل دائماً.");
        }
      };
      return pc;
    },
    [token, cleanupCall],
  );

  const getMic = useCallback(async () => {
    if (localStreamRef.current) return localStreamRef.current;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    localStreamRef.current = stream;
    return stream;
  }, []);

  const startCall = useCallback(
    async (peer: Member) => {
      if (!token || callRef.current.phase !== "idle") return;
      try {
        await getMic();
      } catch {
        setCall({ ...IDLE_CALL, phase: "ended", message: "يلزم السماح بالميكروفون لبدء مكالمة صوتية" });
        setTimeout(() => setCall(IDLE_CALL), 3500);
        return;
      }
      try {
        const res = await api.startCall({ token, peerId: peer.id });
        ensurePc(res.call_id, peer.id);
        const pc = pcRef.current;
        if (pc && localStreamRef.current) {
          localStreamRef.current.getTracks().forEach((t) => pc.addTrack(t, localStreamRef.current!));
        }
        setCall({
          phase: "ringing-out",
          callId: res.call_id,
          peerId: peer.id,
          peerName: peer.name,
          startedAt: null,
          message: null,
          muted: false,
        });
        setTimeout(() => {
          if (callRef.current.phase === "ringing-out" && callRef.current.callId === res.call_id) {
            void api
              .sendSignal({ token, callId: res.call_id, toUserId: peer.id, type: "hangup" })
              .catch(() => undefined);
            cleanupCall(`لم يرد ${peer.name} على المكالمة`);
          }
        }, 45000);
      } catch (e) {
        setCall({ ...IDLE_CALL, phase: "ended", message: String(e instanceof Error ? e.message : e) });
        setTimeout(() => setCall(IDLE_CALL), 3500);
      }
    },
    [token, ensurePc, getMic, cleanupCall],
  );

  const acceptCall = useCallback(async () => {
    const current = callRef.current;
    if (!token || current.phase !== "ringing-in" || !current.callId || current.peerId == null) return;
    try {
      await getMic();
    } catch {
      cleanupCall("يلزم السماح بالميكروفون لقبول المكالمة");
      return;
    }
    const pc = ensurePc(current.callId, current.peerId);
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => pc.addTrack(t, localStreamRef.current!));
    }
    await api
      .sendSignal({ token, callId: current.callId, toUserId: current.peerId, type: "accept" })
      .catch(() => undefined);
    setCall({ ...current, phase: "connecting" });
  }, [token, ensurePc, getMic, cleanupCall]);

  const endCall = useCallback(
    (signalType: "hangup" | "decline") => {
      const current = callRef.current;
      if (token && current.callId && current.peerId != null) {
        void api
          .sendSignal({ token, callId: current.callId, toUserId: current.peerId, type: signalType })
          .catch(() => undefined);
      }
      cleanupCall(null);
    },
    [token, cleanupCall],
  );

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    setCall((c) => {
      const next = !c.muted;
      stream.getAudioTracks().forEach((t) => (t.enabled = !next));
      return { ...c, muted: next };
    });
  }, []);

  // Signal polling loop
  useEffect(() => {
    if (!token || !me) return;
    let stopped = false;
    const tick = async () => {
      if (processingRef.current || stopped) return;
      processingRef.current = true;
      try {
        const res = await api.pollSignals({ token, afterId: lastSignalIdRef.current });
        for (const sig of res.signals) {
          lastSignalIdRef.current = Math.max(lastSignalIdRef.current, sig.id);
          const current = callRef.current;
          if (sig.type === "invite") {
            if (current.phase === "idle") {
              setCall({
                phase: "ringing-in",
                callId: sig.call_id,
                peerId: sig.from_user_id,
                peerName: sig.from_name,
                startedAt: null,
                message: null,
                muted: false,
              });
            }
          } else if (sig.type === "accept") {
            if (current.phase === "ringing-out" && current.callId === sig.call_id) {
              const pc = pcRef.current;
              if (pc) {
                const offer = await pc.createOffer();
                await pc.setLocalDescription(offer);
                await api.sendSignal({
                  token,
                  callId: sig.call_id,
                  toUserId: sig.from_user_id,
                  type: "offer",
                  payload: JSON.stringify(offer),
                });
                setCall({ ...current, phase: "connecting" });
              }
            }
          } else if (sig.type === "offer") {
            if (
              (current.phase === "connecting" || current.phase === "ringing-in") &&
              current.callId === sig.call_id &&
              sig.payload
            ) {
              const pc = ensurePc(sig.call_id, sig.from_user_id);
              await pc.setRemoteDescription(JSON.parse(sig.payload) as RTCSessionDescriptionInit);
              for (const cand of pendingIceRef.current) {
                await pc.addIceCandidate(cand).catch(() => undefined);
              }
              pendingIceRef.current = [];
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              await api.sendSignal({
                token,
                callId: sig.call_id,
                toUserId: sig.from_user_id,
                type: "answer",
                payload: JSON.stringify(answer),
              });
            }
          } else if (sig.type === "answer") {
            if (current.callId === sig.call_id && sig.payload) {
              const pc = pcRef.current;
              if (pc && pc.signalingState !== "stable") {
                await pc.setRemoteDescription(JSON.parse(sig.payload) as RTCSessionDescriptionInit);
                for (const cand of pendingIceRef.current) {
                  await pc.addIceCandidate(cand).catch(() => undefined);
                }
                pendingIceRef.current = [];
              }
            }
          } else if (sig.type === "ice") {
            if (current.callId === sig.call_id && sig.payload) {
              const cand = JSON.parse(sig.payload) as RTCIceCandidateInit;
              const pc = pcRef.current;
              if (pc && pc.remoteDescription) {
                await pc.addIceCandidate(cand).catch(() => undefined);
              } else {
                pendingIceRef.current.push(cand);
              }
            }
          } else if (sig.type === "hangup" || sig.type === "decline") {
            if (current.callId === sig.call_id && current.phase !== "idle") {
              cleanupCall(
                sig.type === "decline"
                  ? `رفض ${sig.from_name} المكالمة`
                  : `أنهى ${sig.from_name} المكالمة`,
              );
            }
          }
        }
      } catch {
        /* transient polling errors are ignored */
      } finally {
        processingRef.current = false;
      }
    };
    const interval = setInterval(() => void tick(), 1500);
    void tick();
    return () => {
      stopped = true;
      clearInterval(interval);
    };
  }, [token, me, ensurePc, cleanupCall]);

  // Call timer
  useEffect(() => {
    if (call.phase !== "active" || !call.startedAt) {
      setElapsed(0);
      return;
    }
    const interval = setInterval(
      () => setElapsed(Math.floor((Date.now() - (call.startedAt ?? Date.now())) / 1000)),
      1000,
    );
    return () => clearInterval(interval);
  }, [call.phase, call.startedAt]);

  // ---------- Render ----------

  if (token && (meQuery.isPending || meQuery.isError) && !me) {
    const sessionStuck = sessionSlow || meQuery.isError;
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
        <span aria-hidden className="text-5xl">🌐</span>
        {!sessionStuck ? (
          <>
            <div
              aria-hidden
              className="boot-spinner h-11 w-11 rounded-full border-4 border-[var(--border)] border-t-[var(--accent)]"
            />
            <p className="font-semibold" role="status">جارٍ فتح عالم الرقمية…</p>
            <p className="max-w-xs text-sm leading-6 text-[var(--dim)]">
              نتحقق من جلستك الآن — إذا كان الاتصال بطيئاً قد يستغرق هذا بضع ثوانٍ إضافية.
            </p>
          </>
        ) : (
          <>
            <p className="text-lg font-bold" role="alert">
              تأخر فتح الموقع أكثر من المعتاد
            </p>
            <p className="max-w-xs text-sm leading-6 text-[var(--dim)]">
              لم نتمكن من التحقق من جلستك — غالباً بسبب بطء الاتصال أو انقطاعه مؤقتاً.
              حسابك وبياناتك محفوظة، جرّب مرة أخرى.
            </p>
            <button
              type="button"
              onClick={() => {
                setSessionSlow(false);
                void meQuery.refetch();
              }}
              className="rounded-xl bg-[var(--accent)] px-6 py-3 font-bold text-[var(--accent-ink)]"
            >
              حاول مرة أخرى
            </button>
            <button
              type="button"
              onClick={() => {
                clearStoredToken();
                setToken(null);
                setMe(null);
              }}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 text-sm font-semibold text-[var(--dim)]"
            >
              الدخول كزائر بدون تسجيل
            </button>
          </>
        )}
      </div>
    );
  }

  if (!token || !me) {
    // Guest entry in progress (or it failed): a brief loading screen with
    // an explicit retry — never a registration/login wall.
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
        <span aria-hidden className="text-5xl">🌐</span>
        <h1 className="text-2xl font-bold">عالم الرقمية</h1>
        {!guestEntryFailed ? (
          <>
            <div
              aria-hidden
              className="boot-spinner h-11 w-11 rounded-full border-4 border-[var(--border)] border-t-[var(--accent)]"
            />
            <p className="font-semibold" role="status">جارٍ فتح المنصة…</p>
            <p className="max-w-xs text-sm leading-6 text-[var(--dim)]">
              الدخول مباشر وبدون تسجيل — لحظات وتكون داخل المنصة.
            </p>
          </>
        ) : (
          <>
            <p className="text-lg font-bold" role="alert">تعذّر فتح المنصة</p>
            <p className="max-w-xs text-sm leading-6 text-[var(--dim)]">
              غالباً بسبب بطء الاتصال أو انقطاعه مؤقتاً. جرّب مرة أخرى.
            </p>
            <button
              type="button"
              onClick={() => {
                setGuestEntryFailed(false);
                void enterAsGuest();
              }}
              className="rounded-xl bg-[var(--accent)] px-6 py-3 font-bold text-[var(--accent-ink)]"
            >
              حاول مرة أخرى
            </button>
          </>
        )}
      </div>
    );
  }

  const elapsedLabel = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;

  const visibleTabs = me.is_admin
    ? [...TABS.slice(0, -1), ADMIN_TAB, TABS[TABS.length - 1]!]
    : TABS;
  // If a stale "admin" tab selection survives a session change to a
  // non-admin account, fall back to the chat tab instead of a blank main.
  const activeTab: Tab = tab === "admin" && !me.is_admin ? "chat" : tab;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col px-4">
      <audio ref={remoteAudioRef} autoPlay aria-hidden className="hidden" />

      {/* Header */}
      <header className="sticky top-0 z-30 flex items-center gap-2 border-b border-[var(--border)] bg-[var(--bg)]/95 py-3 pt-safe backdrop-blur">
        <h1 className="flex items-center gap-2 text-lg font-bold">
          <span aria-hidden>🌐</span> عالم الرقمية
        </h1>
        <span className="hidden rounded-full bg-[var(--surface-2)] px-2.5 py-1 text-xs text-[var(--dim)] sm:inline">
          مفتوح ومجاني للجميع
        </span>
        {me.is_admin && (
          <button
            type="button"
            onClick={() => setTab("admin")}
            aria-current={tab === "admin" ? "page" : undefined}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-bold ${tab === "admin" ? "bg-[var(--amber)] text-black" : "border border-[var(--amber)] bg-[var(--surface)] text-[var(--amber)]"}`}
          >
            <span aria-hidden>🛠️</span>
            <span className="hidden sm:inline">لوحة الإدارة</span>
            <span className="sm:hidden">الإدارة</span>
          </button>
        )}
        {me.is_guest && (
          <button
            type="button"
            onClick={() => setShowOwnerLogin(true)}
            className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--dim)]"
          >
            دخول المالك
          </button>
        )}
        <div className="flex-1" />
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setShowNotifications((s) => !s);
              if (!showNotifications && unread > 0) markRead.mutate();
            }}
            aria-label={`الإشعارات${unread > 0 ? ` — ${unread} غير مقروءة` : ""}`}
            aria-expanded={showNotifications}
            className="relative flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface)] text-lg"
          >
            🔔
            {unread > 0 && (
              <span className="absolute -top-0.5 -left-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--danger)] px-1 text-[11px] font-bold text-white">
                {unread}
              </span>
            )}
          </button>
          {showNotifications && (
            <div className="absolute left-0 top-12 z-40 max-h-96 w-80 max-w-[85vw] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-2xl">
              <h2 className="px-2 py-1 font-bold">الإشعارات</h2>
              {(notifications.data?.notifications ?? []).length === 0 && (
                <p className="px-2 py-3 text-sm text-[var(--dim)]">لا إشعارات بعد.</p>
              )}
              {(notifications.data?.notifications ?? []).map((n) => (
                <div
                  key={n.id}
                  className={`rounded-xl px-2.5 py-2 ${n.is_read ? "" : "bg-[var(--surface-2)]"}`}
                >
                  <p className="text-sm font-bold">
                    {n.kind === "call" ? "📞 " : n.kind === "plan" ? "💎 " : "📎 "}
                    {n.title}
                  </p>
                  {n.body && <p className="text-sm text-[var(--dim)]">{n.body}</p>}
                  <p className="text-[11px] text-[var(--dim)]">{formatTime(n.created_at)}</p>
                </div>
              ))}
            </div>
          )}
        </div>
        <span className="hidden max-w-32 truncate text-sm text-[var(--dim)] sm:inline">{me.name}</span>
      </header>

      {/* Toasts */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed inset-x-4 top-16 z-50 mx-auto max-w-md space-y-2">
          {toasts.map((n) => (
            <div
              key={n.id}
              className="toast-in pointer-events-auto rounded-2xl border border-[var(--accent)] bg-[var(--surface-2)] px-4 py-3 shadow-2xl"
              role="status"
            >
              <p className="font-bold">
                {n.kind === "call" ? "📞 " : n.kind === "plan" ? "💎 " : "📎 "}
                {n.title}
              </p>
              {n.body && <p className="text-sm text-[var(--dim)]">{n.body}</p>}
            </div>
          ))}
        </div>
      )}

      {/* Desktop tabs */}
      <nav aria-label="أقسام المنصة" className="mt-3 hidden flex-wrap gap-1.5 md:flex">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            aria-current={activeTab === t.id ? "page" : undefined}
            className={`rounded-full px-4 py-2 text-sm font-semibold ${t.id === "admin" ? (activeTab === t.id ? "bg-[var(--amber)] text-black" : "border border-[var(--amber)] bg-[var(--surface)] text-[var(--amber)]") : activeTab === t.id ? "bg-[var(--accent)] text-[var(--accent-ink)]" : "bg-[var(--surface)] text-[var(--dim)] border border-[var(--border)]"}`}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </nav>

      {/* Main */}
      <main className="flex min-h-0 flex-1 flex-col py-4 pb-24 md:pb-6">
        {activeTab === "chat" && (
          <ChatTab
            token={token}
            seedText={seedText}
            onSeedConsumed={() => setSeedText(null)}
          />
        )}
        {activeTab === "studio" && (
          <StudioTab
            token={token}
            onUseChatPrompt={(text) => {
              setSeedText(text);
              setTab("chat");
            }}
          />
        )}
        {activeTab === "tools" && <ToolsTab token={token} />}
        {activeTab === "members" && (
          <MembersTab
            token={token}
            onCall={(peer) => void startCall(peer)}
            callBusy={call.phase !== "idle"}
          />
        )}
        {activeTab === "calls" && (
          <CallsTab
            token={token}
            onCall={(peer) => void startCall(peer)}
            callBusy={call.phase !== "idle"}
          />
        )}
        {activeTab === "rooms" && <RoomsTab token={token} />}
        {activeTab === "sites" && <SitesTab token={token} />}
        {activeTab === "account" && (
          <AccountTab
            token={token}
            me={me}
            onLogout={() => logout.mutate()}
            onUserRefresh={() => void meQuery.refetch()}
            onOpenAdmin={() => setTab("admin")}
            onOwnerLogin={() => setShowOwnerLogin(true)}
          />
        )}
        {activeTab === "admin" && me.is_admin && (
          <AdminTab token={token} onBack={() => setTab("chat")} />
        )}
      </main>

      {/* Mobile bottom nav */}
      <nav
        aria-label="أقسام المنصة"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)]/97 pb-safe backdrop-blur md:hidden"
      >
        <div className={`mx-auto grid max-w-5xl ${me.is_admin ? "grid-cols-9" : "grid-cols-8"}`}>
          {visibleTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              aria-current={activeTab === t.id ? "page" : undefined}
              className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-semibold ${activeTab === t.id ? (t.id === "admin" ? "text-[var(--amber)]" : "text-[var(--accent)]") : t.id === "admin" ? "text-[var(--amber)]" : "text-[var(--dim)]"}`}
            >
              <span className="text-lg" aria-hidden>{t.icon}</span>
              {t.label}
            </button>
          ))}
        </div>
      </nav>

      {/* Owner login overlay — discreet, optional, never a wall */}
      {showOwnerLogin && (
        <div
          role="dialog"
          aria-label="دخول المالك"
          className="fixed inset-0 z-50 overflow-y-auto bg-[var(--bg)]"
        >
          <button
            type="button"
            onClick={() => setShowOwnerLogin(false)}
            className="fixed left-4 top-4 z-10 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-semibold"
          >
            ✕ رجوع للمنصة
          </button>
          <Auth
            onAuthed={(t, user) => {
              setToken(t);
              setMe(user);
              setShowOwnerLogin(false);
              void queryClient.invalidateQueries();
            }}
          />
        </div>
      )}

      {/* Call overlay */}
      {call.phase !== "idle" && (
        <div
          role="dialog"
          aria-label="المكالمة الصوتية"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
        >
          <div className="w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
            <span
              aria-hidden
              className={`mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-[var(--surface-2)] text-3xl font-bold text-[var(--accent)] ${call.phase === "ringing-in" || call.phase === "ringing-out" ? "call-pulse" : ""}`}
            >
              {call.peerName.slice(0, 1) || "📞"}
            </span>
            <h2 className="mt-3 text-lg font-bold">{call.peerName}</h2>
            <p className="mt-1 text-sm text-[var(--dim)]" role="status">
              {call.phase === "ringing-out" && "جارٍ الاتصال… بانتظار الرد"}
              {call.phase === "ringing-in" && "مكالمة صوتية واردة"}
              {call.phase === "connecting" && "جارٍ إنشاء الاتصال الصوتي…"}
              {call.phase === "active" && `المكالمة جارية • ${elapsedLabel}`}
              {call.phase === "ended" && (call.message ?? "انتهت المكالمة")}
            </p>

            {call.phase === "ringing-in" && (
              <div className="mt-5 grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => void acceptCall()}
                  className="rounded-2xl bg-emerald-500 px-4 py-3 font-bold text-white"
                >
                  📞 قبول
                </button>
                <button
                  type="button"
                  onClick={() => endCall("decline")}
                  className="rounded-2xl bg-[var(--danger)] px-4 py-3 font-bold text-white"
                >
                  رفض
                </button>
              </div>
            )}
            {(call.phase === "ringing-out" || call.phase === "connecting" || call.phase === "active") && (
              <div className="mt-5 flex items-center justify-center gap-3">
                {call.phase === "active" && (
                  <button
                    type="button"
                    onClick={toggleMute}
                    aria-pressed={call.muted}
                    className={`rounded-full px-4 py-3 font-bold ${call.muted ? "bg-[var(--amber)] text-black" : "bg-[var(--surface-2)]"}`}
                  >
                    {call.muted ? "🔇 مكتوم" : "🎙️ كتم"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => endCall("hangup")}
                  className="rounded-full bg-[var(--danger)] px-6 py-3 font-bold text-white"
                >
                  إنهاء المكالمة
                </button>
              </div>
            )}
            {call.phase === "active" && (
              <p className="mt-3 text-xs leading-5 text-[var(--dim)]">
                الصوت ينتقل مباشرة بين جهازيكما (اتصال نظير-لنظير) دون أي خادم
                خارجي — لا يُسجَّل ولا يُحفظ.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
