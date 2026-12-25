// Real pinned @supabase/ssr + browser DOM cookie jar + actual NextRequest/Response.
// Provider is a completely synthetic fetch fixture; no network is permitted.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {createHmac} from "node:crypto";
import ts from "typescript";
const require=createRequire(import.meta.url);
const {JSDOM}=await import(process.env.PSS_TEST_DOM_MODULE||"jsdom");
const dev=process.argv.includes("--dev");
const origin=dev?"http://localhost:3098/":"https://master.synthetic.test/";
const dom=new JSDOM("<html></html>",{url:origin});
Object.assign(globalThis,{window:dom.window,document:dom.window.document});
Object.defineProperty(globalThis,"navigator",{value:dom.window.navigator,configurable:true});
process.env.NODE_ENV=dev?"development":"production";
process.env.NEXT_PUBLIC_SUPABASE_URL="https://synthetic-auth.test";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="synthetic-test-publishable";
const user={id:"11111111-1111-4111-8111-111111111111",aud:"authenticated",role:"authenticated",email:"qa@synthetic.test",app_metadata:{},user_metadata:{},created_at:"2026-01-01T00:00:00Z"};
function token(exp){const b64=o=>Buffer.from(JSON.stringify(o)).toString("base64url");const h=b64({alg:"HS256",typ:"JWT"}),p=b64({exp,iat:exp-3600,sub:user.id,aud:"authenticated",role:"authenticated",session_id:"22222222-2222-4222-8222-222222222222"});return `${h}.${p}.${createHmac("sha256","synthetic-test-secret").update(`${h}.${p}`).digest("base64url")}`;}
const now=Math.floor(Date.now()/1000);
const session=(label,exp=now+3600)=>({access_token:token(exp),refresh_token:`synthetic-${label}`,expires_in:exp-now,expires_at:exp,token_type:"bearer",user});
const requests=[];
globalThis.fetch=async(input,init)=>{
 const url=new URL(typeof input==="string"?input:input.url); assert.equal(url.hostname,"synthetic-auth.test","No external network allowed"); requests.push(url.pathname+url.search);
 let body;
 if(url.pathname==="/auth/v1/token") body=session(url.searchParams.get("grant_type")==="refresh_token"?"refreshed":"login");
 else if(url.pathname==="/auth/v1/user") body=user;
 else if(url.pathname==="/auth/v1/logout") return new Response(null,{status:204});
 else throw new Error("Unexpected synthetic provider route: "+url.pathname);
 return new Response(JSON.stringify(body),{status:200,headers:{"content-type":"application/json"}});
};
const next=require("next/server");
let jarCookies=[]; const written=[];
const store={getAll:()=>jarCookies,set:(name,value,options)=>{written.push({name,value,options});jarCookies=jarCookies.filter(c=>c.name!==name);if(value)jarCookies.push({name,value});}};
const modules=new Map();
function load(name){if(modules.has(name))return modules.get(name);const src=readFileSync(new URL(`../lib/supabase/${name}.ts`,import.meta.url),"utf8");const compiled=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const m={exports:{}};new Function("require","module","exports",compiled)(s=>s==="./cookie-options"?load("cookie-options"):s==="next/headers"?{cookies:async()=>store}:require(s),m,m.exports);modules.set(name,m.exports);return m.exports;}
const browser=load("client").createClient();
const login=await browser.auth.signInWithPassword({email:user.email,password:"synthetic-test-only"});assert.ifError(login.error);await browser.auth.stopAutoRefresh();
const all=dom.cookieJar.getCookiesSync(origin);assert.ok(all.length);for(const c of all){assert.equal(c.secure,!dev);assert.equal(c.httpOnly,false);assert.equal(c.hostOnly,true);assert.equal(c.sameSite,"lax");assert.equal(c.path,"/");}if(!dev)assert.equal(dom.cookieJar.getCookiesSync("http://master.synthetic.test/").length,0);assert.equal(dom.cookieJar.getCookiesSync("https://another.synthetic.test/").length,0);assert.equal((await browser.auth.getSession()).data.session.user.id,user.id);
jarCookies=all.map(c=>({name:c.key,value:c.value}));
const server=await load("server").createClient();const read=await server.auth.getSession();assert.ifError(read.error);assert.equal(read.data.session.user.id,user.id);await server.auth.refreshSession();assert.ok(written.length);for(const c of written){assert.equal(c.options.secure,!dev);assert.equal(c.options.httpOnly,false);assert.equal(c.options.domain,undefined);assert.equal(c.options.sameSite,"lax");}
if(dev){const logout=await browser.auth.signOut({scope:"local"});assert.ifError(logout.error);assert.equal(dom.cookieJar.getCookiesSync(origin).length,0);console.log("PASS real browser and server auth cookie sign-in/refresh/logout on HTTP localhost development");dom.window.close();process.exit(0);}
// Refresh an older/expired cookie through the real middleware route. Verify request forwarding, secure outgoing cookies, and anti-cache response headers.
const cookieName=all[0].key;
const expired="base64-"+Buffer.from(JSON.stringify(session("expired",now-600))).toString("base64url");
const req=new next.NextRequest("https://master.synthetic.test/dashboard",{headers:{Cookie:`${cookieName}=${expired}`}});
const response=await load("proxy").updateSession(req);
assert.match(response.headers.get("cache-control")??"",/private.*no-store/);assert.equal(response.headers.get("expires"),"0");assert.equal(response.headers.get("pragma"),"no-cache");
const refreshed=response.cookies.getAll();assert.ok(refreshed.length);for(const c of refreshed){assert.equal(c.secure,true);assert.equal(c.httpOnly,false);assert.equal(c.domain,undefined);assert.equal(c.sameSite,"lax");}
const forwarded=response.headers.get("x-middleware-request-cookie");assert.ok(forwarded);assert.doesNotMatch(forwarded,new RegExp(expired));
for(const c of refreshed)dom.cookieJar.setCookieSync(`${c.name}=${c.value}; Secure; SameSite=Lax; Path=/`,"https://master.synthetic.test/");
const updated=(await browser.auth.getSession()).data.session;assert.equal(updated.refresh_token,"synthetic-refreshed");
const logout=await browser.auth.signOut({scope:"local"});assert.ifError(logout.error);assert.equal(dom.cookieJar.getCookiesSync("https://master.synthetic.test/").length,0);assert.ok(requests.some(p=>p.includes("grant_type=refresh_token")));
// Local development retains HTTP session compatibility without changing names or paths.
process.env.NODE_ENV="development";modules.delete("cookie-options");assert.deepEqual(load("cookie-options").authCookieOptions,{secure:false,sameSite:"lax",path:"/"});
console.log("PASS real Supabase SSR browser sign-in, cookie attributes, server read/refresh, proxy refresh forwarding + no-cache, browser sign-out and development policy; synthetic provider only");dom.window.close();process.exit(0);
