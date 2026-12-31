import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import ts from "typescript";
import {createRequire} from "node:module";
import {canReceiveClient, ownershipMatches} from "./admin-domain.ts";

const staff={id:"e1",status:"Active",employeeCode:"OPS-17",department:"North",roleId:"ops",identityEnvironment:"production"};
const expected={clientId:"c1",employeeId:"e1"};
const active={client_id:"c1",employee_user_id:"e1",is_active:true};
test("eligibility excludes QA, unavailable profiles, no role and privileged users",()=>{
 assert.equal(canReceiveClient(staff),true);
 for(const change of [{employeeCode:"OPS-QA-2"},{department:"QA TEST"},{identityEnvironment:"test"},{isSuperAdmin:true},{accessBlockReason:"Sign-in profile not active"},{accessBlockReason:"Password change required"},{roleId:""},{status:"Disabled"},{status:"Invited"}]){
   assert.equal(canReceiveClient({...staff,...change}),false,JSON.stringify(change));
 }
 assert.equal(canReceiveClient({...staff,identityEnvironment:"unclassified"}),true);
});
test("only the exact sole active owner confirms a transfer",()=>{
 const other={...active,employee_user_id:"e2"};
 assert.equal(ownershipMatches([active,{...other,is_active:false},{...other,client_id:"c2"}],expected),true);
 for(const rows of [[],[other],[active,other],[active,active],[{...active,client_id:"c2"}],[{...active,is_active:false}]]){
  assert.equal(ownershipMatches(rows,expected),false);
 }
});
const source=readFileSync(new URL("../components/admin/admin-provider.tsx",import.meta.url),"utf8");
const start=source.indexOf("const transferLock ="),end=source.indexOf("const mutateWorkspace",start);
assert.ok(start>0&&end>start);
const js=ts.transpileModule(source.slice(start,end),{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
const require=createRequire(import.meta.url);
function harness(refresh,respond=async()=>Response.json({assignment:{}})){
 const notices=[];let sent=0;
 const fn=new Function("canReceiveClient","useRef","useCallback","state","employeesLoading","employeeLoadError","refreshEmployees","fetch","emitAdminToast",js+";return assignClient");
 const assign=fn(canReceiveClient,x=>({current:x}),x=>x,{clients:[{id:"c1",name:"Client",status:"Active"}],employees:[staff]},false,"",refresh,async(...args)=>{sent++;return respond(...args);},(msg,tone)=>notices.push(tone));
 return {assign,notices,sent:()=>sent};
}
test("a competing transfer is never announced as successful",async()=>{
 const h=harness(async target=>{assert.deepEqual(target,expected);return false;});
 const result=await h.assign("c1","e1");assert.ok(result.warning);assert.deepEqual(h.notices,["warning"]);
});
test("a double click submits one write and a matching refresh confirms it",async()=>{
 const h=harness(async target=>ownershipMatches([active],target));
 const [first,second]=await Promise.all([h.assign("c1","e1"),h.assign("c1","e1")]);
 assert.deepEqual(first,{ok:true});assert.equal(second.ok,false);assert.equal(h.sent(),1);assert.deepEqual(h.notices,["success"]);
});
test("no confirmation on lost response; refused KYC is not retried",async()=>{
 for(const response of [async()=>{throw Error("offline")},async()=>Response.json({error:"KYC needed"},{status:409})]){
  const h=harness(async()=>true,response);
  const result=await h.assign("c1","e1");
  assert.ok(result.warning||!result.ok);assert.equal(h.sent(),1);assert.deepEqual(h.notices,[]);
 }
});
test("directory renders loading before empty state, not a false zero",()=>{
 const page=readFileSync(new URL("../app/(admin)/employees/page.tsx",import.meta.url),"utf8");
 const code=ts.transpileModule(page,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022},fileName:"page.tsx"}).outputText;
 const mod={exports:{}};
 const React=require("react"),{renderToStaticMarkup}=require("react-dom/server");
 const data={employees:[],clients:[],roles:[],employeesLoading:true};
 const blank=()=>null;
 new Function("require","module","exports",code)(key=>key==="@/components/admin/admin-provider"?{useAdmin:()=>data}:key==="@/lib/utils"?{cn:()=>""}:key.startsWith("@/")?new Proxy({},{get:(_,name)=>name==="EmptyState"?({title})=>title:name==="inputClass"?"":blank}):require(key),mod,mod.exports);
 const render=()=>renderToStaticMarkup(React.createElement(mod.exports.default));
 const loading=render();assert.match(loading,/Loading employee directory/);assert.doesNotMatch(loading,/No employees found|>00</);
 data.employeesLoading=false;assert.match(render(),/No employees found/);
});
