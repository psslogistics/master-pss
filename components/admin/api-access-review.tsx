"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getPssActor, pssApi } from "@/lib/pss-api";
import { createClient } from "@/lib/supabase/client";

type Row={id:string;client_id:string;name:string;purpose:string;status:string;scopes:string[];decision_note:string|null;claim_by:string|null;key_expires_at:string|null};
type Client={id:string;name:string;code?:string};
const btn="rounded-md border px-3 py-2 text-xs font-semibold disabled:opacity-50";

export default function ApiAccessReview({clients}:{clients:Client[]}){
  const [rows,setRows]=useState<Row[]>([]),[status,setStatus]=useState("pending"),[client,setClient]=useState(""),[message,setMessage]=useState(""),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
  const [decision,setDecision]=useState<{row:Row;action:"approve"|"reject"}|null>(null),[note,setNote]=useState("");
  const actor=useRef(""),generation=useRef(0),locked=useRef(false),live=useRef(false);
  const invalidate=useCallback(()=>{++generation.current;actor.current="";},[]);
  const load=useCallback(async()=>{
    const version=++generation.current;setLoading(true);setMessage("");setDecision(null);setRows([]);actor.current="";
    try{
      const user=await getPssActor();
      if(!live.current||version!==generation.current)return;
      actor.current=user;
      const params=new URLSearchParams();if(status)params.set("status",status);if(client)params.set("client_id",client);
      const result=await pssApi<{data:Row[]}>("/v1/api-access-requests?"+params,{expectedActor:user,cache:"no-store"});
      if(live.current&&version===generation.current){actor.current=user;setRows(result.data??[]);setDecision(null);}
    }catch(e){if(live.current&&version===generation.current){actor.current="";setRows([]);setMessage(e instanceof Error?e.message:"Unable to load API access requests.");}}
    finally{if(live.current&&version===generation.current)setLoading(false);}
  },[status,client]);
  useEffect(()=>{live.current=true;let active=true;queueMicrotask(()=>{if(active)void load();});const {data}=createClient().auth.onAuthStateChange((_event,session)=>{const user=session?.user?.id??"";queueMicrotask(()=>{if(!active||!live.current||user===actor.current)return;++generation.current;actor.current="";setRows([]);setDecision(null);setNote("");if(user)void load();else setLoading(false);});});return()=>{active=false;live.current=false;invalidate();data.subscription.unsubscribe();};},[load,invalidate]);

  async function review(){
    if(!decision||!actor.current||locked.current)return;
    locked.current=true;setBusy(true);setMessage("");const current=decision;const user=actor.current,version=generation.current;
    try{
      await pssApi("/v1/api-access-requests/review",{method:"POST",expectedActor:user,headers:{"Content-Type":"application/json"},body:JSON.stringify({request_id:current.row.id,decision:current.action,note:note.trim()})});
      if(live.current&&generation.current===version&&actor.current===user){setDecision(null);setNote("");await load();if(live.current&&actor.current===user)setMessage(current.action==="approve"?"Approved. The requesting client can claim once; no API key has been issued yet.":"Request rejected.");}
    }catch(e){if(live.current&&generation.current===version&&actor.current===user)setMessage(e instanceof Error?e.message:"Review failed. Refresh before retrying.");}
    finally{locked.current=false;if(live.current)setBusy(false);}
  }

  const label=(id:string)=>{const info=clients.find(c=>c.id===id);return info?info.name+(info.code?" · "+info.code:""):id;};
  return <section aria-label="Client API access requests" className="space-y-3 rounded-xl border border-border bg-card p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-base font-semibold">Client API access requests</h2><p className="text-xs text-muted-foreground">Review the exact requested scopes. Approval requires an active, KYC-approved account, and only the requesting member can claim once.</p></div><button type="button" className={btn} disabled={loading||busy} onClick={()=>void load()}>Refresh requests</button></div>
    <div className="flex flex-wrap gap-2 text-xs"><label>Status <select value={status} onChange={e=>setStatus(e.target.value)} disabled={busy} className="rounded-md border bg-background p-2"><option value="">All statuses</option>{["pending","approved","claimed","rejected","cancelled","expired"].map(s=><option key={s}>{s}</option>)}</select></label><label>Client <select value={client} onChange={e=>setClient(e.target.value)} disabled={busy} className="max-w-64 rounded-md border bg-background p-2"><option value="">All clients</option>{clients.map(c=><option key={c.id} value={c.id}>{label(c.id)}</option>)}</select></label></div>
    {message&&<p role="status" className="break-words rounded-md bg-muted p-3 text-xs">{message}</p>}
    {loading?<p role="status" className="text-xs">Loading requests...</p>:!rows.length?<p className="text-xs text-muted-foreground">No matching requests.</p>:<div className="space-y-2">{rows.map(row=><article className="space-y-2 rounded-lg border border-border p-3 text-xs" key={row.id}><div className="flex flex-wrap justify-between gap-2"><strong>{row.name} · {label(row.client_id)}</strong><span className="capitalize">{row.status}</span></div><p className="break-words">{row.purpose}</p><p className="break-words text-muted-foreground">Requested: {row.scopes.join(", ")}</p>{row.decision_note&&<p className="break-words">Decision: {row.decision_note}</p>}{(row.status==="pending"||row.status==="approved")&&<div className="flex flex-wrap gap-2">{row.status==="pending"&&<button type="button" className={btn} disabled={busy} onClick={()=>{setDecision({row,action:"approve"});setNote("");}}>Review approval</button>}<button type="button" className={btn} disabled={busy} onClick={()=>{setDecision({row,action:"reject"});setNote("");}}>{row.status==="approved"?"Withdraw approval":"Reject request"}</button></div>}</article>)}</div>}
    {decision&&<form className="space-y-2 rounded-md border border-primary p-3 text-xs" onSubmit={e=>{e.preventDefault();void review();}}><strong>{decision.action==="approve"?"Approve":"Reject"} {decision.row.name} for {label(decision.row.client_id)}</strong><p>Scopes: {decision.row.scopes.join(", ")}</p>{decision.action==="approve"&&<p>Authorizes a live API key with these permissions. Claim window: seven days; expiry: 90 days from approval.</p>}<label className="block">Decision note {decision.action==="reject"?"(required)":"(optional)"}<textarea value={note} onChange={e=>setNote(e.target.value)} required={decision.action==="reject"} maxLength={500} disabled={busy} className="mt-1 w-full rounded-md border bg-background p-2"/></label><div className="flex gap-2"><button type="submit" className={btn+" bg-primary text-primary-foreground"} disabled={busy||(decision.action==="reject"&&!note.trim())}>Confirm {decision.action}</button><button type="button" className={btn} disabled={busy} onClick={()=>setDecision(null)}>Cancel</button></div></form>}
  </section>;
}
