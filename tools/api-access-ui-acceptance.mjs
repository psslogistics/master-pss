// Render actual isolated API-access components using synthetic auth and Worker responses.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {createRequire} from "node:module";
import ts from "typescript";
const require=createRequire(import.meta.url);
const {JSDOM}=await import(process.env.PSS_TEST_DOM_MODULE||"jsdom");
const dom=new JSDOM("<!DOCTYPE html><html><body><div id='root'></div></body></html>",{url:"http://isolated.test"});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,Event:dom.window.Event,IS_REACT_ACT_ENVIRONMENT:true});
Object.defineProperty(globalThis,"navigator",{value:dom.window.navigator,configurable:true});
const React=require("react"),{createRoot}=require("react-dom/client");
const mode=process.argv[2], isClient=mode==="client";
const path=isClient?"../components/block/apiAccessRequests.tsx":"../components/admin/api-access-review.tsx";
let actor="actor-a",handler,rows=[],post=[],pendingClaim=null;
const session=()=>actor?{user:{id:actor}}:null;
const auth={getSession:async()=>({data:{session:session()}}),onAuthStateChange(f){handler=f;return{data:{subscription:{unsubscribe(){handler=undefined;}}}}}};
const request={id:"synthetic-request",client_id:"client-a",name:"Synthetic integration",purpose:"Pilot",status:"pending",scopes:["shipments.read"],claim_by:null};
async function pssApi(path,init={}){
 const expect=init.expectedUserId??init.expectedActor;
 if(expect&&expect!==actor)throw Error("Actor changed");
 if(path==="/v1/me")return {ok:true,client_ids:["client-a"]};
 if(init.method!=="POST")return {ok:true,data:rows};
 const body=JSON.parse(init.body);post.push({path,body,actor:expect});
 if(path.endsWith("/claim")){if(pendingClaim)await pendingClaim;rows=rows.map(r=>({...r,status:"claimed",key_prefix:"pss_live_fixture",key_status:"active"}));return{ok:true,data:{id:"synthetic-key",secret:"pss_live_SYNTHETIC_NOT_REAL",expires_at:"2099-01-01"}};}
 if(path.endsWith("/review")){rows=rows.map(r=>({...r,status:body.decision==="approve"?"approved":"rejected"}));return{ok:true,data:rows[0]};}
 if(path.endsWith("/cancel")){rows=rows.map(r=>({...r,status:"cancelled"}));return{ok:true,data:rows[0]};}
 rows=[{...request,...body,id:body.request_id}];return {ok:true,data:rows[0]};
}
const mocks={"@/lib/pss-api":{pssApi,getPssActor:async()=>actor,getPssErrorDetails:e=>({message:e.message})},"@/lib/supabase/client":{createClient:()=>({auth})}};
const source=await fs.readFile(new URL(path,import.meta.url),"utf8");
const compiled=ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const result={exports:{}};new Function("require","module","exports",compiled)(specifier=>mocks[specifier]??require(specifier),result,result.exports);
const Comp=result.exports.default,root=createRoot(document.getElementById("root")),tick=()=>new Promise(r=>setTimeout(r,0));
const action=async fn=>React.act(async()=>{fn();await tick();await tick()});
const text=()=>document.body.textContent;
const button=t=>[...document.querySelectorAll("button")].find(b=>b.textContent.trim()===t);
const click=async t=>{assert.ok(button(t),t);await action(()=>button(t).click());};
function input(el,value){const proto=el.tagName==="TEXTAREA"?dom.window.HTMLTextAreaElement.prototype:dom.window.HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,"value").set.call(el,value);el.dispatchEvent(new dom.window.Event("input",{bubbles:true}));}
if(isClient){
 await action(()=>root.render(React.createElement(Comp)));
 assert.match(text(),/API access/);assert.equal(button("Request API access").disabled,true);
 await action(()=>input(document.querySelector("input[placeholder]"),"Synthetic integration"));
 await action(()=>input(document.querySelector("textarea"),"Pilot use"));
 assert.equal(button("Request API access").disabled,false);await click("Request API access");
 assert.equal(post.length,1);assert.equal(post[0].body.client_id,"client-a");assert.equal(post[0].actor,"actor-a");assert.match(text(),/pending/);
 assert.equal(button("Claim API key"),undefined);
 rows=rows.map(r=>({...r,status:"approved",claim_by:"2099-01-01T00:00:00Z"}));await click("Refresh request status");
 await click("Claim API key");assert.equal(post.length,1);await click("Confirm one-time claim");
 assert.equal(post.length,2);assert.match(text(),/pss_live_SYNTHETIC_NOT_REAL/);assert.match(text(),/shown once/);
 await click("I have saved the key");assert.doesNotMatch(text(),/pss_live_SYNTHETIC_NOT_REAL/);assert.match(text(),/claimed/);
 // Old result must not be rendered after the user switches account.
 rows=[{...request,status:"approved",claim_by:"2099-01-01T00:00:00Z"}];await click("Refresh request status");await click("Claim API key");
 let resolve;pendingClaim=new Promise(r=>resolve=r);await click("Confirm one-time claim");
 actor="actor-b";rows=[];await action(()=>handler("SIGNED_IN",session()));await action(()=>resolve());
 assert.doesNotMatch(text(),/pss_live_SYNTHETIC_NOT_REAL/);
 assert.match(await fs.readFile(new URL("../components/block/settings.tsx",import.meta.url),"utf8"),/<ApiAccessRequests \/>/);
}else{
 rows=[request];await action(()=>root.render(React.createElement(Comp,{clients:[{id:"client-a",name:"Synthetic Client"}]})));
 assert.match(text(),/Synthetic Client/);await click("Review approval");assert.equal(post.length,0);
 assert.match(text(),/Authorizes a live API key/);await click("Confirm approve");assert.equal(post.length,1);assert.equal(post[0].body.decision,"approve");assert.equal(post[0].actor,"actor-a");
 assert.match(text(),/requesting client can claim/);assert.equal(button("Withdraw approval").disabled,false);
 await click("Withdraw approval");assert.equal(button("Confirm reject").disabled,true);
 await action(()=>input(document.querySelector("textarea"),"Synthetic reason"));await click("Confirm reject");
 assert.equal(post.length,2);assert.equal(post[1].body.note,"Synthetic reason");
 assert.match(await fs.readFile(new URL("../components/admin/master-module-workspace.tsx",import.meta.url),"utf8"),/<ApiAccessReview clients=\{clients\}/);
}
await action(()=>root.unmount());dom.window.close();console.log(mode+" API access UI: request, approval, permissions, claim/revoke state, safe account lifecycle checks passed");
