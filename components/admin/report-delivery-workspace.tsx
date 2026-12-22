"use client";
import { clientOptions, clientLabelById } from "@/lib/client-identity";
import { useCallback,useEffect,useRef,useState } from "react";
import Link from "next/link";
import { useAdmin } from "@/components/admin/admin-provider";
import { useIsSuperAdmin } from "@/components/admin/super-admin-context";
import { Field,Modal,StatusBadge,inputClass } from "@/components/admin/ui";
import { pssApi } from "@/lib/pss-api";
import { parseReportSchedules,reportActionPayload,type ReportSchedule,type ReportScheduleResult,type ReportAction } from "@/lib/handover-gates";

const when=(at:number|null|undefined,zone:string)=>{if(at==null)return "Not recorded";try{return new Date(at).toLocaleString("en-IN",{timeZone:zone})+" ("+zone+")"}catch{return new Date(at).toISOString()}};
const badge=(state:string)=>state==="active"?"positive":state==="needs_review"?"critical":"neutral";
type Confirm={row:ReportSchedule;action:ReportAction};
export default function ReportDeliveryWorkspace(){
 const {clients,employees}=useAdmin();
 const superAdmin=useIsSuperAdmin();
 const [clientId,setClientId]=useState("");
 const [data,setData]=useState<ReturnType<typeof parseReportSchedules>|null>(null);
 const [loadedClient,setLoadedClient]=useState("");
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 const [confirm,setConfirm]=useState<Confirm|null>(null);
 const [reviewed,setReviewed]=useState(false);
 const [busy,setBusy]=useState(false);
 const seq=useRef(0),lock=useRef(false);
 const read=useCallback(async(client:string)=>parseReportSchedules(await pssApi<ReportScheduleResult>(`/v1/report-email-schedules?client_id=${encodeURIComponent(client)}`,{cache:"no-store"}),client),[]);
 const refresh=useCallback(async(client:string)=>{
   const current=++seq.current;setData(null);setLoadedClient("");setError("");setLoading(Boolean(client));
   if(!client||!superAdmin)return;
   try{const next=await read(client);if(seq.current===current){setData(next);setLoadedClient(client);}}
   catch(e){if(seq.current===current)setError("Report schedule service unavailable. No schedule status is assumed. "+(e instanceof Error?e.message:"Contact the administrator."))}
   finally{if(seq.current===current)setLoading(false)}
 },[read,superAdmin]);
 useEffect(()=>{const timer=window.setTimeout(()=>void refresh(clientId),0);return()=>{window.clearTimeout(timer);seq.current++}},[clientId,refresh]);
 const displayed=loadedClient===clientId?data:null;
 function request(row:ReportSchedule,action:ReportAction){if(!superAdmin||busy||!displayed?.rows.some(r=>r.id===row.id&&r.state===row.state))return;setConfirm({row,action});setReviewed(false);setNotice("");setError("")}
 async function apply(){
  if(!confirm||!superAdmin||lock.current||!displayed?.rows.some(row=>row.id===confirm.row.id&&row.state===confirm.row.state))return;
  lock.current=true;setBusy(true);setError("");setNotice("");
  let attempted=false;
  try{
   const payload=reportActionPayload(confirm.row,clientId,confirm.action,reviewed);
   // Re-read immediately before the action so the acknowledgement refers to
   // the same last occurrence and schedule state the operator reviewed.
   const latest=await read(clientId),row=latest.rows.find(r=>r.id===confirm.row.id);
   if(!row||row.state!==confirm.row.state||row.updated_at!==confirm.row.updated_at||row.last_occurrence_at!==confirm.row.last_occurrence_at||row.last_run_state!==confirm.row.last_run_state||row.last_reason_code!==confirm.row.last_reason_code)throw Error("Schedule or occurrence changed. Refresh and review the new record before acting.");
   attempted=true;
   const result=await pssApi<{ok?:boolean;data?:{id?:string;client_id?:string;state?:string;next_run_at?:number|null}}>(`/v1/report-email-schedules/${encodeURIComponent(row.id)}`,{method:"PATCH",body:JSON.stringify(payload)});
   if(result.ok!==true||result.data?.id!==row.id||result.data.client_id!==clientId||result.data.state!=="paused"||result.data.next_run_at!==null)throw Error("Paused state was not confirmed by the Worker.");
   const checked=await read(clientId),persisted=checked.rows.find(r=>r.id===row.id);
   if(!persisted||persisted.state!=="paused"||persisted.next_run_at!==null)throw Error("The Worker acknowledged the action but the paused record could not be verified.");
   setData(checked);setLoadedClient(clientId);
   setNotice(confirm.action==="acknowledge_review"?"Review acknowledged and schedule paused. No email was retried or sent; any previously sent message cannot be recalled.":"Schedule paused and verified. A message already handed to the provider cannot be recalled.");
   setConfirm(null);
  }catch(e){
   setConfirm(null);setError((e instanceof Error?e.message:"Action not confirmed.")+(attempted?" Refresh and inspect the recorded schedule state before acting again. No automatic retry was made.":""));setData(null);setLoadedClient("");
  }finally{lock.current=false;setBusy(false);setReviewed(false)}
 }
 if(!superAdmin)return <section role="alert" className="rounded-xl border p-4">Only Super Admin can inspect organization report schedules.</section>;
 return <main className="space-y-5">
 <header className="flex flex-wrap items-end justify-between gap-3 border-b pb-5"><div><p className="text-xs text-primary font-semibold uppercase">Email report operations</p><h1 className="text-2xl font-semibold">Report delivery oversight</h1><p className="text-sm text-muted-foreground">Inspect one client at a time. Super Admin may pause an active schedule or acknowledge a reviewed ambiguous occurrence. Only its authorized employee owner may enable it.</p></div><Link href="/insights/reports" className="text-sm text-primary underline">Manual shipment reports</Link></header>
 <section className="rounded-xl border bg-card p-4"><div className="flex flex-wrap gap-3 items-end"><Field label="Select exactly one client"><select className={inputClass} value={clientId} disabled={busy||!!confirm} onChange={e=>{const id=e.target.value;seq.current++;setClientId(id);setData(null);setLoadedClient("");setNotice("");setError("")}}><option value="">Choose client</option>{clientOptions(clients).map(option=><option key={option.value} value={option.value}>{option.label}</option>)}</select></Field><button type="button" disabled={!clientId||loading||busy||!!confirm} className="border rounded px-3 py-2 text-xs" onClick={()=>void refresh(clientId)}>Refresh schedules</button></div>
 {!clientId&&<p className="text-sm text-muted-foreground mt-3">Select a client to inspect only its authorized schedules.</p>}
 {loading&&<p role="status" className="text-sm mt-3">Loading selected-client schedule records…</p>}
 {error&&<p role="alert" className="text-sm text-destructive mt-3">{error}</p>}{notice&&<p role="status" className="text-sm mt-3 bg-muted p-2 rounded">{notice}</p>}
 </section>
 {displayed&&<><section className="rounded-xl border bg-card p-4 space-y-2"><h2 className="font-semibold">Delivery configuration</h2><StatusBadge tone={displayed.senderReady?"positive":"warning"}>{displayed.senderReady?"Worker reports configuration ready":"Email sending disabled or unavailable"}</StatusBadge><p className="text-sm text-muted-foreground">{displayed.senderReady?"Configuration readiness does not prove provider delivery or destination verification.":"No email is sent until the approved sender, recipient authorization, provider binding and enable gate are in place."}</p><p className="text-xs">Approved recipient list: {displayed.approvedRecipients.length?displayed.approvedRecipients.join(", "):"None configured for this client"}</p></section>
 <section className="rounded-xl border bg-card p-4"><h2 className="font-semibold mb-3">Employee-owned schedules ({displayed.rows.length} loaded)</h2><div className="overflow-x-auto"><table className="w-full min-w-[900px] text-xs text-left"><thead className="bg-muted text-muted-foreground"><tr>{["Employee owner","Email recipient","Recurrence / time zone","Schedule state","Next planned","Last occurrence","Last recorded result","Action"].map(h=><th className="p-2" key={h}>{h}</th>)}</tr></thead><tbody className="divide-y">{displayed.rows.map(r=><tr key={r.id}><td className="p-2">{employees.find(e=>e.id===r.owner_user_id)?.name??r.owner_user_id}</td><td className="p-2">{r.recipient_email}</td><td className="p-2">{r.frequency==="weekly"?"Weekly (Monday)":r.frequency==="monthly"?"Monthly (first day)":"Daily"} · {r.local_time}<br/>{r.time_zone}</td><td className="p-2"><StatusBadge tone={badge(r.state)}>{r.state.replaceAll("_"," ")}</StatusBadge></td><td className="p-2">{r.state==="active"?when(r.next_run_at,r.time_zone):"Paused"}</td><td className="p-2">{when(r.last_occurrence_at,r.time_zone)}</td><td className="p-2">{r.last_run_state==="sent"?"Provider accepted (not delivery proof)":r.last_run_state?.replaceAll("_"," ")??"Not recorded"}{r.last_reason_code&&<p className="text-muted-foreground">{r.last_reason_code}</p>}</td><td className="p-2">{r.state==="active"?<button type="button" disabled={busy} onClick={()=>request(r,"pause")} className="border rounded px-2 py-1">Pause schedule</button>:r.state==="needs_review"?<button type="button" disabled={busy} onClick={()=>request(r,"acknowledge_review")} className="border rounded px-2 py-1">Review ambiguous occurrence</button>:<span className="text-muted-foreground">Employee controls activation</span>}</td></tr>)}</tbody></table></div>{!displayed.rows.length&&<p className="text-sm text-muted-foreground mt-4">No persisted schedules for this client.</p>}{displayed.limited&&<p className="text-xs mt-3 text-amber-700">Only the 500 most recently updated schedules were returned. This is a partial list.</p>}</section></>}
 {confirm&&<Modal open onClose={()=>{if(!lock.current){setConfirm(null);setReviewed(false)}}} title={confirm.action==="pause"?"Pause this employee schedule?":"Acknowledge the ambiguous report occurrence?"} description="This operation affects only the selected client's schedule and never sends an email.">
 <div className="space-y-3 text-sm"><p>Client: {clientLabelById(clientId,clients)}</p><p>Recipient: {confirm.row.recipient_email}</p><p>Last occurrence: {when(confirm.row.last_occurrence_at,confirm.row.time_zone)}</p><p>Recorded state: {confirm.row.last_run_state??"Unknown"}</p>{confirm.row.last_reason_code&&<p>Reason: {confirm.row.last_reason_code}</p>}{confirm.action==="acknowledge_review"?<><p className="rounded bg-amber-500/10 p-3">The previous report may already have been sent. Check the authorized email provider ledger for the specific client, recipient and occurrence. Acknowledgement preserves the outcome ledger, returns the schedule to paused, and does not retry, resend or attest delivered.</p><label className="flex gap-2 items-start"><input type="checkbox" checked={reviewed} disabled={busy} onChange={e=>setReviewed(e.target.checked)}/><span>I reviewed the relevant provider evidence and understand this possibly-sent occurrence will not be retried.</span></label></>:<p>Pausing stops future schedule occurrences. It cannot recall mail already handed to the provider.</p>}<div className="flex gap-2 justify-end"><button type="button" className="border rounded px-3 py-2" disabled={busy} onClick={()=>{setConfirm(null);setReviewed(false)}}>Cancel</button><button type="button" className="rounded bg-primary text-primary-foreground px-3 py-2 disabled:opacity-50" disabled={busy||(confirm.action==="acknowledge_review"&&!reviewed)} onClick={()=>void apply()}>{busy?"Verifying…":confirm.action==="pause"?"Confirm pause":"Acknowledge review and pause"}</button></div></div>
 </Modal>}
 </main>
}
