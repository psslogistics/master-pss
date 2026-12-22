export type Address={name:string;line:string;city:string;state:string;pincode:string;phone:string;email?:string};
export type Warehouse={id:string;client_id:string;name?:string;address?:string;city?:string;state?:string;pincode?:string;contact?:string;contact_name?:string;provider?:string;provider_account_id?:string;provider_status?:string;provider_reference?:string;provider_name?:string};
export type Account={id:string;provider:string;account_name:string;eligible_for_booking?:boolean;enabled?:boolean;status?:string;activation_status?:string};
export type Box={length:string;width:string;height:string;quantity:string};
export type BookingInput={clientId:string;accountId:string;warehouseId:string;origin:Address;destination:Address;orderId:string;invoiceReference:string;description:string;weight:string;pieces:string;value:string;boxes:Box[];risk:"owner"|"carrier";payment:"prepaid"|"cod"|"to_pay";appointment:boolean;csd:boolean;invoiceFiles:File[];ewayNo:string;ewayFile:File|null};
export type Quote={quote_id:string;client_id:string;provider_account_id:string;total:number;chargeableWeightKg:number;serviceability_provenance?:string};
const MB=1024*1024;
export const emptyAddress=():Address=>({name:"",line:"",city:"",state:"",pincode:"",phone:"",email:""});
export const emptyBox=():Box=>({length:"",width:"",height:"",quantity:"1"});
export function normalizedPhone(value:string) {
  const digits=value.replace(/[^0-9]/g,"");
  if(digits.length===10)return digits;
  if(digits.length===12&&digits.startsWith("91"))return digits.slice(2);
  return "";
}
export const validAddress=(a:Address)=>Boolean(a.name.trim()&&a.line.trim()&&a.city.trim()&&a.state.trim()&&/^\d{6}$/.test(a.pincode.trim())&&normalizedPhone(a.phone)&&(!a.email||/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email.trim())));
export function addressForWarehouse(w:Warehouse):Address {return {name:w.contact_name||w.name||"",line:w.address||"",city:w.city||"",state:w.state||"",pincode:w.pincode||"",phone:w.contact||"",email:""}}
export function exactWarehouses(rows:Warehouse[],clientId:string,accountId:string) {
  return rows.filter(w=>w.client_id===clientId&&w.provider==="delhivery"&&w.provider_account_id===accountId&&w.provider_status==="active"&&Boolean(w.provider_reference?.trim())&&validAddress(addressForWarehouse(w)));
}
export function matchingWarehouse(w:Warehouse,input:BookingInput) {
  const expected=addressForWarehouse(w);
  return exactWarehouses([w],input.clientId,input.accountId).length===1&&["line","city","state","pincode"].every(k=>String(expected[k as keyof Address]).trim()===String(input.origin[k as keyof Address]).trim());
}
function validDocument(file:File) {return file.size>0&&file.size<=10*MB&&file.name.length<=200&&Boolean(documentType(file))}
function documentType(file:File) {
  const fromName=/\.pdf$/i.test(file.name)?"application/pdf":/\.jpe?g$/i.test(file.name)?"image/jpeg":/\.png$/i.test(file.name)?"image/png":null;
  return fromName&&(!file.type||file.type===fromName||file.type==="application/octet-stream")?fromName:null;
}
const positive=(value:string,maximum=Infinity)=>Number.isFinite(Number(value))&&Number(value)>0&&Number(value)<=maximum;
export function validateBooking(b:BookingInput):string|null {
  if(!b.clientId||!b.accountId)return "Select a client and booking-ready Delhivery courier account.";
  if(!validAddress(b.origin)||!validAddress(b.destination))return "Complete both addresses, names, PIN codes and valid telephone numbers.";
  if(!b.invoiceReference.trim()||b.invoiceReference.trim().length>80||b.orderId.trim().length>80)return "Enter an invoice reference and optional order ID, up to 80 characters each.";
  if(!b.description.trim()||b.description.trim().length>500)return "Enter a shipment description (up to 500 characters).";
  if(!positive(b.weight,100000)||!positive(b.value)||!positive(b.pieces,10000)||!Number.isInteger(Number(b.pieces)))return "Weight, invoice value and 1–10,000 whole boxes are required.";
  const boxes=b.boxes;
  if(!boxes.length||boxes.length>100||boxes.some(d=>![d.length,d.width,d.height].every(x=>positive(x))||!positive(d.quantity,10000)||!Number.isInteger(Number(d.quantity)))||boxes.reduce((n,d)=>n+Number(d.quantity),0)!==Number(b.pieces))return "Enter positive box dimensions; grouped quantities must equal shipment pieces.";
  if(!b.invoiceFiles.length||b.invoiceFiles.some(f=>!validDocument(f))||b.invoiceFiles.reduce((sum,f)=>sum+f.size,0)>20*MB)return "Attach valid invoice PDF/JPG/PNG files, up to 10 MB each and 20 MB total.";
  if(Number(b.value)>=50000&&(!/^\d{12}$/.test(b.ewayNo.trim())||!b.ewayFile||!validDocument(b.ewayFile)))return "A 12-digit E-Way Bill number and valid document are required at ₹50,000 or more.";
  if(b.invoiceFiles.reduce((sum,f)=>sum+f.size,0)+(Number(b.value)>=50000?(b.ewayFile?.size??0):0)>22*MB)return "Combined invoice and E-Way Bill files must not exceed 22 MB.";
  return null;
}
const check=(b:BookingInput)=>{const issue=validateBooking(b);if(issue)throw new Error(issue)};
const dimensions=(b:BookingInput)=>b.boxes.map(d=>({length:Number(d.length),width:Number(d.width),height:Number(d.height),quantity:Number(d.quantity)}));
const commercial=(b:BookingInput)=>({risk_type:b.risk,payment_mode:b.payment,appointment_delivery:b.appointment,csd_army_mall:b.csd});
const cleanAddress=(a:Address)=>({name:a.name.trim(),line:a.line.trim(),city:a.city.trim(),state:a.state.trim(),pincode:a.pincode.trim(),phone:normalizedPhone(a.phone),...(a.email?.trim()?{email:a.email.trim()}:{})});
export function quotePayload(b:BookingInput){
  check(b);return {client_id:b.clientId,provider_account_id:b.accountId,warehouse_id:b.warehouseId||undefined,origin_pincode:b.origin.pincode,destination_pincode:b.destination.pincode,origin_city:b.origin.city,destination_city:b.destination.city,origin_state:b.origin.state,destination_state:b.destination.state,actual_weight_kg:Number(b.weight),dimensions:dimensions(b),invoice_value:Number(b.value),...commercial(b)};
}
export function preflightPayload(b:BookingInput) {check(b);return {client_id:b.clientId,provider_account_id:b.accountId,warehouse_id:b.warehouseId,origin_address:cleanAddress(b.origin),destination_address:cleanAddress(b.destination),payment_mode:b.payment}}
export function matchingQuote(q:Quote,b:BookingInput){return Boolean(q?.quote_id&&q.client_id===b.clientId&&q.provider_account_id===b.accountId&&Number.isFinite(q.total)&&q.total>0&&Number.isFinite(q.chargeableWeightKg)&&q.chargeableWeightKg>0)}
export async function encodeBookingDocument(file:File) {
 const type=documentType(file);if(!type||!validDocument(file))throw new Error("Invalid booking document: "+file.name);
 const bytes=new Uint8Array(await file.arrayBuffer());const valid=type==="application/pdf"?bytes[0]===37&&bytes[1]===80&&bytes[2]===68&&bytes[3]===70&&bytes[4]===45:type==="image/jpeg"?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:[137,80,78,71,13,10,26,10].every((x,i)=>bytes[i]===x);
 if(!valid)throw new Error("Invalid file content: "+file.name);
 let binary="";for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return {name:file.name,content_type:type,body_base64:btoa(binary)};
}
export async function bookingPayload(b:BookingInput,q:Quote) {
 check(b);if(!matchingQuote(q,b))throw new Error("The reviewed quote does not match this client and courier.");
 const invoice_documents=await Promise.all(b.invoiceFiles.map(encodeBookingDocument));
 const eway=Number(b.value)>=50000?{e_waybill_no:b.ewayNo.trim(),eway_document:await encodeBookingDocument(b.ewayFile!)}:{};
 return {client_id:b.clientId,provider:"delhivery",provider_account_id:b.accountId,warehouse_id:b.warehouseId||undefined,order_id:b.orderId.trim()||b.invoiceReference.trim(),invoice_reference:b.invoiceReference.trim(),document_mode:"invoice",description:b.description.trim(),origin:b.origin.city.trim(),destination:b.destination.city.trim(),origin_address:cleanAddress(b.origin),destination_address:cleanAddress(b.destination),consignor:b.origin.name.trim(),consignee:b.destination.name.trim(),total_weight_kg:Number(b.weight),pieces:Number(b.pieces),declared_value:Number(b.value),dimensions:dimensions(b),invoice_documents,pricing_quote_id:q.quote_id,...commercial(b),...eway};
}
export type Candidate={id:string;awb?:string|null;lr_number?:string|null;pss_reference?:string|null;order_id?:string|null;pieces?:number;total_weight_kg?:number};
export type Slot={date:string;slots:string[]};
export type PickupInput={clientId:string;accountId:string;warehouseId:string;address:Address;date:string;window:string;mode:"manifested"|"standalone";ids:string[];awbs:string;pieces:string;weight:string;notes:string};
export function pickupQuery(p:PickupInput){return new URLSearchParams({client_id:p.clientId,provider:"delhivery",provider_account_id:p.accountId,pincode:p.address.pincode.trim(),...(p.warehouseId?{warehouse_id:p.warehouseId}:{}),pickup_line:p.address.line.trim(),city:p.address.city.trim(),state:p.address.state.trim()}).toString()}
export function validatePickup(p:PickupInput,candidates:Candidate[],slots:Slot[]):string|null {
 if(!p.clientId||!p.accountId||!validAddress(p.address))return "Select client, account, and complete pickup contact details.";
 if(!slots.some(s=>s.date===p.date&&s.slots.includes(p.window)))return "Select a current requested date and time window.";
 if(p.mode==="manifested"){
  const unique=new Set(p.ids);
  if(!unique.size||unique.size!==p.ids.length||unique.size>100||!p.ids.every(id=>candidates.some(c=>c.id===id&&c.awb)))return "Select 1–100 eligible manifested shipments with an AWB.";
 }else if(!p.awbs.trim()||p.awbs.split(/[\s,]+/).filter(Boolean).length>100||!positive(p.pieces,10000)||!Number.isInteger(Number(p.pieces))||!positive(p.weight,100000))return "Enter AWB(s), positive whole pieces and total weight.";
 return null;
}
export function pickupPayload(p:PickupInput,candidates:Candidate[],slots:Slot[]) {
 const issue=validatePickup(p,candidates,slots);if(issue)throw new Error(issue);
 const selected=candidates.filter(c=>p.ids.includes(c.id));
 const a=cleanAddress(p.address);
 return {client_id:p.clientId,provider:"delhivery",provider_account_id:p.accountId,warehouse_id:p.warehouseId||undefined,requested_date:p.date,requested_time_slot:p.window,pickup_address:a.line,pickup_line:a.line,contact_name:a.name,contact_phone:a.phone,contact_email:p.address.email?.trim()||undefined,city:a.city,state:a.state,pincode:a.pincode,country:"India",notes:p.notes.trim()||undefined,...(p.mode==="manifested"?{selection_mode:"manifested",shipment_ids:p.ids,pieces:selected.reduce((sum,c)=>sum+Number(c.pieces??0),0),total_weight_kg:selected.reduce((sum,c)=>sum+Number(c.total_weight_kg??0),0)}:{selection_mode:"standalone",awb_number:[...new Set(p.awbs.split(/[\s,]+/).filter(Boolean))],pieces:Number(p.pieces),total_weight_kg:Number(p.weight)})};
}
export function shipmentWeightLabel(raw:Record<string,unknown>) {
 const value=raw.weight_override_kg??raw.total_weight_kg;
 if(value===null||value===undefined||value==="")return "Unavailable";
 const n=Number(value);return Number.isFinite(n)&&n>0?`${n} kg`:"Unavailable";
}

export function providerPdfCopies(value:unknown,depth=0):Uint8Array[]{
 if(depth>8||!value||typeof value!=="object")return [];
 if(Array.isArray(value))return value.flatMap(v=>providerPdfCopies(v,depth+1));
 const record=value as Record<string,unknown>;
 const direct=["content_base64","base64","data"].flatMap(k=>{
  if(typeof record[k]!=="string")return [];
  const raw=String(record[k]).replace(/^data:application\/pdf;base64,/i,"").replace(/\s/g,"");
  if(raw.length>30*1024*1024||!raw||!/^[A-Za-z0-9+/=]+$/.test(raw))return [];
  try{const bytes=Uint8Array.from(atob(raw),v=>v.charCodeAt(0));return [37,80,68,70,45].every((x,i)=>bytes[i]===x)?[bytes]:[]}catch{return []}
 });
 return direct.length?direct:Object.values(record).flatMap(v=>providerPdfCopies(v,depth+1));
}

export function uncertainOperation(error:unknown) {
 if(!error||typeof error!=="object"||!("status" in error))return true;
 const status=Number(error.status);
 const code="code" in error?String(error.code??""):"";
 return !status||status===408||status>=500||/^(BOOKING_IN_PROGRESS|BILLING_FAILED|BILLING_DEFERRED|PROVIDER_TIMEOUT|PROVIDER_REQUEST_FAILED|PICKUP_IN_PROGRESS)$/.test(code);
}
