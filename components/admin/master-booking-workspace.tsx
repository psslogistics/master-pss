"use client";
import { useEffect,useRef,useState } from "react";
import Link from "next/link";
import { Check,RefreshCw,Truck } from "lucide-react";
import { Field,inputClass,StatusBadge } from "@/components/admin/ui";
import { pssApi } from "@/lib/pss-api";
import { addressForWarehouse,bookingPayload,emptyAddress,emptyBox,exactWarehouses,matchingQuote,matchingWarehouse,preflightPayload,quotePayload,validateBooking,type Account,type Address,type BookingInput,type Quote,type Warehouse } from "@/lib/master-operations";
type Props={clients:{id:string;name:string;status?:string}[]};
const initial=():BookingInput=>({clientId:"",accountId:"",warehouseId:"",origin:emptyAddress(),destination:emptyAddress(),orderId:"",invoiceReference:"",description:"",weight:"",pieces:"1",value:"",boxes:[emptyBox()],risk:"owner",payment:"prepaid",appointment:false,csd:false,invoiceFiles:[],ewayNo:"",ewayFile:null});
const panel="rounded-xl border border-border bg-card p-4";
const errorText=(e:unknown,otherwise:string)=>e instanceof Error?e.message:otherwise;
const ambiguous=(e:unknown)=>!(e&&typeof e==="object"&&"status" in e)||Number((e as {status?:number}).status)>=500||Number((e as {status?:number}).status)===408;
export function PartyFields({label,value,change,disabled=false}:{label:string;value:Address;change(v:Address):void;disabled?:boolean}) {
 return <section className={panel}><h2 className="font-semibold mb-3">{label}</h2><fieldset disabled={disabled} className="grid gap-3 sm:grid-cols-2">{(["name","line","city","state","pincode","phone","email"] as const).map(k=><Field key={k} label={{name:"Contact name",line:"Complete address",city:"City",state:"State",pincode:"PIN code",phone:"Phone",email:"Email (optional)"}[k]}><input className={inputClass} type={k==="email"?"email":"text"} required={k!=="email"} value={value[k]??""} onChange={e=>change({...value,[k]:k==="pincode"?e.target.value.replace(/\D/g,"").slice(0,6):e.target.value})}/></Field>)}</fieldset></section>;
}
export default function MasterBookingWorkspace({clients}:Props){
 const [input,setInput]=useState<BookingInput>(initial);
 const [accounts,setAccounts]=useState<Account[]>([]);
 const [warehouses,setWarehouses]=useState<Warehouse[]>([]);
 const [loadedClient,setLoadedClient]=useState("");
 const [lookupError,setLookupError]=useState("");
 const [lookupRetry,setLookupRetry]=useState(0);
 const [error,setError]=useState("");
 const [busy,setBusy]=useState(false);
 const [review,setReview]=useState<{q:Quote;payload:Awaited<ReturnType<typeof bookingPayload>>;attempt:string}|null>(null);
 const [uncertain,setUncertain]=useState(false);
 const [result,setResult]=useState<{id:string;status?:string;billing_settlement_mode?:string}|null>(null);
 const lock=useRef(false);
 const set=<K extends keyof BookingInput>(key:K,value:BookingInput[K])=>setInput(v=>({...v,[key]:value}));
 const accountLoading=!!input.clientId&&loadedClient!==input.clientId;
 const eligible=loadedClient===input.clientId?accounts:[];
 const readyWarehouses=exactWarehouses(warehouses,input.clientId,input.accountId);
 useEffect(()=>{
  if(!input.clientId)return;
  let valid=true;
  Promise.all([
   pssApi<{data:Account[]}>(`/v1/provider-account-policies?client_id=${encodeURIComponent(input.clientId)}`,{cache:"no-store"}),
   pssApi<{data:Warehouse[]}>(`/v1/warehouses?client_id=${encodeURIComponent(input.clientId)}&limit=200`,{cache:"no-store"})
  ]).then(([a,w])=>{if(!valid)return;if(!Array.isArray(a.data)||!Array.isArray(w.data))throw Error("Incomplete client account or warehouse data");setAccounts(a.data.filter(v=>v.provider==="delhivery"&&v.eligible_for_booking===true));setWarehouses(w.data.filter(v=>v.client_id===input.clientId));setLoadedClient(input.clientId);setLookupError("");})
   .catch(e=>{if(!valid)return;setAccounts([]);setWarehouses([]);setLoadedClient(input.clientId);setLookupError(errorText(e,"Unable to load booking configuration."))});
  return()=>{valid=false};
 },[input.clientId,lookupRetry]);
 const reset=()=>{setInput(initial());setLoadedClient("");setReview(null);setResult(null);setError("");setUncertain(false)};
 const selectClient=(id:string)=>{setInput({...initial(),clientId:id});setLoadedClient("");setAccounts([]);setWarehouses([]);setLookupError("");setError("")};
 const selectAccount=(id:string)=>{setInput(v=>({...v,accountId:id,warehouseId:"",origin:emptyAddress()}));setError("")};
 const pickWarehouse=(id:string)=>{const warehouse=readyWarehouses.find(w=>w.id===id);setInput(v=>({...v,warehouseId:warehouse?.id??"",origin:warehouse?addressForWarehouse(warehouse):emptyAddress()}));setError("")};
 const validateSelection=()=>{if(!clients.some(c=>c.id===input.clientId&&c.status!=="On hold")||!eligible.some(a=>a.id===input.accountId))throw Error("Select a valid client and booking-ready account.")};
 const verifyWarehouse=async()=>{
  if(!input.warehouseId)return;
  const {data}=await pssApi<{data:Warehouse}>(`/v1/warehouses/${encodeURIComponent(input.warehouseId)}`,{cache:"no-store"});
  // The exact Worker endpoint returns the scoped warehouse and may omit its
  // client_id; the list selection already proved tenant ownership.
  const original=readyWarehouses.find(w=>w.id===input.warehouseId);
  if(!original||data?.id!==original.id||!matchingWarehouse({...data,client_id:data.client_id??original.client_id},input))throw Error("Pickup warehouse is no longer verified for this client/account or its address changed. Select it again.");
 };
 async function prepare(){
  if(lock.current||review||result||uncertain)return;
  const invalid=validateBooking(input);if(invalid){setError(invalid);return}
  lock.current=true;setBusy(true);setError("");
  try{
   validateSelection();
   await verifyWarehouse();
   // A saved warehouse must pass exact identity/serviceability preflight.
   // For a newly entered address, the live quote verifies serviceability;
   // Worker registration and revalidation happen during actual booking.
   if(input.warehouseId){
    const pre=await pssApi<{data?:{ready?:boolean;serviceable?:boolean}}>("/v1/shipments/preflight",{method:"POST",body:JSON.stringify(preflightPayload(input))});
    if(!pre.data?.ready||!pre.data.serviceable)throw Error("Pickup warehouse could not be verified before confirmation.");
   }
   const {data:q}=await pssApi<{data:Quote}>("/v1/pricing/quotes",{method:"POST",body:JSON.stringify(quotePayload(input))});
   if(!matchingQuote(q,input))throw Error("A matching PSS quote was not returned.");
   const payload=await bookingPayload(input,q);
   setReview({q,payload,attempt:crypto.randomUUID()});
  }catch(e){setError(errorText(e,"Unable to review booking."))}
  finally{lock.current=false;setBusy(false)}
 }
 async function confirm(){
  if(lock.current||!review||result||uncertain)return;
  lock.current=true;setBusy(true);setError("");
  let posted=false;
  try{
   validateSelection();await verifyWarehouse();
   posted=true;
   const response=await pssApi<{ok?:boolean;data:{id:string;status?:string;billing_settlement_mode?:string}}>("/v1/shipments",{method:"POST",headers:{"Idempotency-Key":review.attempt},body:JSON.stringify(review.payload)});
   if(response.ok!==true||!response.data?.id)throw Error("Booking response did not confirm a shipment reference.");
   setResult(response.data);
  }catch(e){
   const unknown=posted&&ambiguous(e);if(unknown)setUncertain(true);
   setError(errorText(e,"Booking could not be confirmed.")+(unknown?" The outcome may be uncertain. Check the existing shipment register before another attempt.":""));
  }finally{lock.current=false;setBusy(false)}
 }
 return <main className="space-y-5">
 <header className="flex items-end justify-between gap-3 border-b pb-5"><div><p className="text-primary text-xs uppercase font-bold">Shipment operations</p><h1 className="font-semibold text-2xl">Book B2B shipment</h1><p className="text-sm text-muted-foreground">Internal bookings are on credit. Customer payment mode (Prepaid, COD, To Pay) is separate. The server, not this form, determines billing settlement.</p></div><StatusBadge tone="navy">Credit booking</StatusBadge></header>
 {error&&<p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
 {result?<section className={panel}><h2 className="font-semibold">Shipment reference recorded</h2><p className="text-sm mt-2">Reference: {result.id} · Status: {result.status??"Not returned"}.</p><p className="text-sm">{result.billing_settlement_mode==="credit"?"Credit invoice settlement, no wallet balance required.":"Billing settlement was not confirmed in this response; inspect the shipment and billing record."}</p><div className="flex gap-3 mt-4"><Link className="underline text-primary text-sm" href={`/operations/tracking?shipment=${encodeURIComponent(result.id)}`}>Open shipment tracking</Link><button onClick={reset} className="border rounded px-3 py-2 text-xs">Book another shipment</button></div></section>:<>
 <form onSubmit={e=>{e.preventDefault();void prepare()}} className="space-y-4">
 <fieldset disabled={busy||Boolean(review)||uncertain} className="space-y-4">
 <section className={panel}><div className="grid gap-3 sm:grid-cols-2"><Field label="Client"><select required className={inputClass} value={input.clientId} onChange={e=>selectClient(e.target.value)}><option value="">Select client</option>{clients.filter(c=>c.status!=="On hold").map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></Field><Field label="Booking-ready courier account"><select required className={inputClass} disabled={accountLoading||!eligible.length} value={input.accountId} onChange={e=>selectAccount(e.target.value)}><option value="">{accountLoading?"Loading account…":"Select Delhivery account"}</option>{eligible.map(a=><option key={a.id} value={a.id}>{a.account_name}</option>)}</select></Field><Field label="Pickup warehouse (optional saved location)"><select className={inputClass} disabled={!input.accountId} value={input.warehouseId} onChange={e=>pickWarehouse(e.target.value)}><option value="">Enter manual pickup address</option>{readyWarehouses.map(w=><option key={w.id} value={w.id}>{w.name??w.id} · {w.pincode}</option>)}</select></Field></div>{lookupError&&<p role="alert" className="text-destructive text-sm mt-3">{lookupError} <button type="button" className="underline" onClick={()=>{setLoadedClient("");setLookupRetry(v=>v+1)}}>Retry</button></p>}{input.clientId&&loadedClient===input.clientId&&!lookupError&&!eligible.length&&<p className="text-sm text-muted-foreground mt-2">No booking-ready Delhivery account configured.</p>}<p className="text-xs mt-3 text-muted-foreground">Only active verified warehouses for the selected account are listed. A manual address is retained for carrier registration during booking.</p></section>
 <div className="grid gap-3 lg:grid-cols-2"><PartyFields label="Consignor / pickup address" value={input.origin} change={v=>set("origin",v)} disabled={!!input.warehouseId}/><PartyFields label="Consignee / delivery address" value={input.destination} change={v=>set("destination",v)}/></div>
 <section className={panel}><h2 className="font-semibold mb-3">Shipment and documents</h2><div className="grid gap-3 sm:grid-cols-2"><Field label="Order ID (optional)"><input className={inputClass} maxLength={80} value={input.orderId} onChange={e=>set("orderId",e.target.value)}/></Field><Field label="Invoice reference"><input required className={inputClass} maxLength={80} value={input.invoiceReference} onChange={e=>set("invoiceReference",e.target.value)}/></Field><Field label="Description"><input required className={inputClass} maxLength={500} value={input.description} onChange={e=>set("description",e.target.value)}/></Field><Field label="Actual weight (kg)"><input required type="number" step="any" min="0.1" className={inputClass} value={input.weight} onChange={e=>set("weight",e.target.value)}/></Field><Field label="Pieces"><input required type="number" min="1" max="10000" className={inputClass} value={input.pieces} onChange={e=>set("pieces",e.target.value)}/></Field><Field label="Declared invoice value (₹)"><input required type="number" min="0.01" step="any" className={inputClass} value={input.value} onChange={e=>set("value",e.target.value)}/></Field><Field label="Invoice files (PDF/JPG/PNG)"><input required={!input.invoiceFiles.length} type="file" multiple accept=".pdf,.jpg,.jpeg,.png" onChange={e=>set("invoiceFiles",Array.from(e.target.files??[]))}/></Field>{Number(input.value)>=50000&&<><Field label="E-Way Bill number (12 digits)"><input required className={inputClass} maxLength={12} value={input.ewayNo} onChange={e=>set("ewayNo",e.target.value.replace(/\D/g,""))}/></Field><Field label="E-Way Bill document"><input required={!input.ewayFile} type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={e=>set("ewayFile",e.target.files?.[0]??null)}/></Field></>}</div><p className="text-xs mt-2 text-muted-foreground">10 MB per file; invoices 20 MB total, combined documents max 22 MB. Invoice required for staff bookings. Fujiyama API-only delivery-challan mode is separate.</p></section>
 <section className={panel}><h2 className="font-semibold">Box dimensions (cm)</h2>{input.boxes.map((box,index)=><div className="grid grid-cols-2 sm:grid-cols-5 items-end gap-2 mt-2" key={index}>{(["length","width","height","quantity"] as const).map(k=><Field label={"Group "+(index+1)+" "+k} key={k}><input required type="number" min={k==="quantity"?"1":"0.1"} step={k==="quantity"?"1":"any"} className={inputClass} value={box[k]} onChange={e=>set("boxes",input.boxes.map((g,i)=>i===index?{...g,[k]:e.target.value}:g))}/></Field>)}<button type="button" disabled={input.boxes.length===1} className="border rounded px-2 py-2 text-xs" onClick={()=>set("boxes",input.boxes.filter((_,i)=>i!==index))}>Remove group</button></div>)}<button type="button" disabled={input.boxes.length>=100} onClick={()=>set("boxes",[...input.boxes,emptyBox()])} className="border rounded px-3 py-2 text-xs mt-3">Add box group</button><p className="text-xs text-muted-foreground mt-2">Total grouped quantity must match pieces; courier-specific chargeable weight is calculated by the Worker.</p></section>
 <section className={panel}><h2 className="font-semibold mb-3">Service options</h2><div className="grid gap-3 sm:grid-cols-2"><Field label="Customer payment mode"><select className={inputClass} value={input.payment} onChange={e=>set("payment",e.target.value as BookingInput["payment"])}><option value="prepaid">Prepaid</option><option value="cod">COD (invoice value)</option><option value="to_pay">To Pay</option></select></Field><Field label="Shipment risk"><select className={inputClass} value={input.risk} onChange={e=>set("risk",e.target.value as BookingInput["risk"])}><option value="owner">Owner risk</option><option value="carrier">Courier risk</option></select></Field><label><input type="checkbox" checked={input.appointment} onChange={e=>set("appointment",e.target.checked)}/> Appointment delivery</label><label><input type="checkbox" checked={input.csd} onChange={e=>set("csd",e.target.checked)}/> CSD / Army / Mall</label></div></section>
 </fieldset>
 {!review&&<button type="submit" disabled={busy||accountLoading||!eligible.some(a=>a.id===input.accountId)} className="inline-flex items-center gap-2 rounded bg-primary text-primary-foreground px-4 py-2 text-sm disabled:opacity-50"><RefreshCw size={16}/> {busy?"Reviewing shipment…":"Review live quote"}</button>}
 </form>
 {review&&<section className={panel}><h2 className="font-semibold">Review and confirm</h2><div className="grid gap-2 sm:grid-cols-2 text-sm mt-3"><p>Client: {clients.find(c=>c.id===input.clientId)?.name}</p><p>Account: {eligible.find(a=>a.id===input.accountId)?.account_name}</p><p>Invoice: {input.invoiceReference}</p><p>Value: ₹{Number(input.value).toFixed(2)}</p><p>Pickup: {input.origin.line}, {input.origin.pincode}</p><p>Destination: {input.destination.line}, {input.destination.pincode}</p><p>Chargeable weight: {review.q.chargeableWeightKg} kg</p><p className="font-semibold">Total on credit: ₹{review.q.total.toFixed(2)}</p></div><p className="text-xs text-muted-foreground mt-3">Live courier serviceability and rate quote verified; final carrier acceptance occurs when submitted.</p><div className="flex gap-3 mt-4">{uncertain?<Link className="text-primary underline" href="/operations/shipments">Check all shipments</Link>:<><button type="button" disabled={busy} onClick={()=>setReview(null)} className="border rounded px-3 py-2 text-xs">Back to edit</button><button type="button" disabled={busy} onClick={()=>void confirm()} className="inline-flex items-center gap-2 bg-primary text-primary-foreground rounded px-3 py-2 text-xs"><Check size={16}/>{busy?"Booking…":"Confirm credit booking"}</button></>}</div></section>}
 </>}
 </main>;
}
