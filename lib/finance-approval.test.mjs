import assert from "node:assert/strict";
import test from "node:test";
import { financeApprovalAllowed, financeApprovalNotice } from "./finance-approval.ts";
const billing="/finance/billing-invoices", wallet="/finance/wallets";
test("manual pending adjustments retain approval but credit shipment invoices do not",()=>{
  assert.equal(financeApprovalAllowed(wallet,{status:"pending"}),true);
  assert.equal(financeApprovalAllowed(billing,{status:"pending",shipment_id:null,paid_at:null}),true);
  assert.equal(financeApprovalAllowed(billing,{status:"pending",shipment_id:"shipment",paid_at:null}),false);
  assert.equal(financeApprovalAllowed(billing,{status:"pending"}),false);
  assert.equal(financeApprovalAllowed(billing,{status:"pending",shipment_id:null,paid_at:"2026-12-22"}),false);
});
test("paid, approved, posted, void and cancelled records cannot be approved again",()=>{
  for(const status of ["paid","approved","posted","void","cancelled","rejected"]){
    assert.equal(financeApprovalAllowed(wallet,{status}),false);
    assert.equal(financeApprovalAllowed(billing,{status,shipment_id:null,paid_at:null}),false);
  }
  assert.equal(financeApprovalAllowed(wallet,undefined),false);
  assert.equal(financeApprovalAllowed("/operations/shipments",{status:"pending"}),false);
});
test("copy separates manual approval from actual payment",()=>{
  assert.match(financeApprovalNotice(wallet,{status:"pending"}),/available wallet balance/);
  assert.match(financeApprovalNotice(billing,{status:"pending",shipment_id:null,paid_at:null}),/never records payment/);
  assert.match(financeApprovalNotice(billing,{status:"pending",shipment_id:"s",paid_at:null}),/reconciliation/);
});

test("Master invoice creation requires a valid number and an actual date, never a wallet direction", async()=>{
 const {financeRequest}=await import("./finance-approval.ts");
 const form={client:"c",amount:"2.50",invoiceNumber:"inv-01/01",direction:"Debit",reason:"test"};
 assert.deepEqual(financeRequest(billing,form),{client_id:"c",amount:2.5,invoice_number:"INV-01/01",due_date:undefined});
 for(const invoiceNumber of ["","/","INV-PENDING-REFERENCE","<invalid>","z".repeat(51)]) assert.throws(()=>financeRequest(billing,{...form,invoiceNumber}));
 assert.throws(()=>financeRequest(billing,{...form,dueDate:"2027-02-29"}));
});
test("wallet never defaults to debit or accepts fractional paise", async()=>{
 const {financeRequest}=await import("./finance-approval.ts");
 const form={client:"c",amount:"23.01",reason:"test"};
 assert.throws(()=>financeRequest(wallet,form));
 for(const amount of ["0","1e3","10.001","-1","not a number"]) assert.throws(()=>financeRequest(wallet,{...form,amount,direction:"Credit"}));
 assert.deepEqual(financeRequest(wallet,{...form,direction:"Credit"}),{client_id:"c",amount:23.01,reference:"test",type:"credit"});
});
