import { createClient } from "@/lib/supabase/client";

const GET_CACHE_TTL_MS = 15_000;
const SESSION_CACHE_TTL_MS = 60_000;
const STALE_SESSION_CACHE_TTL_MS = 120_000;
const MAX_SESSION_CACHE_BYTES = 1_500_000;
const getCache = new Map<string, { expiresAt: number; value: unknown }>();
const getInFlight = new Map<string, Promise<unknown>>();
let authExpiryInFlight: Promise<void> | null = null;
const expireAuthSession = () => {
  if (authExpiryInFlight) return authExpiryInFlight;
  authExpiryInFlight = (async () => {
    getCache.clear();
    getInFlight.clear();
    try { await createClient().auth.signOut({ scope: "local" }); } catch { /* the local session may already be invalid */ }
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("pss-auth-expired"));
  })().finally(() => { authExpiryInFlight = null; });
  return authExpiryInFlight;
};
let sessionInFlight: ReturnType<ReturnType<typeof createClient>["auth"]["getSession"]> | null = null;
const isSessionCachedRead = (path: string) => path.startsWith("/v1/dashboard/summary") || path === "/v1/provider-capabilities" || path === "/v1/provider-account-policies" || path === "/v1/master-records?kind=crm";
const sessionKey = (userId: string, path: string) => `pss-api:${userId}:${path}`;

export class PssApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {super(message);this.name="PssApiError";}
}

export async function pssApi<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!sessionInFlight) {
    sessionInFlight = createClient().auth.getSession().finally(() => { sessionInFlight = null; });
  }
  const { data: { session } } = await sessionInFlight;
  if (!session?.access_token) { await expireAuthSession(); throw new Error("Your session has expired. Please sign in again."); }
  const base = process.env.NEXT_PUBLIC_PSS_API_URL;
  if (!base) throw new Error("PSS API is not configured.");
  const mutating = ["POST", "PUT", "PATCH", "DELETE"].includes((init.method ?? "GET").toUpperCase());
  const idempotencyKey = mutating ? crypto.randomUUID() : null;
  const cacheRead = !mutating && init.cache !== "no-store";
  const cacheKey = `${session.user.id}:${path}`;
  let staleValue: T | undefined;
  if (cacheRead) {
    const cached = getCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value as T;
    if (isSessionCachedRead(path)) {
      try {
        const stored = JSON.parse(sessionStorage.getItem(sessionKey(session.user.id, path)) ?? "null") as { expiresAt?: number; value?: T } | null;
        if (stored?.expiresAt && stored.expiresAt > Date.now() && stored.value !== undefined) {
          getCache.set(cacheKey, { expiresAt: stored.expiresAt, value: stored.value });
          return stored.value;
        }
        if (stored?.expiresAt && stored.value !== undefined && Date.now() - stored.expiresAt <= STALE_SESSION_CACHE_TTL_MS) staleValue = stored.value;
      } catch { /* session storage is an optional acceleration layer */ }
    }
    const pending = getInFlight.get(cacheKey);
    if (pending) return pending as Promise<T>;
  }
  const request = (async () => {
  const controller = new AbortController();
  const longMutation = mutating && ["/v1/shipments","/v1/pickups"].includes(path);
  const timeout = window.setTimeout(() => controller.abort(), longMutation ? 90000 : 12000);
  try {
    const rawBody = init.body instanceof Blob || init.body instanceof FormData || init.body instanceof ArrayBuffer;
    let response = await fetch(`${base.replace(/\/$/, "")}${path}`, { ...init, signal: controller.signal, headers: { Authorization: `Bearer ${session.access_token}`, ...(init.body && !rawBody ? { "content-type": "application/json" } : {}), ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}), ...init.headers } });
    if (response.status === 401) {
      const refreshed = await createClient().auth.refreshSession();
      const refreshedToken = refreshed.data.session?.access_token;
      if (refreshedToken) response = await fetch(`${base.replace(/\/$/, "")}${path}`, { ...init, signal: controller.signal, headers: { Authorization: `Bearer ${refreshedToken}`, ...(init.body && !rawBody ? { "content-type": "application/json" } : {}), ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}), ...init.headers } });
      else { await expireAuthSession(); throw new Error("Your session has expired. Please sign in again."); }
    }
    const body = await response.json().catch(() => ({})) as T & { error?: { message?: string; code?: string; user_safe_message?: string } };
    if (response.status === 401) { await expireAuthSession(); throw new Error("Your session has expired. Please sign in again."); }
    if (!response.ok) throw new PssApiError(body.error?.user_safe_message ?? body.error?.message ?? "The PSS API request failed.",response.status,body.error?.code);
    if (cacheRead) {
      const expiresAt = Date.now() + GET_CACHE_TTL_MS;
      getCache.set(cacheKey, { expiresAt, value: body });
      if (isSessionCachedRead(path)) {
        try { const serialized = JSON.stringify({ expiresAt: Date.now() + SESSION_CACHE_TTL_MS, value: body }); if (serialized.length <= MAX_SESSION_CACHE_BYTES) sessionStorage.setItem(sessionKey(session.user.id, path), serialized); } catch { /* ignore quota or privacy-mode failures */ }
      }
    } else { getCache.clear(); }
    return body;
  } catch (caught) {
    if (caught instanceof DOMException && caught.name === "AbortError") throw new Error("The production API timed out. Check the Worker deployment and try again.");
    throw caught;
  } finally { window.clearTimeout(timeout); }
  })();
  if (cacheRead) {
    getInFlight.set(cacheKey, request);
    void request.finally(() => getInFlight.delete(cacheKey)).catch(() => undefined);
  }
  if (staleValue !== undefined) {
    void request.catch(() => undefined);
    return staleValue;
  }
  return request;
}
