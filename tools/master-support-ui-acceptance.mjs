// Runs MasterModuleWorkspace, the actual customer-facing support entrypoint,
// in a synthetic DOM with in-memory record and Worker mocks. Never uses live auth.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {createRequire} from "node:module";
import {execFileSync} from "node:child_process";
import ts from "typescript";
import * as identity from "../lib/client-identity.ts";
import * as tickets from "../lib/ticket-thread.ts";
import * as sla from "../lib/ticket-sla.ts";
import * as csv from "../lib/csv.ts";
import * as approval from "../lib/finance-approval.ts";
const require=createRequire(import.meta.url);
const {JSDOM}=await import(process.env.PSS_TEST_DOM_MODULE || "jsdom");
const dom=new JSDOM("<!DOCTYPE html><html><body><div id='root'></div></body></html>",{url:"http://isolated.test/support/tickets"});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,Event:dom.window.Event,IS_REACT_ACT_ENVIRONMENT:true});
Object.defineProperty(globalThis,"navigator",{value:dom.window.navigator,configurable:true});
const React=require("react"), {createRoot}=require("react-dom/client");
const h=React.createElement;
const moduleInfo={href:"/support/tickets",label:"Support tickets",description:"Synthetic",requiredPermission:"x",status:"live",capabilities:[]};
const clients=[{id:"client-a",name:"Client A"},{id:"client-b",name:"Client B"}],employees=[{id:"emp-a",name:"Employee A",status:"Active",identityEnvironment:"production"},{id:"emp-b",name:"Employee B",status:"Active",identityEnvironment:"production"}];
const records=[{id:"ticket-a",client_id:"client-a",title:"Ticket Alpha",description:"Original A",status:"open",assigned_to_user_id:"emp-a",priority:"normal",created_at:"2026-12-24T09:00:00Z"},{id:"ticket-b",client_id:"client-b",title:"Ticket Beta",description:"Original B",status:"open",assigned_to_user_id:"emp-b",priority:"normal",created_at:"2026-12-24T09:00:00Z"}];
const messagesA=Array.from({length:501},(_,i)=>({id:"a-"+(501-i),ticket_id:"ticket-a",message:"Synthetic A reply "+(501-i),author_user_id:"actor-a",created_at:"2026-12-24T10:00:00Z"}));
const messagesB=[{id:"b-1",ticket_id:"ticket-b",message:"Synthetic B latest",author_user_id:"actor-a",created_at:"2026-12-24T10:00:00Z"}];
let posts=[],getCalls=[],failure=true,actor="actor-a",malformedB=false,actorReads=0;
let pauseB;
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve}}
function messagePage(rows,offset){const data=rows.slice(offset,offset+100);return {ok:true,data,pagination:{limit:100,offset,total:rows.length,next_offset:offset+data.length,has_more:offset+data.length<rows.length}}}
async function pssApi(path,init={}) {
 const url=new URL(path,"http://mock.invalid");getCalls.push({path,init});
 if(init.expectedActor&&init.expectedActor!==actor)throw Error("The signed-in account changed");
 if(url.pathname==="/v1/tickets")return {ok:true,data:records,pagination:{total:2,next_offset:2,has_more:false,status_counts:{open:2,attention:0}}};
 const id=url.pathname.match(/^\/v1\/tickets\/([^/]+)\/messages$/)?.[1];
 if(!id)throw Error("Unexpected isolated endpoint "+path);
 if(init.method==="POST"){
   posts.push({id,body:JSON.parse(init.body),key:init.headers["Idempotency-Key"]});
   if(failure){failure=false;throw Error("Synthetic timeout after commit");}
   return {ok:true,data:{id:"ack-"+id,ticket_id:id}};
 }
 if(id==="ticket-b"&&pauseB)return pauseB.promise;
 const rows=id==="ticket-a"?messagesA:malformedB?[messagesA[0]]:messagesB;
 if(!url.searchParams.has("limit"))return{ok:true,data:[...rows].reverse().slice(0,500)};
 return messagePage(rows,Number(url.searchParams.get("offset")??0));
}
const cn=(...v)=>v.filter(Boolean).join(" ");
const ui={inputClass:"input",EmptyState:({title,description})=>h("div",{},title,description),Field:({label,children})=>h("label",{},label,children),Modal:({open,children})=>open?h("div",{},children):null,StatusBadge:({children})=>h("span",{},children)};
const fakeSearch=new URLSearchParams();
const mocks={
 "@/lib/client-identity":identity,"@/lib/ticket-thread":tickets,"@/lib/ticket-sla":sla,"@/lib/csv":csv,"@/lib/finance-approval":approval,
 "@/lib/utils":{cn},"@/lib/admin-domain":{isExplicitTestEmployee:()=>false},
 "@/components/admin/admin-provider":{useAdmin:()=>({clients,employees})},
 "@/components/admin/ui":ui,"@/components/ui/dropdown":{default:({label,value,onChange,options})=>h("select",{"aria-label":label,value,onChange:e=>onChange(e.target.value)},h("option",{value:""},"All"),...options.map(v=>h("option",{key:v,value:v},v)))},
 "@/lib/pss-api":{pssApi,getPssActor:async()=>{actorReads++;return actor}},
 "next/link":{default:({children,...props})=>h("a",props,children)},
 "next/navigation":{useRouter:()=>({push(){},replace(){}}),useSearchParams:()=>fakeSearch},
};
function compile(source) {
 const compiled=ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const compiledModule={exports:{}};
 new Function("require","module","exports",compiled)(specifier=>{
   if(specifier in mocks)return mocks[specifier];
   if(specifier.startsWith("@/components/admin/"))return {default:()=>null};
   return require(specifier);
 },compiledModule,compiledModule.exports);return compiledModule.exports;
}
const conversation=compile(await fs.readFile(new URL("../components/admin/master-ticket-conversation.tsx",import.meta.url),"utf8"));
mocks["@/components/admin/master-ticket-conversation"]=conversation;
const originalSource=process.env.PSS_BASELINE_MASTER?execFileSync("git",["show","33ee037:components/admin/master-module-workspace.tsx"],{encoding:"utf8"}):await fs.readFile(new URL("../components/admin/master-module-workspace.tsx",import.meta.url),"utf8");
const Page=compile(originalSource).default;
const root=createRoot(document.getElementById("root"));
const tick=()=>new Promise(r=>setTimeout(r,0));
const action=async fn=>React.act(async()=>{fn();await tick();await tick()});
const body=()=>document.body.textContent;
const findButton=t=>[...document.querySelectorAll("button")].find(b=>b.textContent.trim()===t);
const rowButton=t=>[...document.querySelectorAll("button")].find(b=>b.textContent.includes(t));
const input=(el,text)=>{if(!el)throw Error("Test input unavailable");if(el.tagName==="TEXTAREA")Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype,"value").set.call(el,text);else Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,"value").set.call(el,text);el.dispatchEvent(new dom.window.Event("input",{bubbles:true}));};
const draft=()=>document.querySelector("textarea");
await action(()=>root.render(h(Page,{module:moduleInfo})));
assert.match(body(),/Ticket Alpha/);
if(process.env.PSS_BASELINE_MASTER){
 await action(()=>input(draft(),"Confidential Alpha-only response"));
 await action(()=>rowButton("Ticket Beta").click());
 assert.equal(draft()?.value,"","Baseline should never transfer Alpha draft to Beta");
 assert.match(body(),/Synthetic A reply 501/);
 process.exit(0);
}
assert.match(body(),/Synthetic A reply 501/,"Latest message beyond legacy 500 is visible");
assert.match(body(),/Showing 100 of 501 recorded messages/);
await action(()=>findButton("Load older messages").click());
assert.match(body(),/Showing 200 of 501 recorded messages/);
assert.match(body(),/Synthetic A reply 302/);
assert.ok(getCalls.some(x=>x.path.includes("offset=100")&&x.init.cache==="no-store"));
await action(()=>input(draft(),"Confidential Alpha-only response"));
assert.equal(draft().value,"Confidential Alpha-only response");
pauseB=deferred();
await action(()=>rowButton("Ticket Beta").click());
assert.equal(draft().value,"");
assert.doesNotMatch(body(),/Synthetic A reply 501/);
assert.equal(findButton("Send reply").disabled,true);
pauseB.resolve(messagePage(messagesB,0));await action(()=>{});pauseB=null;
assert.match(body(),/Synthetic B latest/);
await action(()=>rowButton("Ticket Alpha").click());
assert.equal(draft().value,"","Unsaved draft does not move or reappear after changing tickets");
await action(()=>input(draft(),"Retry-safe Alpha response"));
await action(()=>findButton("Send reply").click());
assert.equal(posts.length,1);assert.equal(posts[0].id,"ticket-a");
assert.match(body(),/unconfirmed outcome/);
assert.equal(draft().disabled,true);
await action(()=>rowButton("Ticket Beta").click());assert.equal(draft().value,"");
await action(()=>rowButton("Ticket Alpha").click());assert.equal(draft().value,"Retry-safe Alpha response");
await action(()=>findButton("Retry identical reply").click());assert.equal(posts.length,2);
assert.equal(posts[1].key,posts[0].key);assert.deepEqual(posts[1].body,posts[0].body);
assert.match(body(),/Reply acknowledged for this ticket/);assert.equal(draft().value,"");
await action(()=>input(document.querySelector('input[placeholder="Search support tickets"]'),"Ticket Beta"));
assert.doesNotMatch(body(),/Selected recordTicket Alpha/);
assert.equal(draft(),null,"Explicit filtered selection is cleared, not replaced by another ticket");
await action(()=>rowButton("Ticket Beta").click());assert.match(body(),/Synthetic B latest/);
malformedB=true;
await action(()=>findButton("Refresh newest messages").click());
assert.doesNotMatch(body(),/Synthetic A reply 501/);assert.match(body(),/different ticket/);
assert.equal(findButton("Send reply").disabled,true);
malformedB=false;await action(()=>findButton("Refresh newest messages").click());
await action(()=>input(draft(),"Actor pinned reply"));
actor="actor-b";await action(()=>findButton("Send reply").click());
assert.equal(posts.length,2,"Changed authenticated actor never transmits previous operator's reply");
assert.match(body(),/account changed/);
await action(()=>root.unmount());
console.log("Real Master support entrypoint passed: newest 501st reply, older page, ticket switching during reads, scoped drafts, same-key uncertain replay, explicit hidden selection, malformed scope and actor change.");

// The real conversation under StrictMode must cancel a never-started setup,
// run exactly one auth lookup, and ignore an old ticket's deferred reply.
actor="actor-a";
const strictRoot=createRoot(document.getElementById("root"));
const attemptStore=new tickets.TicketReplyAttempts();
const view=id=>h(React.StrictMode,null,h(conversation.default,{key:id,ticketId:id,description:"Synthetic request",attempts:attemptStore}));
const beforeReads=actorReads;
const beforeGets=getCalls.length;
await action(()=>strictRoot.render(view("ticket-a")));
assert.equal(actorReads-beforeReads,1,"StrictMode setup/cleanup/setup must start one auth lookup");
assert.equal(getCalls.slice(beforeGets).filter(x=>x.path.includes("/ticket-a/messages")).length,1);
assert.match(body(),/Synthetic A reply 501/);
pauseB=deferred();
await action(()=>strictRoot.render(view("ticket-b")));
assert.doesNotMatch(body(),/Synthetic A reply 501/);
assert.equal(findButton("Send reply").disabled,true);
await action(()=>strictRoot.render(view("ticket-a")));
assert.match(body(),/Synthetic A reply 501/);
pauseB.resolve(messagePage(messagesB,0));await action(()=>{});pauseB=null;
assert.doesNotMatch(body(),/Synthetic B latest/);
assert.match(body(),/Synthetic A reply 501/);
assert.equal(posts.length,2,"Lifecycle reads must never transmit a write");
await action(()=>strictRoot.unmount());
console.log("PASS StrictMode mount cancellation, single lookup, stale ticket resolution and no mutations");
