import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import ts from "typescript";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";

const source = readFileSync(new URL("../components/admin/master-module-workspace.tsx",import.meta.url),"utf8");
const start=source.indexOf("function filterAssignments("), end=source.indexOf("function ActionModal(",start);
assert.ok(start>0 && end>start);
const code='const useState=require("react").useState;const cn=(...a)=>a.join(" ");const StatusBadge=({children})=><span>{children}</span>;'+source.slice(start,end)+"\nexport {filterAssignments,CarrierReadiness,CourierAccessTable};";
const mod={exports:{}};
const compiled=ts.transpileModule(code,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020},fileName:"test.tsx"}).outputText;
new Function("require","module","exports",compiled)(createRequire(import.meta.url),mod,mod.exports);
const {filterAssignments,CarrierReadiness,CourierAccessTable}=mod.exports;
const render=(component,props)=>renderToStaticMarkup(React.createElement(component,props));
const trackon={id:"01",account_name:"D22808",provider:"trackon",clientId:"tenant-A",clientName:"Demo North",enabled:true,policy_exists:true,eligible_for_tracking:true,eligible_for_booking:false,eligible_for_quotes:false,blockers:["trackon_booking_not_verified"]};
const rivigo={...trackon,id:"02",provider:"rivigo",account_name:"South Hub",eligible_for_tracking:false,blockers:["disabled_by_go_live_gate"]};
test("filter locates exact client and carrier context",()=>{
 const rows=[trackon,rivigo];
 assert.deepEqual(filterAssignments(rows,"  NORTH   trackon   D22808 "),[trackon]);
 assert.deepEqual(filterAssignments(rows,"rivigo tenant-A"),[rivigo]);
 assert.deepEqual(filterAssignments(rows,"rivigo D22808"),[]);
 assert.deepEqual(filterAssignments(rows,""),rows);
});
test("ON assignment is not booking approval or a rate card",()=>{
 const out=render(CourierAccessTable,{rows:[trackon,rivigo]});
 assert.match(out,/Tracking: Available/);assert.match(out,/Tracking: Unavailable/);
 assert.equal(out.match(/Booking blocked/g).length,2);assert.doesNotMatch(out,/Booking ready|Quotes: Available/);
 assert.match(out,/trackon booking not verified/);
});
test("carrier listed without binding is not ready, tracking does not imply booking",()=>{
 const out=render(CarrierReadiness,{rows:[{id:"trackon",status:"Enabled",raw:{enabled:true,operations:["tracking"]}},{id:"account-01",title:"Trackon D22808",raw:{provider:"trackon"}},{id:"rivigo",status:"Disabled",raw:{enabled:false,operations:["shipment_creation"],blockers:["disabled_by_go_live_gate"]}}]});
 assert.match(out,/Trackon D22808/);assert.match(out,/Provider operations: tracking/);
 assert.match(out,/No account in loaded records/);assert.doesNotMatch(out,/shipment.creation/);
 assert.match(out,/disabled by go live gate/);
});
test("connection loading, failure and absent status do not show stale enables",()=>{
 const rows=[{id:"trackon",status:"Enabled",raw:{enabled:true,operations:["tracking"]}}];
 assert.match(render(CarrierReadiness,{rows,error:"down"}),/Could not verify/);
 assert.doesNotMatch(render(CarrierReadiness,{rows,loading:true}),/Enabled/);
 assert.match(render(CarrierReadiness,{rows:[]}),/Status unavailable/);
});

test("only an explicitly prepared Trackon test appears, and no waybill can be typed into the browser",()=>{
 const row={id:"trackon",status:"Disabled",raw:{enabled:false,testReady:true,testAccount:"D22808"}};
 const out=render(CarrierReadiness,{rows:[row]});
 assert.match(out,/Test tracking connection/);assert.match(out,/D22808/);assert.doesNotMatch(out,/<input/);
 assert.doesNotMatch(render(CarrierReadiness,{rows:[{...row,raw:{...row.raw,testReady:false}}]}),/Test tracking connection/);
 assert.doesNotMatch(render(CarrierReadiness,{rows:[{...row,id:"rivigo"}]}),/Test tracking connection/);
});

// Exercise the actual handler against an in-memory PSS client double. The
// server-side suite separately executes this exact route and carrier stub.
test("connection button uses only an empty POST, checks account binding, never echoes errors",async()=>{
 const start=source.indexOf("function TrackonConnectionTest(");
 const end=source.indexOf("function CarrierReadiness(",start);
 const fixture=ts.transpileModule(source.slice(start,end)+"\nexport {TrackonConnectionTest};",{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020},fileName:"check.tsx"}).outputText;
 for(const [reply,expected] of [[{matched:true,account:"D22808"},"matched"],[{matched:true,account:"other"},"failed"],[{matched:false,account:"D22808"},"failed"],[null,"failed"]]){
   const states=[],calls=[],m={exports:{}};
   const api=async(...args)=>{calls.push(args);if(!reply)throw Error("private carrier text");return {data:reply}};
   new Function("require","module","exports","useState","pssApi",fixture)(createRequire(import.meta.url),m,m.exports,initial=>[initial,value=>states.push(value)],api);
   const tree=m.exports.TrackonConnectionTest({account:"D22808"});
   const button=tree.props.children.find(child=>child.type==="button");
   assert.equal(calls.length,0);
   await button.props.onClick();
   assert.deepEqual(calls,[["/v1/trackon/connection-test",{method:"POST"}]]);
   assert.deepEqual(states,["waiting",expected]);
 }
});

test("all five PSS couriers distinguish configuration from live acceptance",()=>{
 const rows=["delhivery","ekart","trackon","xpressbees","rivigo"].map(id=>({id,status:"Enabled",raw:{enabled:id==="xpressbees",operations:["tracking"]}}));
 const out=render(CarrierReadiness,{rows});
 for(const name of ["Delhivery","Ekart","Rivigo","Trackon"])assert.match(out,new RegExp(name+" · Disabled"));
 assert.match(out,/XpressBees · Configured/);assert.equal(out.split("Provider operations: tracking").length,2);
 assert.match(out,/not carrier test results/);assert.doesNotMatch(out,/Test tracking connection/);
});
