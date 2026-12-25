import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
const read = name=>readFileSync(new URL(name,import.meta.url),"utf8");
const css = read("../app/globals.css");
const light = css.match(/:root\s*\{([\s\S]*?)\n\}/)[1];
const dark = css.match(/\.dark\s*\{([\s\S]*?)\n\}/)[1];
const color = (block,name)=>block.match(new RegExp(`--${name}: (#(?:[0-9a-f]{6}));`,"i"))[1];
const rgb = hex=>hex.match(/[0-9a-f]{2}/gi).map(n=>parseInt(n,16));
const hex = c=>"#"+c.map(n=>Math.round(n).toString(16).padStart(2,"0")).join("");
const blend=(fg,bg,a)=>hex(rgb(fg).map((n,i)=>n*a+rgb(bg)[i]*(1-a)));
const lum=c=>rgb(c).map(n=>n/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((l,n,i)=>l+n*[.2126,.7152,.0722][i],0);
const contrast=(a,b)=>(Math.max(lum(a),lum(b))+.05)/(Math.min(lum(a),lum(b))+.05);
test("muted and destructive status text meet AA at representative light and dark surfaces",()=>{
 for(const [block,bg,muted,card,buttonFg] of [[light,"#ffffff","#f6f6f7","#ffffff","#ffffff"],[dark,"#000000","#29292b","#1c1c1e","#211b1b"]]){
  const m=color(block,"muted-foreground"),d=color(block,"destructive");
  for(const surface of [bg,muted,card]) {assert.ok(contrast(m,surface)>=4.5);assert.ok(contrast(d,blend(d,surface,.1))>=4.5);}
  assert.ok(contrast(d,buttonFg)>=4.5);
 }
 assert.ok(contrast(color(dark,"primary-foreground"),"#0a84ff")>=4.5);
 assert.ok(contrast("#53657b","#f8fafc")>=4.5);
 assert.ok(contrast("#526279","#fcfdff")>=4.5);
 assert.ok(contrast("#546477","#ffffff")>=4.5);
});
test("auth touch controls and password state stay explicitly accessible",()=>{
 const login=read("../app/login/page.tsx"), reset=read("../app/reset-password/page.tsx"), shell=read("../components/auth/auth-shell.tsx");
 assert.match(login,/aria-pressed=\{showPassword\}[^>]*size-11/);
 assert.match(login,/min-h-11[^>]*>Forgot password\?/);
 assert.match(login,/pr-14/);
 assert.match(reset,/min-h-11[^>]*>Retry verification/);
 assert.match(shell,/text-\[#526279\]">\{description\}/);
});
test("audited operational functional labels gain the 12px floor without broad style overrides",()=>{
 for(const name of ["../components/admin/master-shipment-workspace-client-v2.tsx","../components/admin/master-module-workspace.tsx","../components/admin/master-ticket-conversation.tsx","../app/(admin)/pricing/page.tsx"])assert.doesNotMatch(read(name),/text-\[(?:10|11)px\]/);
});
