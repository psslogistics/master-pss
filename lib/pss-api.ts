import { createClient } from "@/lib/supabase/client";

const GET_CACHE_TTL_MS = 15_000;
const MAX_GET_CACHE_ENTRIES = 250;
const getCache = new Map<string, { expiresAt: number; value: unknown }>();
const getInFlight = new Map<string, Promise<unknown>>();
let cacheGeneration = 0;
let activeMutations = 0;
let authExpiryInFlight: Promise<void> | null = null;

// A response started before an attempted write must not refill the cache,
// and a previous request's finally handler must not remove a newer request.
function invalidateReads() {
  cacheGeneration++;
  getCache.clear();
  getInFlight.clear();
}
function clearLegacySessionCache() {
  // Remove only this application's obsolete persisted responses; never touch
  // Supabase session material or another application's storage.
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith("pss-api:")) sessionStorage.removeItem(key);
    }
  } catch { /* private mode / SSR */ }
}
let legacyCacheCleared = false;
const expireAuthSession = () => {
  if (authExpiryInFlight) return authExpiryInFlight;
  authExpiryInFlight = (async () => {
    invalidateReads();
    clearLegacySessionCache();
    try { await createClient().auth.signOut({ scope: "local" }); } catch { /* the local session may already be invalid */ }
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("pss-auth-expired"));
  })().finally(() => { authExpiryInFlight = null; });
  return authExpiryInFlight;
};
let sessionInFlight: ReturnType<ReturnType<typeof createClient>["auth"]["getSession"]> | null = null;
async function currentSession() {
  if (!sessionInFlight) {
    const pending = createClient().auth.getSession();
    sessionInFlight = pending;
    void pending.finally(() => { if (sessionInFlight === pending) sessionInFlight = null; }).catch(() => undefined);
  }
  const { data: { session } } = await sessionInFlight;
  if (!session?.access_token || !session.user?.id) { await expireAuthSession(); throw new Error("Your session has expired. Please sign in again."); }
  return session;
}
/** Pin an operator's in-progress action to this exact authenticated account. */
export async function getPssActor() {
  return (await currentSession()).user.id;
}
export class PssApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) { super(message); this.name = "PssApiError"; }
}
type PssRequestInit = RequestInit & { expectedActor?: string };

export async function pssApi<T>(path: string, init: PssRequestInit = {}): Promise<T> {
  const { expectedActor, ...requestInit } = init;
  const callerSignal = requestInit.signal;
  callerSignal?.throwIfAborted();
  const session = await currentSession();
  callerSignal?.throwIfAborted();
  const actor = session.user.id;
  if (expectedActor !== undefined && expectedActor !== actor) {
    invalidateReads();
    throw new Error("The signed-in account changed. Refresh before continuing; this request was not sent.");
  }
  if (!legacyCacheCleared) { clearLegacySessionCache(); legacyCacheCleared = true; }
  const base = process.env.NEXT_PUBLIC_PSS_API_URL;
  if (!base) throw new Error("PSS API is not configured.");
  const method = (requestInit.method ?? "GET").toUpperCase();
  const mutating = !["GET", "HEAD"].includes(method);
  const cacheRead = method === "GET" && requestInit.cache !== "no-store" && !requestInit.headers && !callerSignal && !activeMutations;
  const cacheKey = JSON.stringify([actor, path]);
  if (cacheRead) {
    const cached = getCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value as T;
    if (cached) getCache.delete(cacheKey);
    const pending = getInFlight.get(cacheKey);
    if (pending) return pending as Promise<T>;
  }
  if (mutating) { activeMutations++; invalidateReads(); }
  const generation = cacheGeneration;
  const request = (async () => {
    const controller = new AbortController();
    const abortFromCaller = () => controller.abort(callerSignal?.reason);
    callerSignal?.addEventListener("abort", abortFromCaller, { once: true });
    if (callerSignal?.aborted) abortFromCaller();
    const longMutation = mutating && ["/v1/shipments", "/v1/pickups"].includes(path);
    const timeout = window.setTimeout(() => controller.abort(), longMutation ? 90000 : 12000);
    try {
      const rawBody = requestInit.body instanceof Blob || requestInit.body instanceof FormData || requestInit.body instanceof ArrayBuffer;
      const headers = new Headers(requestInit.headers);
      if (requestInit.body && !rawBody && !headers.has("content-type")) headers.set("content-type", "application/json");
      if (mutating && !headers.has("Idempotency-Key")) headers.set("Idempotency-Key", crypto.randomUUID());
      const send = (token: string) => {
        controller.signal.throwIfAborted();
        const scopedHeaders = new Headers(headers);
        scopedHeaders.set("Authorization", `Bearer ${token}`);
        return fetch(`${base.replace(/\/$/, "")}${path}`, { ...requestInit, cache: "no-store", redirect: "error", signal: controller.signal, headers: scopedHeaders });
      };
      let response = await send(session.access_token);
      if (response.status === 401) {
        controller.signal.throwIfAborted();
        const refreshed = await createClient().auth.refreshSession();
        const newSession = refreshed.data.session;
        if (newSession?.access_token && newSession.user?.id !== actor) {
          invalidateReads();
          throw new Error("The signed-in account changed. The original operation was not replayed.");
        }
        if (newSession?.access_token) response = await send(newSession.access_token);
        else { await expireAuthSession(); throw new Error("Your session has expired. Please sign in again."); }
      }
      const body = await response.json().catch(() => null) as (T & { ok?: boolean; error?: { message?: string; code?: string; user_safe_message?: string } }) | null;
      controller.signal.throwIfAborted();
      if (response.status === 401) { await expireAuthSession(); throw new Error("Your session has expired. Please sign in again."); }
      if (!response.ok) throw new PssApiError(body?.error?.user_safe_message ?? body?.error?.message ?? "The PSS API request failed.", response.status, body?.error?.code);
      if (!body || typeof body !== "object" || Array.isArray(body) || body.ok === false) throw new PssApiError("Invalid or unverified API response. Refresh and confirm the record before retrying.", 502, "UNVERIFIED_API_RESPONSE");
      if (cacheRead && generation === cacheGeneration && !activeMutations) {
        if (getCache.size >= MAX_GET_CACHE_ENTRIES) {
          const oldest = getCache.keys().next().value;
          if (oldest !== undefined) getCache.delete(oldest);
        }
        getCache.set(cacheKey, { expiresAt: Date.now() + GET_CACHE_TTL_MS, value: body });
      }
      return body;
    } catch (caught) {
      if (callerSignal?.aborted) throw callerSignal.reason;
      if (controller.signal.aborted) throw new Error(mutating ? "The production API timed out. Verify whether the request was saved before retrying." : "The production API timed out. Refresh and try again.");
      throw caught;
    } finally {
      window.clearTimeout(timeout);
      callerSignal?.removeEventListener("abort", abortFromCaller);
      // Uncertain response may still have committed. Always invalidate reads.
      if (mutating) { activeMutations--; invalidateReads(); }
    }
  })();
  if (cacheRead) {
    getInFlight.set(cacheKey, request);
    void request.finally(() => { if (getInFlight.get(cacheKey) === request) getInFlight.delete(cacheKey); }).catch(() => undefined);
  }
  return request;
}
