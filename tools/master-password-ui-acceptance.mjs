// Actual reset-password entrypoint, synthetic browser and HTTP. Never sends a
// real password or uses the deployed auth or Worker.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {createRequire} from "node:module";
import ts from "typescript";
const require=createRequire(import.meta.url);
const {JSDOM}=await import(process.env.PSS_TEST_DOM_MODULE||"jsdom");
const dom=new JSDOM("<!DOCTYPE html><html><body><div id='root'></div></body></html>",{url:"https://synthetic-master.test/reset-password?required=1"});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,Event:dom.window.Event,IS_REACT_ACT_ENVIRONMENT:true});
Object.defineProperty(globalThis,"navigator",{value:dom.window.navigator,configurable:true});
const React=require("react"),{createRoot}=require("react-dom/client"),h=React.createElement;
const routes=[],router={replace:path=>routes.push(path)};
let outcome="partial",calls=[];
globalThis.fetch=async(url,init={})=>{
 calls.push({url,init});
 if(url.startsWith("/api/auth/recovery-status"))return new Response(JSON.stringify({allowed:true,user_id:"synthetic-user",contextToken:"synthetic-proof"}));
 if(url==="/api/auth/reset-password"){
   if(outcome==="partial")return new Response(JSON.stringify({ok:false,password_changed:true,setup_complete:false}),{status:409});
   if(outcome==="mismatch")return new Response(JSON.stringify({ok:true,password_changed:true,setup_complete:true,user_id:"different-user"}),{status:200});
   return new Response(JSON.stringify({ok:true,password_changed:true,setup_complete:true,user_id:"synthetic-user"}),{status:200});
 }
 throw Error("Unexpected isolated request "+url);
};
const source=await fs.readFile(new URL("../app/reset-password/page.tsx",import.meta.url),"utf8");
const compiled=ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const mod={exports:{}};
new Function("require","module","exports",compiled)(id=>{
 if(id==="next/navigation")return{useRouter:()=>router};
 if(id==="@/components/auth/auth-shell")return{default:({children,title,description})=>h("div",{},title,description,children)};
 return require(id);
},mod,mod.exports);
const root=createRoot(document.getElementById("root")),Page=mod.exports.default;
const action=async fn=>React.act(async()=>{fn();await new Promise(r=>setTimeout(r,0));await new Promise(r=>setTimeout(r,0))});
const body=()=>document.body.textContent;
const button=label=>[...document.querySelectorAll("button")].find(b=>b.textContent===label);
const enter=()=>{for(const field of document.querySelectorAll('input[type=password]')){Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype,"value").set.call(field,"synthetic-new-password");field.dispatchEvent(new dom.window.Event("input",{bubbles:true}));}};
const submit=()=>document.querySelector("form").dispatchEvent(new dom.window.Event("submit",{bubbles:true,cancelable:true}));
await action(()=>root.render(h(Page,{key:"partial"})));
assert.equal(calls[0].url,"/api/auth/recovery-status?required=1");
assert.match(body(),/requires a password change/);
await action(enter);
assert.equal(button("Update password").disabled,false);
await action(()=>{submit();submit()});
assert.equal(calls.filter(x=>x.url==="/api/auth/reset-password").length,1);
assert.deepEqual(JSON.parse(calls.at(-1).init.body),{password:"synthetic-new-password",required:true,contextToken:"synthetic-proof"});
assert.match(body(),/Password changed, but account setup is not confirmed/);
assert.equal(button("Update password"),undefined);
await action(()=>button("Return to sign in").click());assert.equal(routes.at(-1),"/login");
outcome="mismatch";
await action(()=>root.render(h(Page,{key:"mismatch"})));await action(enter);await action(submit);
assert.doesNotMatch(body(),/Password updated and account setup verified/);
assert.match(body(),/uncertain/);
outcome="success";
await action(()=>root.render(h(Page,{key:"success"})));await action(enter);await action(submit);
assert.match(body(),/Password updated and account setup verified/);
assert.equal(document.querySelector('input[type=password]').value,"");
await action(()=>root.unmount());
console.log("Real Master required-password UI passed: required route, exact proof forwarding, no duplicate submit, partial and wrong-actor rejection, exact success.");
