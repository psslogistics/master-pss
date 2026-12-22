"use client";
import { useCallback,useEffect,useState } from "react";
import { pssApi } from "@/lib/pss-api";
import { draftPayload,draftTargets,parseDraft, type DraftModule,type DraftRecord } from "@/lib/ops-drafts";
import { inputClass,StatusBadge } from "@/components/admin/ui";
export function OpsDraftWorkspace({module}:{module:DraftModule}){
 const [rows,setRows]=useState<DraftRecord[]|null>(null);
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 const [loading,setLoading]=useState(true);
 const [saving,setSaving]=useState(false);
 const [actionId,setActionId]=useState<string|null>(null);
 const [title,setTitle]=useState("");
 const [target,setTarget]=useState<string>(draftTargets[module][0]);
 const [proposal,setProposal]=useState("");
 const [editing,setEditing]=useState<string|null>(null);
 const [invalidCount,setInvalidCount]=useState(0);
 const load=useCallback(async()=>{
   setLoading(true);setError("");setRows(null);
   try{
     const result=await pssApi<{data?:unknown[]}>(`/v1/master-records?kind=ops.draft.${module}`,{cache:"no-store"});
     if(!Array.isArray(result.data)) throw new Error("Configuration draft records are unavailable.");
     const parsed=result.data.map(row=>parseDraft(module,row)).filter((r):r is DraftRecord=>r!==null);
     setRows(parsed);setInvalidCount(result.data.length-parsed.length);
   }catch(cause){setError(cause instanceof Error?cause.message:"Cannot load configuration drafts.");}
   finally{setLoading(false);}
 },[module]);
 useEffect(()=>{const timer=window.setTimeout(()=>void load(),0);return()=>window.clearTimeout(timer)},[load]);
 function reset(){setEditing(null);setActionId(null);setTitle("");setTarget(draftTargets[module][0]);setProposal("");}
 async function save(archive?:DraftRecord){
   if(saving)return;
   setError("");setNotice("");setSaving(true);
   try{
     // Reuse the same record identity after a failed retry to prevent duplicate drafts.
     const id=archive?.id??editing??actionId??crypto.randomUUID();
     if(!archive&&!editing&&!actionId)setActionId(id);
     const payload=draftPayload(module,id,archive??{title,target,proposal},archive?"archived":"draft");
     const response=await pssApi<{ok?:boolean;data?:{id?:string;status?:string}}>("/v1/master-records",{method:"POST",body:JSON.stringify(payload)});
     if(response.ok!==true||response.data?.id!==id||response.data?.status!==payload.status)throw new Error("The draft was not confirmed saved. Refresh before retrying.");
     const check=await pssApi<{data?:unknown[]}>(`/v1/master-records?kind=ops.draft.${module}`,{cache:"no-store"});
     const persisted=check.data?.map(row=>parseDraft(module,row)).find(r=>r?.id===id);
     if(!persisted||persisted.status!==payload.status||persisted.title!==payload.title||persisted.target!==payload.payload.target||persisted.proposal!==payload.payload.proposal)throw new Error("Save was acknowledged, but the stored draft could not be verified. Refresh before retrying.");
     setNotice(archive?"Draft archived. No runtime changes.":"Draft saved and verified. No runtime changes.");
     reset();
     await load();
   }catch(cause){setError(cause instanceof Error?cause.message:"Draft could not be saved.");}
   finally{setSaving(false)}
 }
 return <section className="rounded-xl border border-border bg-card p-4 shadow-xs">
  <div className="flex justify-between items-start gap-3"><div><h2 className="font-semibold">Configuration proposals</h2><p className="text-xs text-muted-foreground mt-1">Persist disabled proposals for operator review. These never send messages, modify live configuration, or execute jobs. Never enter credentials, API keys or personal information.</p></div><button onClick={()=>void load()} disabled={saving||loading} className="border rounded px-3 py-2 text-xs disabled:opacity-40">Refresh</button></div>
  {error&&<p role="alert" className="bg-destructive/10 text-destructive rounded p-3 text-sm mt-3">{error}</p>}{notice&&<p role="status" className="rounded bg-primary/5 p-3 text-sm mt-3">{notice}</p>}
  {invalidCount>0&&<p className="text-xs text-muted-foreground mt-2">{invalidCount} invalid, retired or incompatible records omitted; existing records are not deleted.</p>}
  {loading&&<p role="status" className="text-sm mt-4">Loading saved proposals…</p>}
  {rows!==null&&<><form className="grid gap-3 mt-4" onSubmit={e=>{e.preventDefault();void save()}}><div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-semibold">Proposal title<input required maxLength={100} className={inputClass+" mt-1"} value={title} onChange={e=>setTitle(e.target.value)} disabled={saving}/></label><label className="text-xs font-semibold">Configuration target<select className={inputClass+" mt-1"} value={target} onChange={e=>setTarget(e.target.value)} disabled={saving}>{draftTargets[module].map(t=><option key={t} value={t}>{t.replaceAll("-"," ")}</option>)}</select></label></div><label className="text-xs font-semibold">Proposed change<textarea required maxLength={500} rows={3} value={proposal} onChange={e=>setProposal(e.target.value)} disabled={saving} className="mt-1 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm"/></label><div className="flex items-center gap-2"><button disabled={saving||loading||!title.trim()||!proposal.trim()} className="rounded-lg bg-primary text-primary-foreground px-4 py-2 text-xs font-semibold disabled:opacity-50">{saving?"Saving…":editing?"Save draft changes":"Save disabled draft"}</button>{editing&&<button type="button" onClick={reset} disabled={saving} className="border rounded-lg px-3 py-2 text-xs">Cancel edit</button>}</div></form><div className="divide-y divide-border mt-5 border-t border-border">{rows.map(r=><article key={r.id} className="py-3 flex flex-wrap gap-3 items-start justify-between"><div className="min-w-0"><div className="flex flex-wrap gap-2 items-center"><h3 className="font-medium break-words">{r.title}</h3><StatusBadge tone="neutral">{r.status==="archived"?"Archived":"Disabled draft"}</StatusBadge></div><p className="text-xs text-muted-foreground">{r.target}</p><p className="text-sm break-words mt-1">{r.proposal}</p></div>{r.status==="draft"&&<div className="flex gap-2"><button disabled={saving} className="border rounded px-3 py-2 text-xs" onClick={()=>{setEditing(r.id);setActionId(null);setTitle(r.title);setTarget(r.target);setProposal(r.proposal)}}>Edit</button><button disabled={saving} className="border rounded px-3 py-2 text-xs" onClick={()=>void save(r)}>Archive</button></div>}</article>)}{!rows.length&&<p className="py-4 text-sm text-muted-foreground">No saved proposals.</p>}</div>{rows.length>=1200&&<p className="text-xs text-muted-foreground">Showing up to 1,200 most recently updated proposals.</p>}</>}
 </section>
}
