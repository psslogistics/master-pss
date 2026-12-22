"use client";
import { useEffect,useRef,useState } from "react";
import { Field,Modal,inputClass } from "@/components/admin/ui";
import { pssApi } from "@/lib/pss-api";
import { addressForWarehouse,emptyAddress,exactWarehouses,pickupPayload,pickupQuery,validAddress,validatePickup,type Account,type Candidate,type PickupInput,type Slot,type Warehouse } from "@/lib/master-operations";
const initial=():PickupInput=>({clientId:"",accountId:"",warehouseId:"",address:emptyAddress(),date:"",window:"",mode:"manifested",ids:[],awbs:"",pieces:"1",weight:"",notes:""});
const message=(e:unknown,fallback:string)=>e instanceof Error?e.message:fallback;
type Props={clients:{id:string;name:string;status?:string}[];onClose():void;onSaved(notice:string):void};
export default function MasterPickupForm({clients,onClose,onSaved}:Props){
 const [input,setInput]=useState<PickupInput>(initial);
 const [accounts,setAccounts]=useState<Account[]>([]);
 const [warehouses,setWarehouses]=useState<Warehouse[]>([]);
 const [loadedClient,setLoadedClient]=useState("");
 const [slots,setSlots]=useState<Slot[]>([]);
 const [candidates,setCandidates]=useState<Candidate[]>([]);
 const [availabilityKey,setAvailabilityKey]=useState("");
 const [lookupError,setLookupError]=useState("");
 const [availabilityError,setAvailabilityError]=useState("");
 const [error,setError]=useState("");
 const [lookupRetry,setLookupRetry]=useState(0);
 const [availabilityRetry,setAvailabilityRetry]=useState(0);
 const [busy,setBusy]=useState(false);
 const [uncertain,setUncertain]=useState(false);
 const lock=useRef(false);
 const attempt=useRef("");
 const set=<K extends keyof PickupInput>(k:K,v:PickupInput[K])=>setInput(old=>({...old,[k]:v}));
 const eligible=loadedClient===input.clientId?accounts:[];
 const readyWarehouses=exactWarehouses(warehouses,input.clientId,input.accountId);
 const lookupLoading=!!input.clientId&&loadedClient!==input.clientId;
 const query=pickupQuery(input);
 const validLocation=Boolean(input.clientId&&input.accountId&&validAddress(input.address)&&eligible.some(a=>a.id===input.accountId));
 const currentKey=validLocation?query:"";
 const availabilityLoading=!!currentKey&&availabilityKey!==currentKey;
 const currentSlots=currentKey&&availabilityKey===currentKey?slots:[];
 const currentCandidates=currentKey&&availabilityKey===currentKey?candidates:[];
 useEffect(()=>{
   if(!input.clientId)return;
   let current=true;
   Promise.all([pssApi<{data:Account[]}>(`/v1/provider-account-policies?client_id=${encodeURIComponent(input.clientId)}`,{cache:"no-store"}),pssApi<{data:Warehouse[]}>(`/v1/warehouses?client_id=${encodeURIComponent(input.clientId)}&limit=200`,{cache:"no-store"})]).then(([a,w])=>{
     if(!current)return;if(!Array.isArray(a.data)||!Array.isArray(w.data))throw Error("Incomplete pickup configuration.");
     setAccounts(a.data.filter(x=>x.provider==="delhivery"&&x.eligible_for_booking===true));setWarehouses(w.data.filter(x=>x.client_id===input.clientId));setLoadedClient(input.clientId);setLookupError("");
   }).catch(e=>{if(current){setAccounts([]);setWarehouses([]);setLoadedClient(input.clientId);setLookupError(message(e,"Pickup configuration unavailable."));}});
   return()=>{current=false};
 },[input.clientId,lookupRetry]);
 useEffect(()=>{
   if(!currentKey)return;
   let current=true;
   // Debounce typed address updates, then key both results to the exact
   // account and pickup location. Never reuse a previous client's candidates.
   const timer=window.setTimeout(()=>{
    void Promise.all([pssApi<{data?:{dates?:Slot[]}}>(`/v1/pickup-slots?${currentKey}`,{cache:"no-store"}),pssApi<{data?:Candidate[]}>(`/v1/pickup-candidates?${currentKey}`,{cache:"no-store"})]).then(([s,c])=>{
      if(!current)return;if(!Array.isArray(s.data?.dates)||!Array.isArray(c.data))throw Error("Incomplete pickup windows or shipment candidates.");
      setSlots(s.data.dates.filter(d=>typeof d.date==="string"&&Array.isArray(d.slots)));setCandidates(c.data.filter(x=>x.id&&x.awb));setAvailabilityKey(currentKey);setAvailabilityError("");
      setInput(v=>({...v,date:"",window:"",ids:[]}));
    }).catch(e=>{if(current){setSlots([]);setCandidates([]);setAvailabilityKey(currentKey);setAvailabilityError(message(e,"Pickup windows or manifested shipments unavailable."));}});
   },350);
   return()=>{current=false;window.clearTimeout(timer)};
 },[currentKey,availabilityRetry]);
 function clearAvailability(){setAvailabilityKey("");setCandidates([]);setSlots([]);setAvailabilityError("");setAvailabilityRetry(n=>n+1);attempt.current=""}
 function selectClient(clientId:string){setInput({...initial(),clientId});setLoadedClient("");setLookupError("");setAccounts([]);setWarehouses([]);clearAvailability()}
 function selectAccount(accountId:string){setInput(v=>({...v,accountId,warehouseId:"",address:emptyAddress(),date:"",window:"",ids:[],awbs:""}));clearAvailability()}
 function selectWarehouse(id:string){const found=readyWarehouses.find(w=>w.id===id);setInput(v=>({...v,warehouseId:found?.id??"",address:found?addressForWarehouse(found):emptyAddress(),date:"",window:"",ids:[],awbs:""}));clearAvailability()}
 const chosen=currentCandidates.filter(c=>input.ids.includes(c.id));
 const valid=validatePickup(input,currentCandidates,currentSlots);
 async function submit(){
  if(lock.current||uncertain)return;setError("");
  if(valid||!validLocation||availabilityLoading||lookupLoading){setError(valid??"Refresh pickup configuration.");return}
  if(!clients.some(c=>c.id===input.clientId&&c.status!=="On hold")){setError("Choose an active client.");return}
  lock.current=true;setBusy(true);
  let posted=false;
  try{
    if(input.warehouseId){
      const {data:w}=await pssApi<{data:Warehouse}>(`/v1/warehouses/${encodeURIComponent(input.warehouseId)}`,{cache:"no-store"});
      const selected=readyWarehouses.find(r=>r.id===input.warehouseId);
      if(!selected||w.id!==selected.id||!exactWarehouses([{...w,client_id:w.client_id??selected.client_id}],input.clientId,input.accountId).length||["line","city","state","pincode"].some(k=>String(addressForWarehouse(w)[k as keyof ReturnType<typeof emptyAddress>]).trim()!==String(input.address[k as keyof ReturnType<typeof emptyAddress>]).trim()))throw Error("Saved warehouse is not verified or its pickup details changed.");
    }
    const body=pickupPayload(input,currentCandidates,currentSlots);
    if(!attempt.current)attempt.current=crypto.randomUUID();
    posted=true;
    const r=await pssApi<{ok?:boolean;data?:{id:string;status?:string;provider_reference?:string|null}}>("/v1/pickups",{method:"POST",headers:{"Idempotency-Key":attempt.current},body:JSON.stringify(body)});
    if(r.ok!==true||!r.data?.id)throw Error("The response did not confirm a pickup reference.");
    onSaved(`Pickup ${r.data.id} recorded with status ${r.data.status??"unknown"}${r.data.provider_reference?" · courier reference "+r.data.provider_reference:" · carrier reference not yet returned"}.`);
  }catch(e){
    const status=e&&typeof e==="object"&&"status" in e?Number(e.status):0;
    const unknown=posted&&(!status||status===408||status>=500);
    if(unknown)setUncertain(true);
    else attempt.current="";
    setError(message(e,"Pickup request could not be confirmed.")+(unknown?" Check the pickup register before making another request.":""));
  }finally{lock.current=false;setBusy(false)}
 }
 return <Modal open onClose={()=>{if(!lock.current)onClose()}} title="Schedule Delhivery pickup" description="Select booked shipments from the same pickup location and courier account, or enter explicit AWBs. Requested windows are not a carrier guarantee." size="lg">
 {error&&<p role="alert" className="bg-destructive/10 text-destructive rounded p-3 text-sm">{error}</p>}
 <form onSubmit={e=>{e.preventDefault();void submit()}} className="space-y-4">
 <fieldset disabled={busy||uncertain} className="space-y-4">
 <div className="grid gap-3 sm:grid-cols-2"><Field label="Client"><select required className={inputClass} value={input.clientId} onChange={e=>selectClient(e.target.value)}><option value="">Choose client</option>{clients.filter(c=>c.status!=="On hold").map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></Field><Field label="Courier account"><select required className={inputClass} value={input.accountId} disabled={lookupLoading||!eligible.length} onChange={e=>selectAccount(e.target.value)}><option value="">{lookupLoading?"Loading…":"Choose Delhivery account"}</option>{eligible.map(a=><option key={a.id} value={a.id}>{a.account_name}</option>)}</select></Field><Field label="Saved warehouse (optional)"><select className={inputClass} value={input.warehouseId} disabled={!input.accountId} onChange={e=>selectWarehouse(e.target.value)}><option value="">Enter pickup manually</option>{readyWarehouses.map(w=><option key={w.id} value={w.id}>{w.name??w.id} · {w.pincode}</option>)}</select></Field></div>
 {lookupError&&<p role="alert" className="text-destructive text-sm">{lookupError} <button type="button" className="underline" onClick={()=>{setLoadedClient("");setLookupRetry(r=>r+1)}}>Retry</button></p>}
 <fieldset disabled={!!input.warehouseId} className="grid gap-3 sm:grid-cols-2">{(["name","line","city","state","pincode","phone","email"] as const).map(k=><Field key={k} label={{name:"Pickup contact",line:"Pickup address",city:"City",state:"State",pincode:"PIN code",phone:"Phone",email:"Email (optional)"}[k]}><input required={k!=="email"} className={inputClass} value={input.address[k]??""} onChange={e=>{const val=k==="pincode"?e.target.value.replace(/\D/g,"").slice(0,6):e.target.value;setInput(v=>({...v,address:{...v.address,[k]:val},date:"",window:"",ids:[]}));clearAvailability()}}/></Field>)}</fieldset>
 <div className="grid gap-3 sm:grid-cols-2"><Field label="Pickup date"><select required disabled={availabilityLoading||!currentSlots.length} value={input.date} className={inputClass} onChange={e=>{setInput(v=>({...v,date:e.target.value,window:""}));attempt.current=""}}><option value="">Choose request date</option>{currentSlots.map(d=><option key={d.date}>{d.date}</option>)}</select></Field><Field label="Requested pickup window"><select required disabled={!input.date||availabilityLoading} value={input.window} className={inputClass} onChange={e=>set("window",e.target.value)}><option value="">Choose window</option>{currentSlots.find(s=>s.date===input.date)?.slots.map(s=><option key={s}>{s}</option>)}</select></Field></div>
 {availabilityLoading&&<p role="status" className="text-xs">Checking current pickup candidates and requested windows…</p>}{availabilityError&&<p role="alert" className="text-destructive text-sm">{availabilityError} <button type="button" className="underline" onClick={()=>{setAvailabilityKey("");setAvailabilityRetry(r=>r+1)}}>Retry</button></p>}
 <Field label="Pickup selection mode"><select className={inputClass} value={input.mode} onChange={e=>setInput(v=>({...v,mode:e.target.value as PickupInput["mode"],ids:[],awbs:""}))}><option value="manifested">Manifested shipments (recommended)</option><option value="standalone">Enter AWB(s) directly</option></select></Field>
 {input.mode==="manifested"?<section className="rounded border p-3 max-h-64 overflow-auto"><h3 className="font-semibold text-sm">Eligible booked shipments ({currentCandidates.length} loaded)</h3>{currentCandidates.length?currentCandidates.map(c=><label className="flex gap-2 mt-2 text-sm" key={c.id}><input type="checkbox" disabled={input.ids.length>=100&&!input.ids.includes(c.id)} checked={input.ids.includes(c.id)} onChange={e=>set("ids",e.target.checked?[...input.ids,c.id]:input.ids.filter(id=>id!==c.id))}/><span>{c.pss_reference||c.order_id||c.id} · AWB {c.awb} · {c.pieces??"?"} boxes, {c.total_weight_kg??"?"} kg</span></label>):<p className="text-sm text-muted-foreground mt-2">Choose a complete pickup address and account. No eligible shipments were returned for the current selection yet.</p>}<p className="mt-3 text-xs">Selected {chosen.length}: {chosen.reduce((n,c)=>n+Number(c.pieces??0),0)} pieces · {chosen.reduce((n,c)=>n+Number(c.total_weight_kg??0),0)} kg. Worker recalculates linked totals before submission.</p></section>:<div className="grid gap-3 sm:grid-cols-2"><Field label="Existing Delhivery AWBs (comma/space separated)"><input required className={inputClass} value={input.awbs} onChange={e=>set("awbs",e.target.value)}/></Field><Field label="Pieces"><input required className={inputClass} type="number" min="1" value={input.pieces} onChange={e=>set("pieces",e.target.value)}/></Field><Field label="Total weight (kg)"><input required className={inputClass} type="number" min="0.1" step="any" value={input.weight} onChange={e=>set("weight",e.target.value)}/></Field></div>}
 <Field label="Notes (optional)"><textarea className="rounded-lg border border-input p-2 w-full" maxLength={2000} value={input.notes} onChange={e=>set("notes",e.target.value)}/></Field>
 </fieldset>
 <p className="text-xs text-muted-foreground">Pickup scheduling requires the same account and physical pickup address. The courier can accept or reschedule the selected request window.</p>
 <div className="flex justify-end gap-2"><button type="button" disabled={busy} className="border rounded px-3 py-2" onClick={onClose}>{uncertain?"Close and inspect pickups":"Cancel"}</button><button type="submit" disabled={busy||uncertain||Boolean(valid)||!validLocation||availabilityLoading||lookupLoading} className="rounded bg-primary px-3 py-2 text-primary-foreground disabled:opacity-50">{busy?"Requesting pickup…":"Schedule pickup"}</button></div>
 </form></Modal>;
}
