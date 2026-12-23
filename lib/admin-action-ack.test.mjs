import assert from "node:assert/strict";
import test from "node:test";
import { confirmAdminAction, readAdminAction } from "./admin-action-ack.ts";
import { getEffectivePermissions } from "./admin-domain.ts";
const expected={employeeId:"synthetic-employee",permissionKey:"reports.view",mode:"revoke"};
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{"content-type":"application/json"}});
test("expired redirect to 200 login page never confirms a permission",async()=>{
 const login=new Response("<html>Login</html>",{status:200,headers:{"content-type":"text/html"}});
 Object.defineProperty(login,"redirected",{value:true});
 assert.equal(login.ok,true); // pre-fix predicate accepted this
 await assert.rejects(confirmAdminAction(login,expected),/session is no longer authorized/);
 const manual=new Response(null,{status:302});
 await assert.rejects(confirmAdminAction(manual,expected),/session is no longer authorized/);
 await assert.rejects(confirmAdminAction(json({error:"Forbidden"},403),expected),/Forbidden/);
});
test("exact scope and requested permission action required, malformed success rejected",async()=>{
 await assert.rejects(confirmAdminAction(json({ok:true}),expected),/exact requested change/);
 await assert.rejects(confirmAdminAction(json({ok:true,...expected,mode:"grant"}),expected),/exact requested change/);
 await assert.rejects(confirmAdminAction(json({ok:true,...expected,employeeId:"other"}),expected),/exact requested change/);
 await assert.rejects(confirmAdminAction(new Response("oops",{status:200,headers:{"content-type":"application/json"}}),expected),/invalid result/);
 await assert.rejects(readAdminAction(json({error:"Audit rollback failed"})),/Audit rollback failed/);
 assert.deepEqual(await confirmAdminAction(json({ok:true,...expected}),expected),{ok:true,...expected});
});
test("disabled, invited, expired password and inactive profile do not show active effective grants",()=>{
 const role={permissionKeys:["reports.view","reports.export"]};
 const employee={status:"Active",permissionOverrides:[]};
 assert.equal(getEffectivePermissions(employee,role).size,2);
 for(const blocked of [{status:"Disabled"},{status:"Invited"},{accessBlockReason:"Password change required"},{accessBlockReason:"Sign-in profile not active"},{accessBlockReason:"No active role assignment"}]){
   assert.equal(getEffectivePermissions({...employee,...blocked},role).size,0);
 }
 assert.equal(getEffectivePermissions({...employee,status:"Disabled",isSuperAdmin:true},role).size,0);
});
test("role and employee reads page stable IDs, access writes require verified readback rather than local mutation",async()=>{
 const {readFileSync}=await import("node:fs");
 const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
 const provider=read("components/admin/admin-provider.tsx");
 assert.match(provider,/await confirmAdminAction\(await request\(\),expected\)/);
 assert.match(provider,/accessWriteLock.current=true/);
 assert.doesNotMatch(provider,/sessionStorage.getItem\(cacheKey\)/);
 for(const path of ["app/api/admin/roles/route.ts","app/api/admin/employee-permission-override/route.ts","app/api/admin/employee-status/route.ts"]) {
   assert.match(read(path),/could not be confirmed after saving/i);
 }
 assert.match(read("app/api/admin/roles/route.ts"),/readAllPages\(\(from,to\) => supabase.from\("role_permissions"\).*order\("role_id"\).order\("permission_key"\).range/);
 assert.match(read("app/api/admin/invite/route.ts"),/readAllPages\(\(from,to\)=>supabase.from\('user_roles'\).*eq\('is_active',true\)/);
});
test("actual role PATCH rejects an acknowledged write whose permission readback disagrees",async()=>{
 const {readFileSync}=await import("node:fs");
 const {stripTypeScriptTypes}=await import("node:module");
 const fakeKey="__pssSyntheticRoleEndpoint";
 const path=new URL("../app/api/admin/roles/route.ts",import.meta.url);
 const raw=readFileSync(path,"utf8");
 function endpointSource(){
   return stripTypeScriptTypes(raw,{mode:"transform"})
     .replace(/import .*? from "next\/server";?/, 'const NextResponse={json:(body,init)=>Response.json(body,init)};')
     .replace(/import .*? from "@\/lib\/auth\/server";?/, 'const requireSuperAdmin=async()=>({userId:"synthetic-system"});')
     .replace(/import .*? from "@\/lib\/supabase\/server";?/, 'const createClient=async()=>globalThis.__pssSyntheticRoleEndpoint;')
     .replace(/import .*? from "@\/lib\/read-all-pages";?/, 'const readAllPages=async()=>{throw new Error("not exercised in PATCH")};');
 }
 let stored=null,allowWrite=false,readbacks=0,audits=0;
 function chain(table){return{select(){return this},eq(){return this},maybeSingle(){if(table==="roles")return{data:{id:"role",scope:"employee",is_system:false}};if(table==="permissions")return{data:{permission_key:"reports.view"}};if(table==="role_permissions"){readbacks++;return{data:stored,error:null}};throw Error(table)},upsert(row){if(allowWrite)stored=row;return{error:null}},insert(){audits++;return{error:null}}}}
 globalThis[fakeKey]={from:chain};
 try{
  const {PATCH}=await import("data:text/javascript;base64,"+Buffer.from(endpointSource()).toString("base64"));
  const request=()=>new Request("http://127.0.0.1/api/admin/roles",{method:"PATCH",headers:{"content-type":"application/json"},body:JSON.stringify({roleId:"role",permissionKey:"reports.view",enabled:true})});
  const refused=await PATCH(request());assert.equal(refused.status,409);assert.match((await refused.json()).error,/could not be confirmed/);assert.equal(stored,null);
  allowWrite=true;const accepted=await PATCH(request());assert.equal(accepted.status,200);
  assert.deepEqual(await accepted.json(),{ok:true,roleId:"role",permissionKey:"reports.view",enabled:true});assert.equal(readbacks,4);assert.equal(audits,2);
 }finally{delete globalThis[fakeKey]}
});
