import test from "node:test";
import assert from "node:assert/strict";
import {parseReportSchedules,reportActionPayload,parseReceiptLookup,receiptPrecheck,makeReceiptPayload,parseRupeeAmount,invoicePaise,validReceipt,receiptFailureNeedsReadback} from "./handover-gates.ts";
import {financeApprovalAllowed} from "./finance-approval.ts";
const A="11111111-1111-4111-8111-111111111111",B="22222222-2222-4222-8222-222222222222",OWNER="33333333-3333-4333-8333-333333333333",SID="44444444-4444-4444-8444-444444444444",INV="55555555-5555-4555-8555-555555555555",SHIP="66666666-6666-4666-8666-666666666666",RID="77777777-7777-4777-8777-777777777777";
const row={id:SID,owner_user_id:OWNER,client_id:A,recipient_email:"qa@example.test",frequency:"weekly",local_time:"09:00",time_zone:"Asia/Kolkata",state:"needs_review",next_run_at:null,updated_at:1760000000000,last_run_state:"needs_review",last_occurrence_at:1760000000000,last_reason_code:"EMAIL_SEND_OUTCOME_UNCERTAIN"};
const response={ok:true,data:[row],sender_ready:false,approved_recipients:["qa@example.test"],limited:false};
test("report schedules are client-scoped, strict, limited-state explicit and never synthesize delivery",()=>{
 const parsed=parseReportSchedules(response,A);assert.equal(parsed.rows.length,1);assert.equal(parsed.senderReady,false);
 assert.equal(parsed.rows[0].last_reason_code,"EMAIL_SEND_OUTCOME_UNCERTAIN");assert.equal(parsed.limited,false);
 assert.throws(()=>parseReportSchedules(response,B),/invalid or mismatched/);
 assert.throws(()=>parseReportSchedules({...response,data:[row,row]},A),/invalid or mismatched/);
 assert.throws(()=>parseReportSchedules({...response,data:undefined},A),/incomplete/);
 assert.throws(()=>parseReportSchedules({...response,sender_ready:undefined},A),/incomplete/);
 assert.throws(()=>parseReportSchedules({...response,data:[{...row,state:"sent"}]},A),/invalid or mismatched/);
 assert.equal(parseReportSchedules({...response,limited:true},A).limited,true);
});
test("administrator can pause active or explicitly acknowledge reviewed uncertainty only",()=>{
 assert.deepEqual(reportActionPayload({...row,state:"active"},A,"pause",false),{client_id:A,action:"pause"});
 assert.deepEqual(reportActionPayload(row,A,"acknowledge_review",true),{client_id:A,action:"acknowledge_review",reviewed:true});
 for(const [r,client,action,reviewed] of [[row,A,"acknowledge_review",false],[row,A,"pause",true],[row,A,"resume",true],[{...row,state:"paused"},A,"pause",true],[{...row,state:"active"},B,"pause",true]])assert.throws(()=>reportActionPayload(r,client,action,reviewed));
});
const ctx={id:INV,clientId:A,shipmentId:SHIP};
const invoice={id:INV,client_id:A,shipment_id:SHIP,invoice_number:"QA-001",amount:572.22,status:"pending",paid_at:null};
const lookup={enabled:true,invoice,receipt:null};
const evidence={amount:"572.22",reference:"utr-123456789",receivedOn:"2026-12-21",locator:"December statement, page 2, row 17",verified:true};
const receipt={id:RID,billing_id:INV,client_id:A,invoice_number:"QA-001",amount_paise:57222,reference:"UTR-123456789",received_on:"2026-12-21",evidence_locator:evidence.locator,actor_user_id:OWNER,recorded_at:"2026-12-22T10:00:00Z",status:"paid"};
test("credit eligibility requires matching link and explicit flag; disabled, settled, mismatched or incomplete lookup stays read only",()=>{
 const disabled=parseReceiptLookup({ok:true,data:{enabled:false,invoice}},ctx);
 assert.equal(receiptPrecheck(disabled),false);
 assert.equal(receiptPrecheck(parseReceiptLookup({ok:true,data:lookup},ctx)),true);
 assert.throws(()=>parseReceiptLookup({ok:true,data:lookup},{...ctx,clientId:B}),/mismatch/);
 assert.throws(()=>parseReceiptLookup({ok:true,data:{enabled:true,invoice}},ctx),/history/);
 assert.throws(()=>parseReceiptLookup({ok:true,data:{enabled:true,invoice,receipt:{...receipt,client_id:B}}},ctx),/history/);
 assert.equal(receiptPrecheck({...lookup,invoice:{...invoice,status:"paid",paid_at:"now"}}),false);
 assert.equal(receiptPrecheck({...lookup,invoice:{...invoice,status:"void"}}),false);
 assert.equal(financeApprovalAllowed("/finance/billing-invoices",invoice),false);
});
test("verified exact cleared receipt, stable minor units and safe non-secret evidence required; no generic payment status or wallet fields",()=>{
 assert.equal(invoicePaise(572.22),57222);assert.equal(invoicePaise(572.222),null);
 assert.equal(parseRupeeAmount("572.2"),57220);assert.equal(parseRupeeAmount("5.7222e2"),null);assert.equal(parseRupeeAmount("572.220"),null);
 const result=makeReceiptPayload(lookup,ctx,evidence,"2026-12-22");
 assert.deepEqual(result,{client_id:A,invoice_number:"QA-001",amount_paise:57222,payment_reference:"UTR-123456789",received_on:"2026-12-21",evidence_locator:evidence.locator,independently_verified:true});
 for(const bad of [{...evidence,amount:"572.23"},{...evidence,amount:"100"},{...evidence,verified:false},{...evidence,receivedOn:"2026-12-23"},{...evidence,receivedOn:"2026-02-30"},{...evidence,locator:"password: private"},{...evidence,locator:"account no: 1234567890"},{...evidence,locator:"x"},{...evidence,reference:"x"}])assert.throws(()=>makeReceiptPayload(lookup,ctx,bad,"2026-12-22"));
 assert.throws(()=>makeReceiptPayload({...lookup,enabled:false},ctx,evidence,"2026-12-22"));
 assert.throws(()=>makeReceiptPayload(lookup,{...ctx,id:SHIP},evidence,"2026-12-22"));
});
test("receipt readback must match exact invoice, amount and paid status; ambiguous responses require status readback",()=>{
 assert.equal(validReceipt(receipt,invoice),true);
 assert.equal(validReceipt({...receipt,amount_paise:57221},invoice),false);
 assert.throws(()=>parseReceiptLookup({ok:true,data:{enabled:true,invoice,receipt}},ctx),/do not agree/);
 const data=parseReceiptLookup({ok:true,data:{enabled:true,invoice:{...invoice,status:"paid",paid_at:"2026-12-22"},receipt}},ctx);
 assert.equal(data.receipt.id,RID);assert.equal(receiptPrecheck(data),false);
 for(const e of [new Error("timeout"),{status:408},{status:409},{status:503},{status:503,code:"CREDIT_RECEIPT_RETRY"}])assert.equal(receiptFailureNeedsReadback(e),true);
 assert.equal(receiptFailureNeedsReadback({status:400}),false);
});
