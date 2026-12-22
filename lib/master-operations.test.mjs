import assert from "node:assert/strict";
import test from "node:test";
import {emptyAddress,normalizedPhone,validAddress,validateBooking,quotePayload,preflightPayload,bookingPayload,matchingQuote,exactWarehouses,matchingWarehouse,validatePickup,pickupPayload,pickupQuery,pickupEligibleAccounts,shipmentWeightLabel,providerPdfCopies,uncertainOperation} from "./master-operations.ts";
const pdf=()=>new File(["%PDF-1.4\nsynthetic test\n"],"test.pdf",{type:"application/pdf"});
const address={name:"Synthetic Sender",line:"123 Synthetic Lane",city:"Noida",state:"UP",pincode:"201306",phone:"+91 9876543210",email:""};
const warehouse={id:"w1",client_id:"a",name:"QA",address:address.line,city:address.city,state:address.state,pincode:address.pincode,contact:address.phone,contact_name:address.name,provider:"delhivery",provider_account_id:"x",provider_status:"active",provider_reference:"ref"};
const input={clientId:"a",accountId:"x",warehouseId:"w1",origin:address,destination:{...address,name:"Synthetic Recipient",pincode:"248001",city:"Dehradun",state:"UK"},orderId:"order",invoiceReference:"invoice",description:"Boxes",weight:"20",pieces:"3",value:"4000",boxes:[{length:"30",width:"40",height:"50",quantity:"2"},{length:"50",width:"60",height:"70",quantity:"1"}],risk:"owner",payment:"cod",appointment:true,csd:false,invoiceFiles:[pdf()],ewayNo:"",ewayFile:null};
const quote={quote_id:"q1",client_id:"a",provider_account_id:"x",total:500,chargeableWeightKg:55};
test("Master booking validates explicit scope, documents, grouped box quantities and numeric amounts",()=>{
 assert.equal(validateBooking(input),null);
 for(const patch of [{clientId:""},{accountId:""},{invoiceReference:""},{description:""},{value:""},{weight:"NaN"},{pieces:"2.5"},{pieces:"4"},{boxes:[]},{boxes:[{length:"0",width:"10",height:"10",quantity:"3"}]},{invoiceFiles:[]},{value:"50000"}])assert.ok(validateBooking({...input,...patch}));
 assert.equal(normalizedPhone("+91 9876543210"),"9876543210");
 assert.equal(normalizedPhone("111111111111111"),"");
 assert.equal(validAddress(emptyAddress()),false);
});
test("credit is server authenticated; Master quote, preflight and booking payload match exact client, account, warehouse, dimensions and invoice value",async()=>{
 const q=quotePayload(input),p=preflightPayload(input),b=await bookingPayload(input,quote);
 assert.equal(q.client_id,"a");assert.equal(p.provider_account_id,"x");assert.equal(p.warehouse_id,"w1");
 assert.equal(q.invoice_value,4000);assert.equal(b.declared_value,4000);assert.equal(b.invoice_reference,"invoice");assert.equal(b.order_id,"order");
 assert.equal(b.pricing_quote_id,"q1");assert.equal(b.provider_account_id,"x");assert.deepEqual(b.dimensions,q.dimensions);assert.equal(b.pieces,3);
 assert.equal(b.payment_mode,"cod");assert.equal(b.risk_type,"owner");assert.equal(b.appointment_delivery,true);assert.equal(b.document_mode,"invoice");
 for(const key of ["credit","credit_booking","billing_settlement_mode","skip_wallet","wallet_balance"])assert.ok(!(key in b)&&!(key in q));
 assert.equal(matchingQuote({...quote,provider_account_id:"wrong"},input),false);
 await assert.rejects(()=>bookingPayload(input,{...quote,client_id:"foreign"}),/does not match/);
 await assert.rejects(()=>bookingPayload({...input,invoiceFiles:[new File(["not pdf"],"fake.pdf",{type:"application/pdf"})]},quote),/Invalid file content/);
 const high=await bookingPayload({...input,value:"50000",ewayNo:"123456789012",ewayFile:pdf()},quote);
 assert.equal(high.e_waybill_no,"123456789012");assert.ok(high.eway_document.body_base64);
});
test("exact warehouse list and verification reject other client/account, pending and edited pickup location",()=>{
 const rows=[warehouse,{...warehouse,id:"w2",client_id:"foreign"},{...warehouse,id:"w3",provider_account_id:"wrong"},{...warehouse,id:"w4",provider_status:"pending"},{...warehouse,id:"w5",provider_reference:""}];
 assert.deepEqual(exactWarehouses(rows,"a","x").map(w=>w.id),["w1"]);
 assert.equal(matchingWarehouse(warehouse,input),true);
 assert.equal(matchingWarehouse(warehouse,{...input,origin:{...input.origin,line:"Different"}}),false);
 assert.equal(matchingWarehouse({...warehouse,client_id:"foreign"},input),false);
});
const pickup={clientId:"a",accountId:"x",warehouseId:"w1",address,date:"2026-12-23",window:"10-12",ids:["s1","s2"],notes:""};
const candidates=[{id:"s1",awb:"awb1",pieces:2,total_weight_kg:10},{id:"s2",awb:"awb2",pieces:3,total_weight_kg:20},{id:"s3",awb:null}];
const slots=[{date:"2026-12-23",slots:["10-12"]}];
test("manifested pickup includes exact scoped shipment ids and Worker-derived totals; stale or invalid selections fail",()=>{
 assert.equal(validatePickup(pickup,candidates,slots),null);
 const p=pickupPayload(pickup,candidates,slots);assert.equal(p.selection_mode,"manifested");assert.deepEqual(p.shipment_ids,["s1","s2"]);assert.equal(p.pieces,5);assert.equal(p.total_weight_kg,30);assert.equal(p.warehouse_id,"w1");assert.equal(p.provider_account_id,"x");
 assert.equal(new URLSearchParams(pickupQuery(pickup)).get("client_id"),"a");
 for(const patch of [{accountId:""},{ids:["s1","s1"]},{ids:["s3"]},{ids:["foreign"]},{window:"stale"},{date:"2026-12-24"}])assert.ok(validatePickup({...pickup,...patch},candidates,slots));
 assert.equal("awb_number" in p,false);
 assert.deepEqual(pickupEligibleAccounts([{id:"booking",provider:"delhivery",account_name:"Booking only",eligible_for_booking:true},{id:"pickup",provider:"delhivery",account_name:"Pickup",eligible_for_pickup:true},{id:"other",provider:"trackon",account_name:"Other",eligible_for_pickup:true}]).map(a=>a.id),["pickup"]);
});
test("recorded weight is not fabricated to 20kg and courier artifact downloads accept real PDF bytes only",()=>{
 assert.equal(shipmentWeightLabel({total_weight_kg:5}),"5 kg");assert.equal(shipmentWeightLabel({total_weight_kg:100,weight_override_kg:15}),"15 kg");assert.equal(shipmentWeightLabel({}),"Unavailable");
 const valid=btoa("%PDF-1.4 synthetic"),fake=btoa("not a PDF");const found=providerPdfCopies({artifacts:[{content_base64:valid},{content_base64:fake},{url:"https://unverified.example/a.pdf"}]});assert.equal(found.length,1);assert.equal(new TextDecoder().decode(found[0]),"%PDF-1.4 synthetic");
});

test("ambiguous provider or billing errors prohibit duplicate staff booking/pickup attempts",()=>{
 for(const e of [new Error("network"),{status:408},{status:502},{status:409,code:"BILLING_FAILED"},{status:409,code:"BOOKING_IN_PROGRESS"},{status:409,code:"PICKUP_IN_PROGRESS"}])assert.equal(uncertainOperation(e),true);
 for(const e of [{status:400,code:"VALIDATION_ERROR"},{status:409,code:"PRICING_QUOTE_STALE"},{status:403,code:"FORBIDDEN"}])assert.equal(uncertainOperation(e),false);
});
