import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient } from "@/lib/supabase/server";

export const RECOVERY_COOKIE = "pss_master_password_recovery";
export const RECOVERY_TTL = 600;
type Purpose = "recovery" | "required-submit" | "recovery-submit";
export type PasswordIdentity = { userId: string; sessionId: string };
type Actor = PasswordIdentity & { accessToken: string; mustChangePassword: boolean };

function signature(identity: PasswordIdentity, purpose: Purpose, expiry: number, key: string) {
  return createHmac("sha256", key).update(JSON.stringify(["pss-master-password-context-v1", purpose, identity.userId, identity.sessionId, expiry])).digest("base64url");
}
function signingKey() { return process.env.SUPABASE_SERVICE_ROLE_KEY; }
export function signPasswordContext(identity: PasswordIdentity, purpose: Purpose, now = Date.now()) {
  const key = signingKey();
  if (!key || !identity.userId || !identity.sessionId) throw new Error("Password recovery is temporarily unavailable.");
  const expiry = Math.floor(now / 1000) + RECOVERY_TTL;
  return `${expiry}.${signature(identity, purpose, expiry, key)}`;
}
export function validPasswordContext(token: unknown, identity: PasswordIdentity, purpose: Purpose, now = Date.now()) {
  const key = signingKey();
  if (!key || !identity.userId || !identity.sessionId || typeof token !== "string") return false;
  const match = /^(\d{10,13})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return false;
  const expiry = Number(match[1]), current = Math.floor(now / 1000);
  if (!Number.isSafeInteger(expiry) || expiry <= current || expiry > current + RECOVERY_TTL) return false;
  const expected = Buffer.from(signature(identity, purpose, expiry, key), "utf8");
  const actual = Buffer.from(match[2], "utf8");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
export const recoveryCookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, maxAge: RECOVERY_TTL, path: "/" };

type AuthClient = Awaited<ReturnType<typeof createClient>>;
/** Cookie session supplies only a transport token. Verify the token online and
 * its signed claims, then require the same active system Super Admin profile. */
export async function verifiedPasswordActor(supabase: AuthClient, token?: string, expectedUserId?: string): Promise<Actor | null> {
  const accessToken = token ?? (await supabase.auth.getSession()).data.session?.access_token;
  if (!accessToken) return null;
  const userResult = await supabase.auth.getUser(accessToken);
  const user = userResult.data.user;
  if (userResult.error || !user?.id || (expectedUserId !== undefined && user.id !== expectedUserId)) return null;
  const claimsResult = await supabase.auth.getClaims(accessToken);
  const claims = claimsResult.data?.claims;
  const sessionId = claims?.session_id;
  if (claimsResult.error || claims?.sub !== user.id || typeof sessionId !== "string" || !sessionId) return null;
  const [{data:profile,error:profileError},{data:context,error:contextError}] = await Promise.all([
    supabase.from("profiles").select("id,status,must_change_password").eq("id",user.id).maybeSingle(),
    supabase.rpc("get_auth_context"),
  ]);
  if (profileError || contextError) throw new Error("Unable to verify the current account.");
  if (profile?.id !== user.id || profile.status !== "active" || typeof profile.must_change_password !== "boolean" ||
      context?.user_id !== user.id || context.audience !== "employee" || !Array.isArray(context.roles) ||
      !context.roles.some((role: {role_code?: string})=>role.role_code==="super_admin")) return null;
  return {userId:user.id, sessionId, accessToken, mustChangePassword:profile.must_change_password};
}
export function validOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return typeof origin === "string" && origin === new URL(request.url).origin;
}
export function validNewPassword(password: unknown): password is string {
  return typeof password === "string" && password.length >= 8 && password.length <= 128;
}
export function workerPasswordChangeAck(value: unknown, actorId: string) {
  const result = value as {ok?: unknown;password_changed?: unknown;setup_complete?: unknown;user_id?: unknown} | null;
  return result?.ok===true && result.password_changed===true && result.setup_complete===true && result.user_id===actorId;
}
