"use client";

import {FormEvent,useEffect,useRef,useState} from "react";
import {useRouter} from "next/navigation";
import AuthShell from "@/components/auth/auth-shell";

type Context={required:boolean;userId:string;token:string};
export default function ResetPasswordPage() {
  const router=useRouter();
  const [context,setContext]=useState<Context|null>(null);
  const [checking,setChecking]=useState(true);
  const [retry,setRetry]=useState(0);
  const [password,setPassword]=useState("");
  const [confirm,setConfirm]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  const [done,setDone]=useState(false);
  const [uncertain,setUncertain]=useState(false);
  const lock=useRef(false);
  useEffect(()=>{
    let active=true;
    const required=new URLSearchParams(window.location.search).get("required")==="1";
    void Promise.resolve().then(()=>{ if(active){setChecking(true);setContext(null);setError("");} });
    void fetch(`/api/auth/recovery-status${required?"?required=1":""}`,{cache:"no-store",redirect:"manual"})
      .then(async response=>{
        const value=await response.json().catch(()=>null);
        if(!active)return;
        if([401,403].includes(response.status)){router.replace("/login?error=reset-link-required");return;}
        if(!response.ok||value?.allowed!==true||typeof value.user_id!=="string"||!value.user_id||typeof value.contextToken!=="string"||!value.contextToken)throw new Error("Unable to verify the secure password form.");
        setContext({required,userId:value.user_id,token:value.contextToken});
      }).catch(e=>{if(active)setError(e instanceof Error?e.message:"Unable to verify the secure password form.");})
      .finally(()=>{if(active)setChecking(false)});
    return()=>{active=false};
  },[router,retry]);
  async function submit(e:FormEvent) {
    e.preventDefault();
    if(!context||lock.current||done||uncertain)return;
    setError("");
    if(password.length<8||password.length>128||password!==confirm){setError("Use 8–128 characters and matching passwords.");return;}
    lock.current=true;setBusy(true);
    try {
      const response=await fetch("/api/auth/reset-password",{method:"POST",cache:"no-store",redirect:"manual",headers:{"Content-Type":"application/json"},body:JSON.stringify({password,required:context.required,contextToken:context.token})});
      const result=await response.json().catch(()=>null);
      if(response.ok&&result?.ok===true&&result.password_changed===true&&result.setup_complete===true&&result.user_id===context.userId){
        setPassword("");setConfirm("");setDone(true);return;
      }
      if(!response.ok&&result?.ok===false&&result.password_changed===false){
        setError(typeof result.error==="string"?result.error:"Password change was rejected.");return;
      }
      setPassword("");setConfirm("");setUncertain(true);
      setError(!response.ok&&result?.password_changed===true&&(result?.user_id===undefined||result.user_id===context.userId)?"Password changed, but account setup is not confirmed. Sign in again using your new password.":"The result of your password change is uncertain. Sign in again or request a new reset link before retrying.");
    }catch{
      setPassword("");setConfirm("");setUncertain(true);setError("The result of your password change is uncertain. Sign in again or request a new reset link before retrying.");
    }finally{lock.current=false;setBusy(false);}
  }
  if(!context)return <AuthShell eyebrow="Account security" title="Verify your password change" description="Checking the secure password-change session…"><p className="text-sm text-[#526279]">Use your password-reset link or the required-password prompt after signing in.</p>{error&&<p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}{!checking&&error&&<button type="button" onClick={()=>setRetry(n=>n+1)} className="mt-3 min-h-11 rounded-lg px-2 text-sm font-semibold text-[#1d4ed8] underline">Retry verification</button>}</AuthShell>;
  return <AuthShell eyebrow="Account security" title="Set a new password" description={context.required?"Your account requires a password change before you can use the control center.":"Your secure recovery session is verified. Choose a strong password."}>
    <form onSubmit={submit} className="space-y-5">
      <label className="block text-xs font-semibold text-[#344259]">New password<input required minLength={8} maxLength={128} type="password" disabled={busy||done||uncertain} autoComplete="new-password" placeholder="8–128 characters" value={password} onChange={e=>setPassword(e.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dbe5f2] bg-[#f8fafc] px-3 text-sm outline-none focus:border-[#2563eb] focus:bg-white focus:ring-4 focus:ring-[#2563eb]/10"/></label>
      <label className="block text-xs font-semibold text-[#344259]">Confirm password<input required minLength={8} maxLength={128} type="password" disabled={busy||done||uncertain} autoComplete="new-password" placeholder="Repeat your password" value={confirm} onChange={e=>setConfirm(e.target.value)} className="mt-2 h-12 w-full rounded-xl border border-[#dbe5f2] bg-[#f8fafc] px-3 text-sm outline-none focus:border-[#2563eb] focus:bg-white focus:ring-4 focus:ring-[#2563eb]/10"/></label>
      {error&&<p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {done&&<p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">Password updated and account setup verified.</p>}
      {done||uncertain?<button type="button" onClick={()=>router.replace("/login")} className="h-12 w-full rounded-xl bg-[#2563eb] text-sm font-semibold text-white">Return to sign in</button>:<button disabled={busy||!password||!confirm} className="h-12 w-full rounded-xl bg-[#2563eb] text-sm font-semibold text-white shadow-lg shadow-[#2563eb]/20 disabled:opacity-60">{busy?"Updating password…":"Update password"}</button>}
    </form></AuthShell>;
}
