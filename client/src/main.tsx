import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const queryClient = new QueryClient();
import { Component, StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { clearStoredToken } from "./lib";
import "./theme.css";

const rootEl = document.querySelector<HTMLElement>("[data-generated-space-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

// Startup safety net: if anything throws while the app renders — a device
// or WebView quirk the audit browser does not reproduce — the user must
// land on a visible recovery screen with working actions, never on a
// silent black page. The boundary renders that screen; the inline boot
// watchdog in index.html covers failures even earlier than this.
class RootErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(): void {
    /* The recovery screen below is the user-facing surface. */
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        style={{
          minHeight: "100dvh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: "14px",
          background: "#070d1a",
          color: "#eef4fb",
          fontFamily: "'Segoe UI', system-ui, sans-serif",
          padding: "24px",
          textAlign: "center",
        }}
      >
        <div aria-hidden="true" style={{ fontSize: "44px" }}>
          🌐
        </div>
        <p style={{ margin: 0, fontSize: "19px", fontWeight: 700 }}>
          حدثت مشكلة أثناء فتح عالم الرقمية
        </p>
        <p
          style={{
            margin: 0,
            maxWidth: "340px",
            fontSize: "14px",
            lineHeight: 1.8,
            color: "#8fa3bf",
          }}
        >
          حسابك وبياناتك محفوظة ولم يضع شيء. جرّب إعادة التحميل، وإذا تكررت
          المشكلة امسح جلسة الدخول المحفوظة على هذا الجهاز وسجّل دخولك من جديد.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{
            border: 0,
            borderRadius: "12px",
            background: "#22d3ee",
            color: "#06222b",
            padding: "12px 22px",
            fontSize: "15px",
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          إعادة تحميل الصفحة
        </button>
        <button
          type="button"
          onClick={() => {
            clearStoredToken();
            window.location.reload();
          }}
          style={{
            border: "1px solid #1d2f47",
            borderRadius: "12px",
            background: "#0c1626",
            color: "#8fa3bf",
            padding: "10px 18px",
            fontSize: "14px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          مسح الجلسة المحفوظة وإعادة التحميل
        </button>
      </div>
    );
  }
}

// If you edit this file: keep `<QueryClientProvider client={queryClient}>`
// wrapping the app (every space shares the SDK's QueryClient), and keep
// BOTH the `hatch-space-root` class AND the `data-hatch-space-root`
// attribute on the outer div. The SDK styles select on
// `.hatch-space-root[data-hatch-space-root]` to apply mobile safe-area
// insets (notches, gesture bars, etc.), correct viewport sizing, and the
// hosting header/chrome offsets — dropping either breaks layout silently.
createRoot(rootEl).render(
  <RootErrorBoundary>
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <div className="hatch-space-root" data-hatch-space-root>
          <App />
        </div>
      </QueryClientProvider>
    </StrictMode>
  </RootErrorBoundary>,
);

// Tell the inline boot watchdog in index.html that the app bundle executed
// and React took over, so it never offers its reload fallback over a
// healthy app.
(window as unknown as { __alamBooted?: boolean }).__alamBooted = true;
