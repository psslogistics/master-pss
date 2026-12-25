import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
const ts=require("typescript");
const compiled=ts.transpileModule(readFileSync(new URL("./pss-api.ts",import.meta.url),"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function deferred(){let resolve; const promise=new Promise(r=>resolve=r);return{promise,resolve};}
const json=data=>new Response(JSON.stringify(data),{headers:{"content-type":"application/json"}});
function setup({handler,session={user:{id:"actor-a"},access_token:"test-token-a"},refreshSession}){
 const storage=new Map(),calls=[];
 globalThis.window={setTimeout,clearTimeout,dispatchEvent(){}};
 globalThis.sessionStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k),get length(){return storage.size},key:i=>Array.from(storage.keys())[i]??null};
 process.env.NEXT_PUBLIC_PSS_API_URL="http://mock.invalid";
 globalThis.fetch=async(url,init)=>{calls.push({url,init});return handler(url,init,calls.length)};
 let auth={getSession:async()=>({data:{session}}),refreshSession:refreshSession??(async()=>({data:{session}})),signOut:async()=>{}};
 const m={exports:{}};
 new Function("require","module","exports",compiled)(s=>s==="@/lib/supabase/client"?{createClient:()=>({auth})}:require(s),m,m.exports);
 return {...m.exports,storage,calls};
}
test("Master dashboard must read current summaries after a successful mutation, not persistent pre-write cache",async()=>{
 let value=1;
 const {pssApi,calls}=setup({handler:async(url,init)=>{
   if(init.method==="POST"){value=2;return json({ok:true,data:{id:"new"}})}
   return json({ok:true,data:{value}});
 }});
 assert.equal((await pssApi("/v1/dashboard/summary")).data.value,1);
 await pssApi("/v1/example",{method:"POST",body:"{}"});
 assert.equal((await pssApi("/v1/dashboard/summary")).data.value,2);
 assert.equal(calls.length,3);
});
test("a GET started before a mutation cannot repopulate stale cache or displace a newer request",async()=>{
 const old=deferred(),start=deferred();let value=1;
 const {pssApi}=setup({handler:async(url,init,n)=>{
   if(n===1){start.resolve();return old.promise}
   if(init.method==="PATCH"){value=2;return json({ok:true,data:{id:"updated"}})}
   return json({ok:true,data:{value}});
 }});
 const stale=pssApi("/v1/provider-capabilities");await start.promise;
 await pssApi("/v1/example",{method:"PATCH",body:"{}"});
 const fresh=pssApi("/v1/provider-capabilities");
 old.resolve(json({ok:true,data:{value:1}}));
 await stale;
 assert.equal((await fresh).data.value,2);
 assert.equal((await pssApi("/v1/provider-capabilities")).data.value,2);
});
test("ambiguous HTML success cannot be treated as acknowledged mutation",async()=>{
 const {pssApi}=setup({handler:async()=>new Response("<html>login gateway</html>",{status:200,headers:{"content-type":"text/html"}})});
 await assert.rejects(pssApi("/v1/tickets/a/messages",{method:"POST",body:"{}"}),/invalid|unverified|confirm/i);
});
test("401 refresh cannot replay the original operation as a different authenticated actor",async()=>{
 const {pssApi,calls}=setup({handler:async(url,init,n)=>n===1?new Response("{}",{status:401}):json({ok:true,data:{id:"sent"}}),refreshSession:async()=>({data:{session:{user:{id:"actor-b"},access_token:"test-token-b"}}})});
 await assert.rejects(pssApi("/v1/tickets/a/messages",{method:"POST",body:"{}"}),/account|session|actor/i);
 assert.equal(calls.length,1);
});
test("expected actor mismatch fails before transmitting a mutation",async()=>{
 const {pssApi,calls}=setup({handler:async()=>json({ok:true})});
 await assert.rejects(pssApi("/v1/example",{method:"POST",body:"{}",expectedActor:"actor-b"}),/account|session|actor/i);
 assert.equal(calls.length,0);
});
test("custom idempotency survives ordinary same-actor 401 retry",async()=>{
 const {pssApi,calls}=setup({handler:async(url,init,n)=>n===1?new Response("{}",{status:401}):json({ok:true,data:{id:"sent"}})});
 await pssApi("/v1/tickets/a/messages",{method:"POST",headers:{"Idempotency-Key":"approved-retry-key"},body:"{}"});
 assert.equal(calls.length,2);
 assert.equal(new Headers(calls[0].init.headers).get("idempotency-key"),"approved-retry-key");
 assert.equal(new Headers(calls[1].init.headers).get("idempotency-key"),"approved-retry-key");
});

test("caller cancellation prevents dispatch and aborts an already-started GET",async()=>{
 const {pssApi,calls}=setup({handler:async(_url,init)=>new Promise((_resolve,reject)=>init.signal.addEventListener("abort",()=>reject(init.signal.reason),{once:true}))});
 const cancelled=new AbortController();cancelled.abort();
 await assert.rejects(pssApi("/v1/shipments",{signal:cancelled.signal}),{name:"AbortError"});assert.equal(calls.length,0);
 const active=new AbortController();const pending=pssApi("/v1/shipments",{signal:active.signal});while(!calls.length)await Promise.resolve();
 active.abort();await assert.rejects(pending,{name:"AbortError"});assert.equal(calls[0].init.signal.aborted,true);
});
test("custom request headers cannot alias cached GETs, and cancellable requests are independent",async()=>{
 const {pssApi,calls}=setup({handler:async(_url,init)=>json({ok:true,data:{scope:new Headers(init.headers).get("x-scope")}})});
 assert.equal((await pssApi("/v1/example")).data.scope,null);
 assert.equal((await pssApi("/v1/example",{headers:{"X-Scope":"a"}})).data.scope,"a");
 assert.equal((await pssApi("/v1/example",{headers:{"X-Scope":"b"}})).data.scope,"b");
 const a=new AbortController(),b=new AbortController();await Promise.all([pssApi("/v1/example",{signal:a.signal}),pssApi("/v1/example",{signal:b.signal})]);assert.equal(calls.length,5);
});
