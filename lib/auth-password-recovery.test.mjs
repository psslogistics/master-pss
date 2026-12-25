import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url),ts=require("typescript");
const origin="https://master-isolated.test";
const token="synthetic-user-token",userId="synthetic-actor",sessionId="synthetic-session";
process.env.SUPABASE_SERVICE_ROLE_KEY="synthetic-exclusive-test-context-key";
process.env.NEXT_PUBLIC_PSS_API_URL="https://synthetic-worker.test";
let actor,profile,roles,exchange,jar,calls,workerResult,workerFailure;
function reset(){
 actor={id:userId,sub:userId,sid:sessionId};profile={id:userId,status:"active",must_change_password:true};roles={user_id:userId,audience:"employee",roles:[{role_code:"super_admin"}]};exchange={redirectType:"recovery",user:{id:userId},session:{access_token:token}};jar=new Map();calls=[];workerFailure=null;workerResult={status:200,data:{ok:true,password_changed:true,setup_complete:true,user_id:userId}};
}
reset();
class MockNext extends Response {
 constructor(body,opts){super(body,opts);this.cookieRecords=[];this.cookies={set:(name,value,options)=>this.cookieRecords.push({name,value,options})}}
 static json(body,opts={}){return new MockNext(JSON.stringify(body),{...opts,headers:{"content-type":"application/json",...opts.headers}});}
 static redirect(url){return new MockNext(null,{status:307,headers:{Location:String(url)}});}
}
const supabase={
 auth:{
  async getSession(){return{data:{session:{access_token:token,user:{id:"untrusted-cookie-user"}}}}},
  async getUser(access){assert.equal(access,token);return{data:{user:actor.id?{id:actor.id}:null},error:null}},
  async getClaims(access){assert.equal(access,token);return{data:{claims:{sub:actor.sub,session_id:actor.sid}},error:null}},
  async exchangeCodeForSession(code,options){calls.push({kind:"exchange",code,options});return{data:exchange,error:null}},
 },
 from(table){assert.equal(table,"profiles");return{select(){return{eq(k,v){assert.equal(k,"id");assert.equal(v,actor.id);return{maybeSingle:async()=>({data:profile,error:null})}}}}}},
 async rpc(method){calls.push({kind:"rpc",method});assert.equal(method,"get_auth_context","legacy write RPC forbidden");return{data:roles,error:null}},
};
globalThis.fetch=async(url,init)=>{
 calls.push({kind:"worker",url:String(url),headers:init.headers,body:JSON.parse(init.body)});
 if(workerFailure)throw workerFailure;
 return new Response(JSON.stringify(workerResult.data),{status:workerResult.status,headers:{"content-type":"application/json"}});
};
function load(path,mocks={}){
 const source=readFileSync(new URL(path,import.meta.url),"utf8");
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const module={exports:{}};
 new Function("require","module","exports",compiled)(specifier=>{
  if(specifier==="server-only")return {};
  if(specifier==="next/server")return {NextResponse:MockNext};
  if(specifier==="next/headers")return {cookies:async()=>({get:name=>jar.has(name)?{value:jar.get(name)}:undefined})};
  if(specifier==="@/lib/supabase/server")return {createClient:async()=>supabase};
  if(specifier in mocks)return mocks[specifier];
  return require(specifier);
 },module,module.exports);
 return module.exports;
}
const helper=load("./auth/password-recovery.ts");
const injected={"@/lib/auth/password-recovery":helper};
const statusRoute=load("../app/api/auth/recovery-status/route.ts",injected);
const resetRoute=load("../app/api/auth/reset-password/route.ts",injected);
const legacyRoute=load("../app/api/auth/complete-password-change/route.ts",injected);
const callback=load("../app/auth/callback/route.ts",injected);
const ident={userId,sessionId};
function statusRequest(required){return new Request(origin+"/api/auth/recovery-status"+(required?"?required=1":""))}
async function tokenFor(required=true){const response=await statusRoute.GET(statusRequest(required));assert.equal(response.status,200);const body=await response.json();assert.equal(body.allowed,true);assert.equal(body.user_id,userId);return body.contextToken}
const post=(data,source=origin)=>new Request(origin+"/api/auth/reset-password",{method:"POST",headers:{Origin:source,"Content-Type":"application/json"},body:JSON.stringify(data)});
const workers=()=>calls.filter(x=>x.kind==="worker");
test("signed recovery and submit contexts are purpose-, identity-, session- and time-bound",()=>{
 reset();const now=1700000000000;const signed=helper.signPasswordContext(ident,"recovery",now);
 assert.equal(helper.validPasswordContext(signed,ident,"recovery",now+1000),true);
 assert.equal(helper.validPasswordContext(signed,ident,"recovery-submit",now),false);
 assert.equal(helper.validPasswordContext(signed,{...ident,userId:"another"},"recovery",now),false);
 assert.equal(helper.validPasswordContext(signed,{...ident,sessionId:"another"},"recovery",now),false);
 assert.equal(helper.validPasswordContext(signed,ident,"recovery",now+601000),false);
 assert.equal(helper.validPasswordContext(signed.slice(0,-1)+(signed.endsWith("a")?"b":"a"),ident,"recovery",now),false);
 assert.equal(helper.validPasswordContext("1",ident,"recovery",now),false);
});
test("normal PKCE exchange with next=/reset-password cannot mint recovery context",async()=>{
 reset();exchange.redirectType=null;
 const r=await callback.GET(new Request(origin+"/auth/callback?code=synthetic-code&next=/reset-password&sb_flow_id=fixture-flow"));
 assert.match(r.headers.get("location"),/login\?error=reset-link-required$/);
 assert.equal(r.cookieRecords[0].value,"");
 assert.deepEqual(calls[0].options,{flowId:"fixture-flow"});
});
test("recovery cookie minted only after exchange and exact verified active identity",async()=>{
 reset();
 let r=await callback.GET(new Request(origin+"/auth/callback?code=synthetic-code&next=/reset-password"));
 assert.equal(r.headers.get("location"),origin+"/reset-password");
 const cookie=r.cookieRecords[0];
 assert.equal(cookie.name,helper.RECOVERY_COOKIE);assert.equal(cookie.options.httpOnly,true);assert.equal(cookie.options.path,"/");assert.equal(cookie.options.domain,undefined);
 assert.equal(helper.validPasswordContext(cookie.value,ident,"recovery"),true);
 actor.sub="mismatched";
 r=await callback.GET(new Request(origin+"/auth/callback?code=synthetic-code&next=/reset-password"));
 assert.match(r.headers.get("location"),/login\?error=reset-link-required$/);
 assert.equal(r.cookieRecords[0].value,"");
});
test("recovery status rejects unsigned or cross-session cookies and accepts signed same-session",async()=>{
 reset();jar.set(helper.RECOVERY_COOKIE,"1");
 assert.equal((await statusRoute.GET(statusRequest(false))).status,403);
 jar.set(helper.RECOVERY_COOKIE,helper.signPasswordContext(ident,"recovery"));
 await tokenFor(false);
 actor.sid="different-session";
 assert.equal((await statusRoute.GET(statusRequest(false))).status,403);
});
test("forced status checks active exact Master user and actual required flag",async()=>{
 reset();await tokenFor(true);
 profile.must_change_password=false;assert.equal((await statusRoute.GET(statusRequest(true))).status,403);
 profile.must_change_password=true;profile.status="disabled";assert.equal((await statusRoute.GET(statusRequest(true))).status,401);
 profile.status="active";roles.roles=[];assert.equal((await statusRoute.GET(statusRequest(true))).status,401);
});
test("legacy completion has no state mutation and cannot clear a required flag",async()=>{
 reset();assert.equal((await legacyRoute.POST()).status,409);
 assert.equal(workers().length,0);assert.equal(profile.must_change_password,true);
 profile.must_change_password=false;
 assert.equal((await legacyRoute.POST()).status,200);
 assert.deepEqual(calls.filter(c=>c.kind==="rpc").map(c=>c.method),["get_auth_context","get_auth_context"]);
});
test("forged submit, external Origin, wrong mode and changed session cannot invoke Worker",async()=>{
 reset();const contextToken=await tokenFor(true);
 assert.equal((await resetRoute.POST(post({password:"synthetic-new-password",required:true,contextToken:"fake"}))).status,403);
 assert.equal((await resetRoute.POST(post({password:"synthetic-new-password",required:true,contextToken},"https://different.invalid"))).status,403);
 assert.equal((await resetRoute.POST(post({password:"synthetic-new-password",required:false,contextToken}))).status,403);
 actor.sid="different-session";
 assert.equal((await resetRoute.POST(post({password:"synthetic-new-password",required:true,contextToken}))).status,403);
 assert.equal(workers().length,0);
});
test("forced rotation forwards exact same actor/session and bearer then requires complete affirmative acknowledgement",async()=>{
 reset();const contextToken=await tokenFor(true);
 const response=await resetRoute.POST(post({password:"synthetic-new-password",required:true,contextToken}));
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{ok:true,password_changed:true,setup_complete:true,user_id:userId});
 assert.deepEqual(workers()[0],{kind:"worker",url:"https://synthetic-worker.test/v1/auth/password-change",headers:{"content-type":"application/json",Authorization:"Bearer "+token},body:{password:"synthetic-new-password",expected_user_id:userId,expected_session_id:sessionId,required:true}});
 assert.equal(response.cookieRecords[0].value,"");
});
test("recovery submit requires both proof and still-valid recovery cookie",async()=>{
 reset();profile.must_change_password=false;jar.set(helper.RECOVERY_COOKIE,helper.signPasswordContext(ident,"recovery"));
 const contextToken=await tokenFor(false);
 jar.clear();
 assert.equal((await resetRoute.POST(post({password:"synthetic-new-password",required:false,contextToken}))).status,403);
 assert.equal(workers().length,0);
 jar.set(helper.RECOVERY_COOKIE,helper.signPasswordContext(ident,"recovery"));
 assert.equal((await resetRoute.POST(post({password:"synthetic-new-password",required:false,contextToken}))).status,200);
 assert.equal(workers()[0].body.required,false);
});
test("partial or wrong-actor success and network ambiguity are never completion or retried",async()=>{
 reset();const contextToken=await tokenFor(true);
 workerResult={status:409,data:{ok:false,password_changed:true,setup_complete:false,error:{code:"CAS_CONFLICT"}}};
 let r=await resetRoute.POST(post({password:"synthetic-new-password",required:true,contextToken}));
 assert.equal(r.status,409);assert.equal((await r.json()).password_changed,true);
 workerResult={status:200,data:{ok:true,password_changed:true,setup_complete:true,user_id:"another"}};
 r=await resetRoute.POST(post({password:"synthetic-new-password",required:true,contextToken}));
 assert.equal(r.status,503);assert.equal((await r.json()).password_changed,null);
 workerFailure=Error("Synthetic transport loss");
 r=await resetRoute.POST(post({password:"synthetic-new-password",required:true,contextToken}));
 assert.equal(r.status,503);assert.equal((await r.json()).password_changed,null);
 assert.equal(workers().length,3,"exactly one call per deliberate request");
});

test("all auth callback redirects prohibit CDN/session caching", async()=>{
 reset();
 for(const path of ["?next=/dashboard","?code=synthetic-code&next=/dashboard","?code=synthetic-code&next=/reset-password","?next=/reset-password"]){
  const response=await callback.GET(new Request(origin+"/auth/callback"+path));
  assert.match(response.headers.get("cache-control")??"",/private.*no-store/);assert.equal(response.headers.get("expires"),"0");assert.equal(response.headers.get("pragma"),"no-cache");
 }
});
