// Standalone RPC client (replaces the Muse platform SDK client).
// Every action is a POST to /api/actions { action, args }.
// The server answers { result } on success or { error } with HTTP 400.

export type ApiResponse<_T, _K> = any;
export type ApiRequest<_T, _K> = any;

type ActionFn = (args?: Record<string, unknown>) => Promise<any>;

async function callAction(action: string, args: Record<string, unknown> = {}): Promise<any> {
  const res = await fetch("/api/actions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, args }),
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    throw new Error(`تعذّر الاتصال بالخادم (HTTP ${res.status})`);
  }
  if (!res.ok || data?.error) {
    throw new Error(data?.error || `خطأ من الخادم (HTTP ${res.status})`);
  }
  return data.result;
}

export const api: Record<string, ActionFn> = new Proxy(
  {},
  {
    get: (_target, action: string) => (args: Record<string, unknown> = {}) =>
      callAction(action, args),
  },
);
