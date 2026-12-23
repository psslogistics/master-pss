/** A successful HTTP status alone is never evidence that an access mutation ran. */
export async function readAdminAction(response: Response): Promise<Record<string, unknown>> {
  if (response.redirected || response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400) || response.status === 401)
    throw new Error("Your Super Admin session is no longer authorized. Sign in again before changing access.");
  if (!(response.headers.get("content-type") ?? "").toLowerCase().includes("application/json"))
    throw new Error("The access service did not return a confirmed result. Refresh before retrying.");
  const raw = await response.json().catch(() => null);
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new Error("The access service returned an invalid result. Refresh before retrying.");
  const result = raw as Record<string, unknown>;
  if (!response.ok || result.error)
    throw new Error(typeof result.error === "string" ? result.error : "Access action was denied or could not be confirmed.");
  return result;
}
export async function confirmAdminAction(response: Response, expected: Record<string, unknown>) {
  const result = await readAdminAction(response);
  if (result.ok !== true || !Object.entries(expected).every(([key, value]) => result[key] === value))
    throw new Error("The access service did not confirm the exact requested change. Refresh before retrying.");
  return result;
}
