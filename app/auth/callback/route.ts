import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {RECOVERY_COOKIE,recoveryCookieOptions,signPasswordContext,verifiedPasswordActor} from "@/lib/auth/password-recovery";

function safeNextPath(value: string | null) {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/dashboard";
  try {
    const candidate = new URL(value, "https://pss-logistics.invalid");
    return candidate.origin === "https://pss-logistics.invalid" ? `${candidate.pathname}${candidate.search}${candidate.hash}` : "/dashboard";
  } catch { return "/dashboard"; }
}
function privateRedirect(destination: URL) {
  const response = NextResponse.redirect(destination);
  response.headers.set("Cache-Control", "private, no-cache, no-store, must-revalidate, max-age=0");
  response.headers.set("Expires", "0");
  response.headers.set("Pragma", "no-cache");
  return response;
}

export async function GET(request: Request) {
  const url=new URL(request.url),code=url.searchParams.get("code"),flowId=url.searchParams.get("sb_flow_id"),next=safeNextPath(url.searchParams.get("next"));
  const recovery=next==="/reset-password";
  const fail=()=>{const r=privateRedirect(new URL("/login?error=reset-link-required",url.origin));r.cookies.set(RECOVERY_COOKIE,"",{...recoveryCookieOptions,maxAge:0});return r;};
  if (!code) return recovery?fail():privateRedirect(new URL(next,url.origin));
  try {
    const supabase=await createClient();
    const {data,error}=await supabase.auth.exchangeCodeForSession(code,flowId!==null?{flowId}:undefined);
    if(error||!data.session||!data.user)return fail();
    if(recovery) {
      // The URL's 'next' alone never creates a recovery context. Require the
      // successful PKCE verifier exchange for recovery and the exact verified
      // account + session. The marker is host-only, signed and short-lived.
      // Installed auth-js returns redirectType from the PKCE exchange even
      // though this SDK public response type omits the field. Missing fails closed.
      if((data as typeof data & {redirectType?:unknown}).redirectType!=="recovery")return fail();
      const actor=await verifiedPasswordActor(supabase,data.session.access_token,data.user.id);
      if(!actor)return fail();
      const response=privateRedirect(new URL(next,url.origin));
      response.cookies.set(RECOVERY_COOKIE,signPasswordContext(actor,"recovery"),recoveryCookieOptions);
      return response;
    }
    const response=privateRedirect(new URL(next,url.origin));
    response.cookies.set(RECOVERY_COOKIE,"",{...recoveryCookieOptions,maxAge:0});
    return response;
  }catch{return fail();}
}
