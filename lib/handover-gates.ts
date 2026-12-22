export type ReportScheduleState="active"|"paused"|"needs_review";
export type ReportSchedule={id:string;owner_user_id:string;client_id:string;recipient_email:string;frequency:"daily"|"weekly"|"monthly";local_time:string;time_zone:string;state:ReportScheduleState;next_run_at:number|null;last_run_state?:string|null;last_occurrence_at?:number|null;last_reason_code?:string|null;updated_at:number};
export type ReportScheduleResult={ok?:boolean;data?:unknown;sender_ready?:boolean;approved_recipients?:unknown;limited?:boolean};
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const email=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const safeTime=(v:unknown)=>v===null||(typeof v==="number"&&Number.isFinite(v)&&v>=0&&v<=8_640_000_000_000_000);
export function parseReportSchedules(value:ReportScheduleResult,clientId:string) {
 if(!uuid.test(clientId)||value.ok!==true||!Array.isArray(value.data)||typeof value.sender_ready!=="boolean"||!Array.isArray(value.approved_recipients)||value.approved_recipients.some(x=>typeof x!=="string"||!email.test(x)))throw Error("The report schedule service returned incomplete data.");
 const ids=new Set<string>();
 const rows:ReportSchedule[]=value.data.map(item=>{
  if(!item||typeof item!=="object")throw Error("Invalid schedule record.");
  const r=item as ReportSchedule;
  if(!uuid.test(r.id)||ids.has(r.id)||r.client_id!==clientId||!uuid.test(r.owner_user_id)||!email.test(r.recipient_email)||!["daily","weekly","monthly"].includes(r.frequency)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.local_time)||typeof r.time_zone!=="string"||!["paused","active","needs_review"].includes(r.state)||!safeTime(r.next_run_at)||!safeTime(r.updated_at)||!Number.isFinite(r.updated_at)||!(r.last_occurrence_at===undefined||safeTime(r.last_occurrence_at))||!(r.last_run_state==null||typeof r.last_run_state==="string")||!(r.last_reason_code==null||typeof r.last_reason_code==="string"))throw Error("The report schedule service returned an invalid or mismatched client record.");
  ids.add(r.id);return r;
 });
 return {rows,senderReady:value.sender_ready,approvedRecipients:value.approved_recipients as string[],limited:value.limited===true};
}
export type ReportAction="pause"|"acknowledge_review";
export function reportActionPayload(row:ReportSchedule,clientId:string,action:ReportAction,reviewed:boolean){
 if(!uuid.test(clientId)||row.client_id!==clientId||!uuid.test(row.id))throw Error("Select the correct client and report schedule.");
 if(action==="pause"&&row.state==="active")return {client_id:clientId,action};
 if(action==="acknowledge_review"&&row.state==="needs_review"&&reviewed)return {client_id:clientId,action,reviewed:true};
 throw Error("This action is unavailable or explicit review acknowledgement is missing.");
}

export type CreditInvoice={id:string;client_id:string;shipment_id:string;invoice_number:string;amount:number;status:string;paid_at:string|null};
export type CreditReceipt={id:string;billing_id:string;client_id:string;invoice_number:string;amount_paise:number;reference:string;received_on:string;evidence_locator:string;actor_user_id:string;recorded_at:string;status:"paid"};
export type ReceiptLookup={enabled:boolean;invoice:CreditInvoice;receipt?:CreditReceipt|null};
export type InvoiceContext={id:string;clientId:string;shipmentId:string};
export type Evidence={amount:string;reference:string;receivedOn:string;locator:string;verified:boolean};
export function invoicePaise(amount:number) {
 if(!Number.isFinite(amount)||amount<=0)return null;
 const paise=Math.round(amount*100);
 return Number.isSafeInteger(paise)&&Math.abs(amount*100-paise)<0.00001?paise:null;
}
export function parseRupeeAmount(raw:string) {
 if(!/^\d{1,13}(\.\d{1,2})?$/.test(raw.trim()))return null;
 const [whole,decimal=""]=raw.trim().split(".");
 const cents=Number(whole)*100+Number(decimal.padEnd(2,"0"));
 return Number.isSafeInteger(cents)&&cents>0?cents:null;
}
export function validReceipt(r:unknown,invoice:CreditInvoice):r is CreditReceipt {
 if(!r||typeof r!=="object")return false;
 const v=r as CreditReceipt;
 return uuid.test(v.id)&&v.billing_id===invoice.id&&v.client_id===invoice.client_id&&v.invoice_number===invoice.invoice_number&&v.amount_paise===invoicePaise(invoice.amount)&&v.status==="paid"&&typeof v.reference==="string"&&/^[A-Z0-9][A-Z0-9-]{5,79}$/.test(v.reference)&&typeof v.received_on==="string"&&validDate(v.received_on,"9999-12-31")&&typeof v.evidence_locator==="string"&&v.evidence_locator.length>=8&&v.evidence_locator.length<=240&&uuid.test(v.actor_user_id)&&typeof v.recorded_at==="string"&&Boolean(v.recorded_at);
}
export function parseReceiptLookup(response:unknown,ctx:InvoiceContext):ReceiptLookup {
 if(!response||typeof response!=="object")throw Error("Incomplete receipt service response.");
 const r=response as {ok?:boolean;data?:ReceiptLookup};
 const invoice=r.data?.invoice;
 if(r.ok!==true||typeof r.data?.enabled!=="boolean"||!invoice||invoice.id!==ctx.id||invoice.client_id!==ctx.clientId||invoice.shipment_id!==ctx.shipmentId||typeof invoice.invoice_number!=="string"||!invoice.invoice_number.trim()||typeof invoice.status!=="string"||invoicePaise(invoice.amount)===null||!(invoice.paid_at===null||typeof invoice.paid_at==="string"))throw Error("The Finance receipt service returned missing or mismatched invoice data.");
 if(r.data.enabled){
  if(!Object.hasOwn(r.data,"receipt")||!(r.data.receipt===null||validReceipt(r.data.receipt,invoice)))throw Error("The receipt history is incomplete or does not match this invoice.");
  if(r.data.receipt&&!(invoice.status==="paid"&&invoice.paid_at))throw Error("The receipt and invoice status do not agree. Contact Finance.");
 }
 return r.data;
}
export function receiptPrecheck(lookup:ReceiptLookup|null) {
 if(!lookup||lookup.enabled!==true||lookup.receipt!==null||lookup.invoice.status!=="pending"||lookup.invoice.paid_at!==null||invoicePaise(lookup.invoice.amount)===null)return false;
 return true;
}
function validDate(date:string,today:string) {
 return /^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date&&date<=today;
}
export function makeReceiptPayload(lookup:ReceiptLookup,ctx:InvoiceContext,evidence:Evidence,today=new Date().toISOString().slice(0,10)){
 if(!receiptPrecheck(lookup)||lookup.invoice.id!==ctx.id||lookup.invoice.client_id!==ctx.clientId||lookup.invoice.shipment_id!==ctx.shipmentId)throw Error("This invoice is not ready for Finance receipt review.");
 const amount=parseRupeeAmount(evidence.amount),reference=evidence.reference.trim().toUpperCase(),locator=evidence.locator.trim();
 if(amount===null||amount!==invoicePaise(lookup.invoice.amount))throw Error("Cleared payment amount must exactly match the full invoice total.");
 if(!/^[A-Z0-9][A-Z0-9-]{5,79}$/.test(reference))throw Error("Enter a normalized unique bank transaction reference (6–80 letters, digits or hyphens).");
 if(!validDate(evidence.receivedOn,today))throw Error("Enter a valid cleared date, no later than today.");
 if(locator.length<8||locator.length>240||/[\r\n]/.test(locator)||/(?:password|pin|api[_ -]?key|secret|token|account(?:\s*(?:number|no\.?))?)\s*[:=]\s*\S+|\b\d{9,}\b/i.test(locator))throw Error("Use a non-secret statement location (8–240 characters), not account numbers or credentials.");
 if(!evidence.verified)throw Error("Independent cleared bank statement review must be explicitly confirmed by Finance.");
 return {client_id:lookup.invoice.client_id,invoice_number:lookup.invoice.invoice_number,amount_paise:amount,payment_reference:reference,received_on:evidence.receivedOn,evidence_locator:locator,independently_verified:true};
}
export function receiptFailureNeedsReadback(error:unknown) {
 const status=error&&typeof error==="object"&&"status" in error?Number(error.status):0;
 const code=error&&typeof error==="object"&&"code" in error?String(error.code??""):"";
 return !status||status===408||status===409||status>=500||code==="CREDIT_RECEIPT_RETRY";
}
