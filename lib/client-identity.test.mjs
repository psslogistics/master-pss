import test from "node:test";
import assert from "node:assert/strict";
import { clientOptions, clientLabelById } from "./client-identity.ts";
const input=[
 {id:"11111111-1111-4111-8111-111111111111",name:"Fujiyama",code:"UTL-FWD"},
 {id:"22222222-2222-4222-8222-222222222222",name:"Fujiyama",code:"UTL-REV"},
 {id:"33333333-3333-4333-8333-333333333333",name:"New client",code:""},
 {id:"44444444-4444-4444-8444-444444444444",name:"New client",code:" "},
 {id:"55555555-5555-4555-8555-555555555555",name:"New client",code:"DUP"},
 {id:"66666666-6666-4666-8666-666666666666",name:"New client",code:" dup "},
];
test("same legal name but different codes is disambiguated without changing exact submission IDs",()=>{
 const options=clientOptions(input);
 assert.deepEqual(options.map(x=>x.value),input.map(x=>x.id));
 assert.equal(options[0].label,"Fujiyama · UTL-FWD");
 assert.equal(options[1].label,"Fujiyama · UTL-REV");
 assert.equal(new Set(options.map(x=>x.label)).size,input.length);
 assert.match(options[2].label,/ID 33333333$/);
 assert.match(options[3].label,/ID 44444444$/);
 assert.match(options[4].label,/DUP · ID 55555555$/);
 assert.match(options[5].label,/dup · ID 66666666$/);
 assert.deepEqual(clientOptions([...input].reverse()),[...options].reverse());
 assert.equal(clientLabelById(input[1].id,input),options[1].label);
 assert.match(clientLabelById("not-listed",input),/Unknown client · ID not-listed/);
});
test("same short prefix falls back to exact IDs; API-directory fields supported",()=>{
 const rows=[
   {id:"aaaaaaaa-1111-4111-8111-111111111111",legal_name:"New client",client_code:null},
   {id:"aaaaaaaa-2222-4222-8222-222222222222",legal_name:"New client",client_code:null},
   {id:"b",legal_name:"",client_code:"B"},
 ];
 const options=clientOptions(rows);
 assert.equal(options[0].label,"New client · ID "+rows[0].id);
 assert.equal(options[1].label,"New client · ID "+rows[1].id);
 assert.equal(options[2].label,"Unnamed client · B");
});
test("high-risk client interactions use exact ID-backed labels and no first-client fallback",async()=>{
 const {readFileSync}=await import("node:fs");
 const source=relative=>readFileSync(new URL("../"+relative,import.meta.url),"utf8");
 for(const relative of ["components/admin/master-booking-workspace.tsx","components/admin/master-pickup-form.tsx","app/(admin)/pricing/page.tsx","app/(admin)/rate-cards/page.tsx","components/admin/report-delivery-workspace.tsx","app/(admin)/client-user-access/page.tsx"]){
   const s=source(relative);
   assert.match(s,/clientOptions\(clients/);
   if(relative.includes("client-user-access"))continue;
   assert.match(s,/value=\{option.value\}/);
 }
 assert.match(source("components/admin/report-delivery-workspace.tsx"),/clientLabelById\(clientId,clients\)/);
 assert.match(source("components/admin/master-booking-workspace.tsx"),/clientLabelById\(input.clientId,clients\)/);
 assert.doesNotMatch(source("components/admin/master-module-workspace.tsx"),/client_id: form.client \|\| clients\[0\]/);
 assert.doesNotMatch(source("components/admin/admin-module-workspace.tsx"),/client_id: clients\[0\]/);
 const jobs=source("components/admin/operational-controls-workspace.tsx");
 assert.match(jobs,/support SLA sweep, shipment maintenance, and report email sweep/);
 assert.match(jobs,/not confirm a message was sent or delivered/);
 assert.doesNotMatch(jobs,/Two independently scheduled groups/);
});
