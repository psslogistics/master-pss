// Runs the real JSX entry points with synthetic HTTP and a test-only DOM.
// Install jsdom independently; set PSS_TEST_DOM_MODULE to its entry path.
// No live credentials, API or carrier calls are involved.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import ts from "typescript";
import * as pricing from "../lib/pricing-editor.ts";
import * as operations from "../lib/master-operations.ts";
import * as identity from "../lib/client-identity.ts";
const require = createRequire(import.meta.url);
const React = require("react");
const {JSDOM}=await import(process.env.PSS_TEST_DOM_MODULE || "jsdom");
const dom = new JSDOM("<!DOCTYPE html><html><body><div id='root'></div></body></html>",{url:"http://isolated.test/pricing"});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,Event:dom.window.Event,IS_REACT_ACT_ENVIRONMENT:true});
Object.defineProperty(globalThis,"navigator",{value:dom.window.navigator,configurable:true});
const {createRoot}=require("react-dom/client");
const clients=[{id:"a",name:"Same name",code:"A"},{id:"b",name:"Same name",code:"B"},{id:"c",name:"New client",code:"C"}];
const zones=["N1","N2","N3","N4","C1","C2","W1","W2","S1","S2","S3","S4","E1","E2","NE1","NE2"];
const matrix=(n)=>zones.flatMap((origin_zone,i)=>zones.map((destination_zone,j)=>({origin_zone,destination_zone,rate_per_kg:n+(i*16+j)/100})));
const timestamp="2026-12-24T08:00:00Z";
const card=(client_id,rate)=>({id:client_id+"-source",client_id,account_code:"other",normalization_status:"normalized",normalized_matrix_json:matrix(rate),updated_at:timestamp,original_filename:client_id+".csv"});
let cards=[card("a",2),card("b",10),card("c",40)];
const version=(client_id)=>({id:client_id+"-version",client_id,provider:"delhivery",service_level:"b2b",status:"active",minimum_weight_kg:client_id==="a"?20:31,volumetric_divisor:client_id==="a"?4500:2832,gst_percent:18,source_rate_card_id:client_id+"-source",source_rate_card_uploaded_at:timestamp,created_at:timestamp,effective_at:timestamp});
const rules=(n)=>[{code:"fuel",label:"Fuel",calculation_type:"percent",basis:"freight_plus_docket",value:n,enabled:1,display_order:22},{code:"fm",label:"FM disabled",calculation_type:"per_kg",basis:"chargeable_weight",value:1,enabled:0,display_order:33}];
function deferred(){let resolve,reject; const promise=new Promise((yes,no)=>{resolve=yes;reject=no});return {promise,resolve,reject};}
const aRead=deferred();
const quoteCalls=[];
let cFail=true, bVersion=version("b"), postCalls=[], previewWait=null;
async function pssApi(url,init={}) {
 if(url.includes("/v1/provider-account-policies?"))return {data:[{id:"account",account_name:"04",provider:"delhivery",eligible_for_booking:true}]};
 if(url.includes("/v1/warehouses?"))return {data:["a","b"].map(client_id=>({id:"warehouse-"+client_id,client_id,provider:"delhivery",provider_account_id:"account",provider_status:"active",provider_reference:"verified",name:"Warehouse "+client_id,address:"Test street",city:"Delhi",state:"Delhi",pincode:"110001",contact:"9999999999"}))};
 if(url.includes("/internal/margins?"))return {data:[]};
 if(url.includes("versions?client_id=")){
   const client=url.split("=").at(-1);
   if(client==="a")return aRead.promise;
   if(client==="c"){if(cFail)throw Error("Synthetic history unavailable");return {data:[]};}
   return {data:[bVersion]};
 }
 if(url.endsWith("/a-version"))return {data:{version:version("a"),rate_matrices:{other:matrix(9)},charge_rules:rules(3),oda_minimum_override:null}};
 if(url.endsWith("/b-version"))return {data:{version:bVersion,rate_matrices:{other:matrix(12),EXACT_COURIER:matrix(9)},charge_rules:rules(15),oda_minimum_override:null}};
 if(url.endsWith("/pricing/versions")&&init.method==="POST"){const payload=JSON.parse(init.body);postCalls.push(payload);return {ok:true,data:{id:"draft",client_id:payload.client_id,status:payload.status}};}
 if(url.endsWith("/pricing/quotes")){const payload=JSON.parse(init.body);quoteCalls.push(payload);if(previewWait)return previewWait.promise;return {data:{client_id:payload.client_id,quote_id:null,total:456,lane:"N1→N2",chargeableWeightKg:31}};}
 throw Error("Unexpected isolated request: "+url);
}
globalThis.fetch=async(url,init)=>{
 if(url.startsWith("/api/admin/rate-cards?")) { const q=new URLSearchParams(url.split("?")[1]);assert.equal(q.get("reviewCardId"),"c-source");assert.equal(q.get("clientId"),"c");assert.equal(q.get("account"),"other");return Response.json({updated_at:timestamp,laneCount:256,review:{terms:[{key:"minimum_weight",sheet:"Fixture",cells:[],extracted:{unit:"kg",amount:20,amountCell:"A1"}},{key:"gst",sheet:"Fixture",cells:[],extracted:{unit:"percent",amount:18,amountCell:"A2"}},{key:"docket",sheet:"Fixture",cells:[],extracted:{unit:"per LR",amount:55,amountCell:"A3"}},{key:"divisor",sheet:"Fixture",cells:[],extracted:{unit:"divisor",amount:2832,amountCell:"A4"}}],missing:[],warnings:[]}}); }
 if(url==="/api/admin/rate-cards" && (!init||init.method!=="POST")) return new Response(JSON.stringify({rateCards:cards}),{headers:{"content-type":"application/json"}});
 throw Error("Unexpected isolated fetch: "+url);
};
const mockRequire=(specifier)=>{
 if(specifier==="@/lib/master-operations")return operations;
 if(specifier==="@/lib/client-identity")return identity;
 if(specifier==="@/lib/pricing-editor")return pricing;
 if(specifier==="@/lib/pss-api")return {pssApi};
 if(specifier==="@/components/admin/source-charge-evidence")return {SourceChargeEvidence:()=>React.createElement("span",{},"Synthetic source evidence")};
 if(specifier==="@/components/admin/admin-provider")return {useAdmin:()=>({clients})};
 if(specifier==="@/components/admin/client-charge-settings")return {ClientChargeSettings:()=>React.createElement("div",{"data-testid":"courier-settings"},"Synthetic courier child")};
 return require(specifier);
};
const source=await fs.readFile(new URL("../app/(admin)/pricing/page.tsx",import.meta.url),"utf8");
const compiled=ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const module={exports:{}};
new Function("require","module","exports",compiled)(mockRequire,module,module.exports);
const Page=module.exports.default;
const root=createRoot(document.getElementById("root"));
const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
const action=async(fn)=>{await React.act(async()=>{fn();await flush();await flush()})};
const button=(title)=>[...document.querySelectorAll("button")].find(b=>b.textContent.trim()===title);
const choose=(select,value)=>{select.value=value;select.dispatchEvent(new dom.window.Event("change",{bubbles:true}));};
const text=()=>document.body.textContent;
const field=(prefix)=>[...document.querySelectorAll("label")].find(l=>l.querySelector("span")?.textContent===prefix)?.querySelector("input");
await action(()=>root.render(React.createElement(Page)));
assert.match(text(),/Select a client to load/);
const client=()=>document.querySelector('select[aria-label="Client"]');
await action(()=>choose(client(),"a"));
assert.match(text(),/Loading and verifying/);assert.equal(button("Publish pricing version"),undefined);
await action(()=>choose(client(),"b"));
assert.equal(field("Fuel %").value,"15");assert.equal(field("Minimum chargeable weight kg").value,"31");assert.equal(field("Volumetric divisor").value,"2832");
assert.equal(document.querySelector('input[aria-label="other N1 to N1 rate per kg"]').value,"12","saved rates are not overwritten by same-source uploaded matrix");
assert.equal(button("Publish pricing version").disabled,false);assert.equal(document.querySelector('input[aria-label="EXACT_COURIER N1 to N1 rate per kg"]').readOnly,true);
await action(()=>aRead.resolve({data:[version("a")]}));
assert.equal(field("Fuel %").value,"15");assert.equal(field("Volumetric divisor").value,"2832","late client A response must not populate B");
await action(()=>button("Preview PSS charge").click());
assert.match(text(),/456\.00/);
const pick=()=>document.querySelector('select[aria-label="Saved pickup warehouse"]');
const typePin=pin=>{const input=field("Origin pincode");Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,"value").set.call(input,pin);input.dispatchEvent(new Event("input",{bubbles:true}));};
assert.equal(quoteCalls.at(-1).warehouse_id,undefined);
await action(()=>typePin("110001"));
assert.deepEqual([...pick().options].map(x=>x.value),["","warehouse-b"]);
await action(()=>choose(pick(),"warehouse-b"));
await action(()=>button("Preview PSS charge").click());
assert.equal(quoteCalls.at(-1).warehouse_id,"warehouse-b");
assert.equal(quoteCalls.at(-1).provider_account_id,"account");
await action(()=>typePin("110002"));
assert.equal(pick().value,"");
await action(()=>button("Preview PSS charge").click());
assert.equal(quoteCalls.at(-1).warehouse_id,undefined);
console.log("Warehouse scope, matching PIN, optional FM context passed");
await action(()=>choose(client(),"c"));
assert.match(text(),/Synthetic history unavailable/);assert.equal(button("Save draft"),undefined);assert.doesNotMatch(text(),/456\.00/);
cFail=false;
await action(()=>button("Retry pricing load").click());
assert.equal(field("Minimum chargeable weight kg").value,"");assert.equal(button("Publish pricing version").disabled,true,"new client must choose source and enter explicit terms, not hidden defaults");
const sourceSelect=()=>[...document.querySelectorAll("select")].find(s=>s.parentElement.textContent.includes("Source rate card"));
await action(()=>choose(sourceSelect(),"c-source"));
assert.equal(document.querySelector('input[aria-label="other N1 to N1 rate per kg"]').value,"40");
assert.equal(button("Publish pricing version").disabled,true,"selecting the matrix alone cannot publish a new client's tariff");
await action(()=>button("Review selected baseline workbook").click());
await action(()=>button("Copy unambiguous baseline values as draft").click());
assert.equal(field("Minimum chargeable weight kg").value,"20");assert.equal(field("Volumetric divisor").value,"2832");assert.equal(field("Fuel %").value,"","missing fuel must not become a placeholder");
const newApproval=[...document.querySelectorAll("label")].find(x=>x.textContent.includes("I reviewed the exact source")).querySelector("input");
await action(()=>newApproval.click());assert.equal(button("Publish pricing version").disabled,true,"review checkbox cannot turn missing charges into approved prices");
assert.equal(postCalls.length,0);
const nativeSet=Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,"value").set;
for(const [label,value] of [["Fuel %","15"],["FM ₹ per kg","0"],["ODA / OPA ₹ per kg","3"],["ODA / OPA minimum ₹","650"],["FOV %","0"],["FOV minimum ₹","0"],["RTO ₹ per kg","0"],["Minimum freight ₹","350"]]) await action(()=>{const input=field(label);nativeSet.call(input,value);input.dispatchEvent(new dom.window.Event("input",{bubbles:true}));});
assert.equal(field("Fuel %").value,"15");
assert.equal(button("Publish pricing version").disabled,true,"edits invalidate review approval");
await action(()=>newApproval.click());assert.equal(button("Publish pricing version").disabled,false,"explicit approved terms and matching source enable publish");
assert.equal(postCalls.length,0,"no actual mutation during readiness test");
await action(()=>choose(client(),"b"));
assert.equal(field("Minimum chargeable weight kg").value,"31");
cards=cards.map(c=>c.client_id==="b"?{...c,updated_at:"2026-12-24T10:00:00Z",normalized_matrix_json:matrix(25)}:c);
await action(()=>window.dispatchEvent(new Event("focus")));
assert.equal(button("Save draft").disabled,true);assert.equal(document.querySelector('input[aria-label="other N1 to N1 rate per kg"]').value,"12");
await action(()=>choose(sourceSelect(),"b-source"));
assert.equal(document.querySelector('input[aria-label="other N1 to N1 rate per kg"]').value,"25");
await action(()=>button("Save draft").click());
assert.equal(postCalls.length,1);assert.equal(postCalls[0].client_id,"b");assert.equal(postCalls[0].minimum_weight_kg,31);assert.equal(postCalls[0].volumetric_divisor,2832);assert.equal(postCalls[0].expected_active_version_id,"b-version");assert.equal(postCalls[0].expected_source_rate_card_updated_at,"2026-12-24T10:00:00Z");
assert.deepEqual(postCalls[0].rate_matrices.other,matrix(25));assert.deepEqual(postCalls[0].rate_matrices.EXACT_COURIER,matrix(9));assert.equal(postCalls[0].charge_rules.find(r=>r.code==="fm").enabled,false);
assert.match(text(),/Shared pricing draft saved/);
await action(()=>choose(sourceSelect(),"b-source"));
bVersion={...bVersion,id:"different-new-active"};
await action(()=>button("Publish pricing version").click());
assert.equal(postCalls.length,1,"stale history never reaches publish mutation");assert.match(text(),/Pricing changed since you loaded it/);
await action(()=>root.unmount());
console.log("Real PricingPage synthetic DOM passed: late client reads, failed history/retry, new client explicit selection, source revision, exact matrix preservation, current policy payload, stale publish guard.");

// Rate upload source screen, with actual preview/save handlers and mocked
// API responses. A server ack mismatching exact account or reviewed rows must
// not clear the file or describe the rates as saved.
const uploadSource=await fs.readFile(new URL("../app/(admin)/rate-cards/page.tsx",import.meta.url),"utf8");
const uploadCompiled=ts.transpileModule(uploadSource,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const uploadModule={exports:{}};
new Function("require","module","exports",uploadCompiled)(specifier=>{
 if(specifier==="@/lib/pss-api")return {pssApi:async()=>({data:[{id:"exact-id",provider:"delhivery",account_name:"fixture exact",enabled:true}]})};
 if(specifier==="@/components/admin/source-charge-evidence")return {SourceChargeEvidence:()=>null};
 return mockRequire(specifier);
},uploadModule,uploadModule.exports);
let previewAccount="WRONG", savedRates=matrix(90);
const correctRates=matrix(8);
globalThis.fetch=async(url,init)=>{
 if(url!=="/api/admin/rate-cards")throw Error("Unexpected rate card request");
 if(init?.method==="POST"){
   const request=init.body;assert.equal(request.get("clientId"),"b");assert.equal(request.get("accountCode"),"fixture exact");
   if(request.get("validateOnly")==="true")return Response.json({preview:{clientId:"b",fileHash:"a".repeat(64),reviewFingerprint:"c".repeat(64),sourceRevision:"b".repeat(64),filename:"fixture.csv",accountCode:previewAccount,laneCount:256,zeroLanes:[],rows:correctRates}});
   assert.equal(request.get("reviewedFileHash"),"a".repeat(64));assert.equal(request.get("reviewedSourceRevision"),"b".repeat(64));assert.equal(request.get("reviewedFingerprint"),"c".repeat(64));
   return Response.json({rateCard:{id:"fixture-save",client_id:"b",account_code:"FIXTURE EXACT",original_filename:"fixture.csv",normalization_status:"normalized",normalized_matrix_json:savedRates}});
 }
 return Response.json({rateCards:[]});
};
const uploadRoot=createRoot(document.getElementById("root"));
await action(()=>uploadRoot.render(React.createElement(uploadModule.exports.default)));
await action(()=>choose(document.querySelector("select"),"b"));
await action(()=>choose(document.querySelector('select[aria-label="Rate card target"]'),"fixture exact"));
const fileInput=document.querySelector('input[type="file"]');
const syntheticFile=new File(["synthetic,fixture"],"fixture.csv",{type:"text/csv"});
await action(()=>{Object.defineProperty(fileInput,"files",{value:[syntheticFile],configurable:true});fileInput.dispatchEvent(new Event("change",{bubbles:true}));});
await action(()=>button("Preview rates").click());
assert.match(text(),/No verified matrix preview/);assert.equal(button("Save source card").disabled,true);
previewAccount="FIXTURE EXACT";
await action(()=>button("Preview rates").click());
assert.equal(button("Save source card").disabled,false);
await action(()=>button("Save source card").click());
assert.match(text(),/source save was not confirmed/);assert.equal(button("Save source card").disabled,true);assert.match(text(),/fixture\.csv/);
savedRates=correctRates;
await action(()=>button("Preview rates").click());assert.equal(button("Save source card").disabled,false);
await action(()=>button("Save source card").click());
assert.match(text(),/Source card saved for pricing review/);assert.equal(button("Save source card").disabled,true);
await action(()=>uploadRoot.unmount());
console.log("Real RateCardsPage synthetic DOM passed: exact normalized courier preview mismatch rejection, reviewed lane save mismatch and accurate success acknowledgement.");
