"use client";
import { useCallback,useEffect,useRef,useState } from "react";
import { Field,Modal,StatusBadge,inputClass } from "@/components/admin/ui";
import { useIsSuperAdmin } from "@/components/admin/super-admin-context";
import { pssApi } from "@/lib/pss-api";
import { makeReceiptPayload,parseReceiptLookup,receiptPrecheck,receiptFailureNeedsReadback,validReceipt,type CreditReceipt,type Evidence,type InvoiceContext,type ReceiptLookup } from "@/lib/handover-gates";
type ReceiptPayload=ReturnType<typeof makeReceiptPayload>;
type Attempt={payload:ReceiptPayload;key:string};
const initial=():Evidence=>({amount:"",reference:"",receivedOn:"",locator:"",verified:false});
const INR=(value:number)=>value.toLocaleString("en-IN",{style:"currency",currency:"INR",minimumFractionDigits:2});
const matching=(r:CreditReceipt,p:ReceiptPayload)=>r.invoice_number===p.invoice_number&&r.client_id===p.client_id&&r.amount_paise===p.amount_paise&&r.reference===p.payment_reference&&r.received_on===p.received_on&&r.evidence_locator===p.evidence_locator;

export default function CreditReceiptPanel({invoiceId,clientId,clientLabel,shipmentId,onSettled}:{invoiceId:string;clientId:string;clientLabel?:string;shipmentId:string;onSettled():void}){
 const system=useIsSuperAdmin();
 const [lookup,setLookup]=useState<ReceiptLookup|null>(null);
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState("");
 const [notice,setNotice]=useState("");
 const [evidence,setEvidence]=useState<Evidence>(initial);
 const [review,setReview]=useState<Attempt|null>(null);
 const [attempt,setAttempt]=useState<Attempt|null>(null);
 const [busy,setBusy]=useState(false);
 const [retryReady,setRetryReady]=useState(false);
 const seq=useRef(0),lock=useRef(false);
 const context:InvoiceContext={id:invoiceId,clientId,shipmentId};
 const endpoint=`/v1/billing/${encodeURIComponent(invoiceId)}/credit-receipt`;
 const read=useCallback(async()=>parseReceiptLookup(await pssApi(endpoint,{cache:"no-store"}),{id:invoiceId,clientId,shipmentId}),[endpoint,invoiceId,clientId,shipmentId]);
 const refresh=useCallback(async()=>{
  if(!system||!invoiceId||!clientId||!shipmentId)return;
  const current=++seq.current;setLoading(true);setError("");setLookup(null);setRetryReady(false);
  try{
   const data=await read();
   if(seq.current!==current)return;
   setLookup(data);
   if(attempt){
    if(data.receipt){
      setAttempt(null);setEvidence(initial());setNotice(matching(data.receipt,attempt.payload)?"Receipt and paid invoice read back and verified with the Worker.":"A receipt is already recorded for this invoice. Review the immutable record with Finance; no retry made.");
      onSettled();
    }else if(receiptPrecheck(data)){setRetryReady(true);setNotice("Previous request outcome was uncertain. The current record remains unpaid; only the identical reviewed request can be retried deliberately.")}
   }
  }catch(e){if(seq.current===current){
    const code=e&&typeof e==="object"&&"code" in e?String(e.code??""):"";
    setError(code==="CREDIT_RECEIPT_INELIGIBLE"?"This shipment invoice is not eligible for staff-credit receipt reconciliation.":"Receipt eligibility or status could not be read. Treat it as unverified; no payment action is available. "+(e instanceof Error?e.message:"Contact Finance."));
   }}finally{if(seq.current===current)setLoading(false)}
 },[system,invoiceId,clientId,shipmentId,read,attempt,onSettled]);
 useEffect(()=>{const timer=window.setTimeout(()=>{if(system)void refresh()},0);return()=>{window.clearTimeout(timer);seq.current++}},[invoiceId,clientId,shipmentId,system]); // explicit refresh handles action changes
 const current=lookup?.invoice.id===invoiceId&&lookup.invoice.client_id===clientId&&lookup.invoice.shipment_id===shipmentId?lookup:null;
 const canReview=receiptPrecheck(current)&&!attempt&&!busy&&!loading;
 function prepare(){
  if(!current||!canReview||lock.current)return;
  setError("");setNotice("");
  try{const payload=makeReceiptPayload(current,context,evidence);setReview({payload,key:crypto.randomUUID()})}catch(e){setError(e instanceof Error?e.message:"Invalid Finance evidence.")}
 }
 async function save(){
  if(!system||!review||lock.current||!current||!receiptPrecheck(current))return;
  lock.current=true;setBusy(true);setError("");setNotice("");setRetryReady(false);
  const frozen=review;
  let submitted=false;
  try{
   // Recheck the feature gate, invoice scope, amount and entire unpaid state
   // against the Worker immediately before the irreversible accounting action.
   const latest=await read();
   const p=makeReceiptPayload(latest,context,{amount:(frozen.payload.amount_paise/100).toFixed(2),reference:frozen.payload.payment_reference,receivedOn:frozen.payload.received_on,locator:frozen.payload.evidence_locator,verified:frozen.payload.independently_verified});
   if(JSON.stringify(p)!==JSON.stringify(frozen.payload))throw Error("Invoice or evidence changed. Review again.");
   setAttempt(frozen);submitted=true;
   const result=await pssApi<{ok?:boolean;data?:CreditReceipt}>(endpoint,{method:"POST",headers:{"Idempotency-Key":frozen.key},body:JSON.stringify(frozen.payload)});
   if(result.ok!==true||!validReceipt(result.data,latest.invoice)||!matching(result.data,frozen.payload))throw Error("Receipt response was incomplete or mismatched; verify the record before retrying.");
   const checked=await read();
   if(checked.invoice.status!=="paid"||!checked.invoice.paid_at||!checked.receipt||checked.receipt.id!==result.data.id||!matching(checked.receipt,frozen.payload))throw Error("Receipt acknowledgement returned, but the paid invoice could not be verified.");
   setLookup(checked);setAttempt(null);setEvidence(initial());setNotice("Receipt recorded and paid status verified. No wallet transaction or bank transfer was made by this panel.");onSettled();
  }catch(e){
   setLookup(null);
   if(submitted&&receiptFailureNeedsReadback(e)){setAttempt(frozen);setError((e instanceof Error?e.message:"Receipt outcome uncertain.")+" Refresh status before any further action; no automatic retry was made.")}
   else{setAttempt(null);setError((e instanceof Error?e.message:"Receipt not recorded.")+" Refresh the invoice and ask Finance to review.")}
  }finally{lock.current=false;setBusy(false);setReview(null)}
 }
 if(!system)return null;
 return <section className="rounded-xl border border-border bg-card p-3 space-y-3" aria-label="Credit receipt reconciliation">
 <div className="flex justify-between gap-2 items-start"><div><h3 className="font-semibold text-sm">Staff-credit receipt</h3><p className="text-xs text-muted-foreground">Operator-confirmed evidence only. This panel cannot check a bank account, prove clearance independently, or move money.</p></div><button type="button" disabled={loading||busy||!!review} className="border rounded px-2 py-1 text-xs" onClick={()=>void refresh()}>Refresh status</button></div>
 {loading&&<p role="status" className="text-xs">Checking Finance eligibility and recorded receipt…</p>}
 {error&&<p role="alert" className="rounded bg-destructive/10 p-2 text-xs text-destructive">{error}</p>}{notice&&<p role="status" className="rounded bg-muted p-2 text-xs">{notice}</p>}
 {current&&<><StatusBadge tone={!current.enabled?"warning":current.receipt?"positive":"navy"}>{!current.enabled?"Disabled — awaiting Finance approval":current.receipt?"Recorded receipt":"Finance receipt service enabled"}</StatusBadge><div className="grid grid-cols-2 gap-2 text-xs"><span>Invoice</span><strong className="break-all">{current.invoice.invoice_number}</strong><span>Total</span><strong>{INR(current.invoice.amount)}</strong><span>Invoice state</span><strong>{current.invoice.status}</strong><span>Paid at</span><span>{current.invoice.paid_at??"Not recorded"}</span></div>
 {!current.enabled&&<p className="text-xs text-muted-foreground">Feature gate is off. No clearance form or payment mutation is available; Finance must approve enablement separately.</p>}
 {current.receipt&&<div className="border rounded p-2 text-xs space-y-1"><p className="font-semibold">Immutable recorded evidence</p><p>Receipt ID: {current.receipt.id}</p><p>Reference: {current.receipt.reference}</p><p>Cleared amount: {INR(current.receipt.amount_paise/100)}</p><p>Received: {current.receipt.received_on}</p><p className="break-words">Statement locator: {current.receipt.evidence_locator}</p><p>Recorded: {current.receipt.recorded_at}</p><p className="break-all">Operator ID: {current.receipt.actor_user_id}</p><p className="text-muted-foreground">The authorized operator supplied this evidence; this is not independent verification by PSS.</p></div>}
 {current.enabled&&!current.receipt&&!receiptPrecheck(current)&&<p className="text-xs text-muted-foreground">Not entirely unpaid or no longer pending. No status-only approval or receipt action is available.</p>}
 {canReview&&<form onSubmit={e=>{e.preventDefault();prepare()}} className="space-y-3"><p className="text-xs text-muted-foreground">Pre-check: staff-credit invoice is pending and unpaid. The Worker applies its final confirmed-shipment, snapshot, matching line-item and receipt-uniqueness rules at submission. Do not use this workflow for partial, bundled, disputed or mismatched payments.</p><Field label="Actual cleared amount (INR)"><input required className={inputClass} inputMode="decimal" value={evidence.amount} onChange={e=>setEvidence(v=>({...v,amount:e.target.value}))} placeholder="Enter amount from statement" /></Field><Field label="Cleared bank transaction reference"><input required className={inputClass} maxLength={80} value={evidence.reference} onChange={e=>setEvidence(v=>({...v,reference:e.target.value}))}/></Field><Field label="Cleared receipt date"><input required type="date" className={inputClass} max={new Date().toISOString().slice(0,10)} value={evidence.receivedOn} onChange={e=>setEvidence(v=>({...v,receivedOn:e.target.value}))}/></Field><Field label="Non-secret statement locator"><textarea required className="rounded-lg border bg-background p-2 w-full text-sm" rows={2} maxLength={240} value={evidence.locator} onChange={e=>setEvidence(v=>({...v,locator:e.target.value}))} placeholder="Example: December statement, page 2, row 17"/></Field><p className="text-xs text-muted-foreground">Do not enter bank credentials, account numbers, statement documents or private links.</p><label className="flex gap-2 text-xs items-start"><input type="checkbox" checked={evidence.verified} onChange={e=>setEvidence(v=>({...v,verified:e.target.checked}))}/><span>I am an authorized Finance operator and have independently checked the actual cleared bank statement against this exact invoice and unique transaction reference.</span></label><button type="submit" className="w-full bg-primary rounded px-3 py-2 text-primary-foreground text-xs disabled:opacity-50" disabled={!evidence.verified}>Review verified cleared receipt</button></form>}
 {attempt&&retryReady&&receiptPrecheck(current)&&<button type="button" disabled={busy} onClick={()=>setReview(attempt)} className="rounded border p-2 w-full text-xs">Review identical prior receipt request</button>}
 </>}
 {review&&<Modal open title="Confirm immutable Finance receipt" description="This records a cleared receipt and atomically marks this exact invoice paid. It does not contact a bank, send money or change the wallet." onClose={()=>{if(!lock.current)setReview(null)}}><div className="space-y-3 text-sm"><p>Invoice: {review.payload.invoice_number}</p><p>Client: {clientLabel??review.payload.client_id}<br/><span className="text-xs text-muted-foreground">Exact client ID: {review.payload.client_id}</span></p><p>Amount: {INR(review.payload.amount_paise/100)}</p><p>Reference: {review.payload.payment_reference}</p><p>Received: {review.payload.received_on}</p><p className="break-words">Statement locator: {review.payload.evidence_locator}</p><p className="rounded bg-amber-500/10 p-3">You attest you checked the cleared bank statement independently. The recorded evidence cannot be edited by this workflow. Stop if any amount, invoice, reference or date is wrong.</p><div className="flex justify-end gap-2"><button disabled={busy} type="button" onClick={()=>setReview(null)} className="border rounded px-3 py-2">Cancel</button><button disabled={busy} type="button" onClick={()=>void save()} className="bg-primary text-primary-foreground rounded px-3 py-2 disabled:opacity-50">{busy?"Recording and verifying…":"Record cleared receipt"}</button></div></div></Modal>}
 </section>
}
