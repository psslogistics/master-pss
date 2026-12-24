import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import {RECOVERY_COOKIE,recoveryCookieOptions,validNewPassword,validOrigin,validPasswordContext,verifiedPasswordActor,workerPasswordChangeAck} from "@/lib/auth/password-recovery";

const noStore={"Cache-Control":"no-store"};
const fail=(status:number,message:string,password_changed:boolean|null=false)=>NextResponse.json({ok:false,password_changed,setup_complete:false,error:message},{status,headers:noStore});
export async function POST(request:Request) {
  let submitted=false;
  try {
    if (!validOrigin(request)) return fail(403,"Use the secure password form on this site.");
    const supabase=await createClient();
    const actor=await verifiedPasswordActor(supabase);
    if(!actor)return fail(401,"Your session has expired or is not authorized.");
    const body=await request.json().catch(()=>null) as {password?:unknown;required?:unknown;contextToken?:unknown}|null;
    if(!validNewPassword(body?.password) || typeof body?.required!=="boolean")return fail(400,"Use a password of 8–128 characters.");
    const required=body.required;
    if (!validPasswordContext(body.contextToken,actor,required?"required-submit":"recovery-submit"))return fail(403,"Your password form has expired or belongs to another session. Refresh before continuing.");
    if (required ? !actor.mustChangePassword : !validPasswordContext((await cookies()).get(RECOVERY_COOKIE)?.value,actor,"recovery"))return fail(403,"Use the current secure password-reset link or required-password form.");
    const configured=process.env.NEXT_PUBLIC_PSS_API_URL;
    if(!configured)return fail(503,"Password update is temporarily unavailable.");
    const endpoint=new URL(configured);
    if(endpoint.protocol!=="https:" && process.env.NODE_ENV==="production")return fail(503,"Password update is temporarily unavailable.");
    endpoint.pathname=endpoint.pathname.replace(/\/$/,"")+"/v1/auth/password-change";
    endpoint.search="";endpoint.hash="";
    submitted=true;
    const response=await fetch(endpoint,{method:"POST",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(30000),headers:{"content-type":"application/json",Authorization:`Bearer ${actor.accessToken}`},body:JSON.stringify({password:body.password,expected_user_id:actor.userId,expected_session_id:actor.sessionId,required})});
    const result=await response.json().catch(()=>null);
    if(!response.ok || !workerPasswordChangeAck(result,actor.userId)) {
      // A partial or ambiguous Auth response must not be silently retried; the
      // password itself may have changed even if the setup flag remains set.
      if(!response.ok && result?.password_changed===true && (result.user_id===undefined || result.user_id===actor.userId))return fail(409,"Password changed, but account setup could not be confirmed. Sign in again with the new password and follow the security prompt.",true);
      if(!response.ok && response.status>=400 && response.status<500 && result?.ok===false && (result?.password_changed===false || result?.password_changed===undefined)) {
        return fail(response.status,"Password change was rejected. Check the current sign-in and password requirements.");
      }
      return fail(503,"Unable to confirm the password outcome. Sign in again or request a new reset link before retrying.",null);
    }
    const done=NextResponse.json({ok:true,password_changed:true,setup_complete:true,user_id:actor.userId},{headers:noStore});
    done.cookies.set(RECOVERY_COOKIE,"",{...recoveryCookieOptions,maxAge:0});
    return done;
  } catch {
    return submitted ? fail(503,"Unable to confirm the password outcome. Sign in again or request a new reset link before retrying.",null) : fail(503,"Unable to verify the secure password form. Refresh before continuing.");
  }
}
