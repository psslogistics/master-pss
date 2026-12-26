// Chromium renders actual Master components with synthetic data and generated
// Tailwind CSS. No real credentials, customer records, or network endpoints.
// Run: PSS_TEST_ESBUILD_MODULE=/.../esbuild/lib/main.js
//      PSS_TEST_PLAYWRIGHT_MODULE=/.../playwright-core/index.mjs
//      PSS_TEST_CHROMIUM=/usr/bin/chromium node tools/master-mobile-ui-acceptance.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const repo=fileURLToPath(new URL("..",import.meta.url));
const esbuild=await import(process.env.PSS_TEST_ESBUILD_MODULE||"esbuild");
const {chromium}=await import(process.env.PSS_TEST_PLAYWRIGHT_MODULE||"playwright-core");
const temp=await mkdtemp(join(tmpdir(),"pss-master-mobile-"));
const postcss=require("postcss"), tailwind=require("@tailwindcss/postcss");
const css=(await postcss([tailwind()]).process(await readFile(join(repo,"app/globals.css"),"utf8"),{from:join(repo,"app/globals.css"),to:join(temp,"master.css")})).css;
const fixture=String.raw`
import React, {useState} from "react";
import {createRoot} from "react-dom/client";
import Shipment from "@/components/admin/master-shipment-workspace-client-v2";
import Tracking from "@/components/admin/master-tracking-workspace";
import RateCards from "@/app/(admin)/rate-cards/page";
import Pricing from "@/app/(admin)/pricing/page";
import Support from "@/components/admin/master-ticket-conversation";
import {Modal} from "@/components/admin/ui";
import {AdminShell} from "@/components/admin/admin-shell";
import {TicketReplyAttempts} from "@/lib/ticket-thread";
const client={id:"a",name:"Synthetic client with extended trading name",assignedToEmployeeName:"Synthetic owner"};
const module={href:"/operations/shipments"};
const rows=[
  {id:"a",title:"Synthetic A",detail:"",status:"booked",meta:"",raw:{id:"a",client_id:"a",lr_number:"LR-SYNTHETIC-LONG-A-0123456789-0123456789",consignor:"Synthetic consignor",consignee:"Synthetic consignee",origin_address:{line:"A very long synthetic warehouse address with meaningful address text",city:"Delhi"},destination_address:"Synthetic destination",pieces:2,total_weight_kg:31,provider:"delhivery",created_at:"2026-12-20",edd:"2026-12-22"}},
  {id:"b",title:"Synthetic B",detail:"",status:"delivered",meta:"",raw:{id:"b",client_id:"a",lr_number:"LR-SYNTHETIC-B",consignor:"Origin B",consignee:"Destination B",pieces:4,total_weight_kg:21,provider:"delhivery",created_at:"2026-12-21",edd:"2026-12-23"}},
];
let calls=0;function ModalFixture(){const [open,setOpen]=useState(false);return <><button onClick={()=>setOpen(true)}>Open review</button><Modal open={open} onClose={()=>setOpen(false)} title="Review record"><label>Reason<input aria-label="Reason" /></label><button onClick={()=>setOpen(false)}>Finish review</button></Modal></>;}
const mode=window.__fixtureMode||"shipment";
const zones=["N1","N2","N3","N4","C1","C2","W1","W2","S1","S2","S3","S4","E1","E2","NE1","NE2"];
const matrix=zones.flatMap((origin_zone,i)=>zones.map((destination_zone,j)=>({origin_zone,destination_zone,rate_per_kg:10+(i*16+j)/100})));
const time="2026-12-24T08:00:00Z", filename="Synthetic_Very_Long_Source_Workbook_Name_Rate_Review_Only.xlsx";
const card={id:"source-a",client_id:"a",account_code:"other",normalization_status:"normalized",normalized_matrix_json:matrix,updated_at:time,original_filename:filename,byte_size:999};
const review={terms:[{key:"fuel",sheet:"Synthetic Terms",cells:[{cell:"A1",value:"Fuel surcharge"}],extracted:{unit:"percent",amount:15,amountCell:"B1"}}],missing:["oda"],warnings:["Check unknown source terms"]};
window.fetch=async(url,init)=>{
 const uri=String(url);
 if(uri.startsWith("/api/admin/rate-cards?"))return Response.json({review,updated_at:time,laneCount:256});
 if(uri==="/api/admin/rate-cards"&&init?.method==="POST"&&init.body.get("validateOnly")==="true")return Response.json({preview:{clientId:"a",fileHash:"a".repeat(64),reviewFingerprint:"c".repeat(64),sourceRevision:null,filename:init.body.get("file").name,accountCode:"other",laneCount:256,zeroLanes:[],rows:matrix,sourceReview:review}});
 if(uri==="/api/admin/rate-cards"&&!init?.method)return Response.json({rateCards:[card]});
 if(uri==="/api/admin/rate-cards"&&init?.method==="GET")return Response.json({rateCards:[card]});
 throw Error("Unexpected fixture request "+uri);
};
window.__pssFixture={client,matrix,review,time,card,get calls(){return calls}};
createRoot(document.getElementById("root")).render(mode==="shell"?<AdminShell isSuperAdmin><p>Synthetic shell contents</p></AdminShell>:<main className="master-operational-content p-3 w-full min-w-0" style={{boxSizing:"border-box"}}>{
 mode==="shipment"?<Shipment module={module} rows={rows} clients={[client]} loading={false} error={null} loadingMore={false} hasMore total={3} statusCounts={{booked:1,delivered:1}} onLoadMore={()=>{calls++;document.body.dataset.loaded=String(calls)}} onRefresh={()=>{throw Error("unexpected refresh")}}/>:
 mode==="tracking"?<Tracking rows={rows} clients={[client]} loading={false} error={null} total={2} onRefresh={()=>{throw Error("Unexpected provider refresh")}}/>:
 mode==="rate-cards"?<RateCards/>:
 mode==="pricing"?<Pricing/>:
 mode==="support"?<Support ticketId="synthetic-a" description="A long synthetic request that is not real customer data" attempts={new TicketReplyAttempts(()=>"synthetic-key")}/>:
 <ModalFixture/>}</main>);
`;
const apiMock=String.raw`
export const getPssActor=async()=>"synthetic-actor";
export async function pssApi(url,init={}) {
 const {matrix,time,card}=window.__pssFixture;
 const version={id:"version-a",client_id:"a",provider:"delhivery",service_level:"b2b",status:"active",minimum_weight_kg:20,volumetric_divisor:2832,gst_percent:18,source_rate_card_id:card.id,source_rate_card_uploaded_at:time,created_at:time,effective_at:time};
 const rules=[{code:"fuel",label:"Fuel",calculation_type:"percent",basis:"freight_plus_docket",value:15,enabled:1},{code:"docket",label:"Docket",calculation_type:"fixed",basis:"freight",value:75,enabled:1}];
 if(init.method&&init.method!=="GET")throw Error("Unexpected mutation "+url);
 if(url.startsWith("/v1/provider-account-policies"))return {data:[{provider:"delhivery",id:"synthetic",account_name:"SYNTHETIC_COURIER",enabled:true}]};
 if(url.startsWith("/v1/pricing/internal/margins"))return {data:[]};
 if(url.startsWith("/v1/pricing/versions?"))return {data:[version]};
 if(url.endsWith("/pricing/versions/version-a"))return {data:{version,rate_matrices:{other:matrix},charge_rules:rules,oda_minimum_override:null,default_client_charge_rules:rules,courier_charge_overrides:{SYNTHETIC_COURIER:{charge_rules:rules,gst_percent:18,minimum_weight_kg:20}}}};
 if(url.startsWith("/v1/tickets/synthetic-a/messages"))return {ok:true,data:[{id:"msg-1",ticket_id:"synthetic-a",message:"Synthetic long message body",author_user_id:"synthetic",created_at:time}],pagination:{limit:100,offset:0,total:1,next_offset:1,has_more:false}};
 throw Error("Unexpected fixture endpoint "+url);
}
`;
const mockedModules={
 "next/navigation":'export const useRouter=()=>({push:(href)=>{document.body.dataset.route=href},replace(){},refresh(){},prefetch(){}});export const usePathname=()=>"/operations/shipments";export const useSearchParams=()=>new URLSearchParams("shipment=a");',
 "next/link":'import React from "react";export default React.forwardRef(function Link({prefetch:_,children,...props},ref){return React.createElement("a",{...props,ref},children);});',
 "next/image":'import React from "react";export default function Image({priority:_,src:__,...props}){return React.createElement("span",{...props,role:"img","aria-label":props.alt});}',
 "@/lib/supabase/client":'export const createClient=()=>({auth:{getUser:async()=>({data:{user:null}})}});',
 "@/components/admin/admin-provider":'export const useAdmin=()=>({clients:[window.__pssFixture.client],auditEvents:[],employees:[],roles:[],workspace:{crmProspects:[],crmFollowUps:[],crmInteractions:[],notifications:[{id:"n",title:"Synthetic notification",detail:"Synthetic notice text",read:false}]}});',
 "@/lib/pss-api":apiMock,
};
let browser;
try{
 await esbuild.build({stdin:{contents:fixture,sourcefile:"mobile-fixture.tsx",loader:"tsx",resolveDir:repo},bundle:true,outfile:join(temp,"fixture.js"),platform:"browser",format:"iife",jsx:"automatic",tsconfig:join(repo,"tsconfig.json"),define:{"process.env.NODE_ENV":'"production"',"process.env.NEXT_PUBLIC_MASTER_FILTER_UNDO_ENABLED":"undefined"},plugins:[{name:"isolated-mocks",setup(build){build.onResolve({filter:/.*/},args=>Object.hasOwn(mockedModules,args.path)?{path:args.path,namespace:"fixture-mock"}:null);build.onLoad({filter:/.*/,namespace:"fixture-mock"},args=>({contents:mockedModules[args.path],loader:"js",resolveDir:repo}));}}]});
 await writeFile(join(temp,"master.css"),css);
 const js=await readFile(join(temp,"fixture.js"),"utf8");
 browser=await chromium.launch({executablePath:process.env.PSS_TEST_CHROMIUM||"/usr/bin/chromium",headless:true,args:["--no-sandbox","--disable-dev-shm-usage"]});
 const page=await browser.newPage();
 const errors=[];
 page.on("pageerror",error=>{errors.push(String(error));console.error("Fixture page error:",String(error));});
 page.setDefaultTimeout(8000);
 await page.route("**/*",route=>route.abort());
 async function setup(mode,width,theme){
   await page.setViewportSize({width,height:800});
   await page.goto("about:blank");
   await page.setContent('<html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div></body></html>');
   await page.evaluate(value=>{window.__fixtureMode=value},mode);
   await page.addStyleTag({content:css});
   await page.addScriptTag({content:js});
   await page.locator("main").waitFor();
   await page.evaluate(dark=>document.documentElement.classList.toggle("dark",dark),theme==="dark");
 }
 async function noOverflow(name,width){
   const measured=await page.evaluate(()=>({document:document.documentElement.scrollWidth,body:document.body.scrollWidth,viewport:window.innerWidth}));
   assert.ok(measured.document<=width+1&&measured.body<=width+1,name+" horizontal overflow: "+JSON.stringify(measured));
 }
 async function height(locator,label,min=44){await locator.waitFor();const box=await locator.boundingBox();assert.ok(box&&box.height>=min-0.5,label+" height: "+JSON.stringify(box));}
 for(const theme of ["light","dark"])for(const width of [320,390,768,1440]){
   await setup("shipment",width,theme);
   const mobile=width<1024;
   await (mobile?page.getByRole("list",{name:"Shipment cards"}):page.locator("table")).waitFor();
   assert.equal(await page.locator("table").isVisible(),!mobile);
   if(mobile){
     await height(page.getByLabel("Status",{exact:true}),"Status filter");
     await height(page.getByLabel("Sort by",{exact:true}),"Sort filter");
     await page.getByLabel("Status",{exact:true}).selectOption("Delivered");
     assert.equal(await page.getByRole("list",{name:"Shipment cards"}).getByRole("listitem").count(),1);
     await page.getByLabel("Status",{exact:true}).selectOption("All");
     await page.getByLabel("Sort by",{exact:true}).selectOption("reference");
     await page.getByRole("button",{name:"Sort: Descending"}).click();
     assert.match(await page.getByRole("list",{name:"Shipment cards"}).getByRole("listitem").first().innerText(),/LR-SYNTHETIC-B/);
     await page.getByRole("button",{name:"Sort: Ascending"}).click();
     assert.match(await page.getByRole("list",{name:"Shipment cards"}).getByRole("listitem").first().innerText(),/LONG-A/);
     const card=page.getByRole("list",{name:"Shipment cards"}).getByRole("listitem").first();
     await card.getByText("Shipment addresses").click();
     assert.match(await card.innerText(),/very long synthetic warehouse address/);
     await card.getByLabel(/Select shipment card/).check();
     assert.match(await page.locator("main").innerText(),/1 selected/);
     await card.getByRole("button",{name:/Open tracking/}).click();
     assert.match(await page.locator("body").getAttribute("data-route"),/LONG-A/);
   } else{
     await page.getByRole("button",{name:"Courier reference"}).click();
     assert.equal(await page.locator("th[aria-sort=ascending]").count(),1);
     const checkbox=page.getByLabel("Select shipment LR-SYNTHETIC-B",{exact:true});
     await checkbox.focus();await page.keyboard.press("Space");
     assert.equal(await checkbox.isChecked(),true);
     assert.equal(await page.locator("body").getAttribute("data-route"),null,"checkbox must not navigate");
   }
   await height(page.getByRole("button",{name:"Load more shipments"}),"Load more");
   await page.getByRole("button",{name:"Load more shipments"}).click();
   assert.equal(await page.locator("body").getAttribute("data-loaded"),"1");
   await noOverflow("shipment:"+theme,width);
   console.log("PASS shipment",width,theme);
 }
 for(const width of [320,390,1440])for(const theme of ["light","dark"]){
   await setup("rate-cards",width,theme);
   await page.getByLabel("Rate card client").selectOption("a");
   await page.getByLabel("Rate card target").selectOption("other");
   const file="Synthetic_Long_Review_Only_Filename.xlsx";
   await page.locator('input[type=file]').setInputFiles({name:file,mimeType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",buffer:Buffer.from("synthetic")});
   await page.getByRole("button",{name:"Preview rates"}).click();
   await page.getByText("Preview only. No rates have been saved or published.").waitFor();
   await page.getByText("Review all parsed routes and rates").click();
   assert.equal(await page.getByRole("region",{name:"Parsed rate rows"}).locator("tr").count(),257);
   await page.getByText(/Review 1 source terms/).click();
   const terms=page.getByRole("region",{name:"Source term evidence rows"});
   await terms.focus();assert.equal(await terms.evaluate(el=>el===document.activeElement),true);
   await noOverflow("rate cards:"+theme,width);
   if(width<768){
     await height(page.getByRole("button",{name:"Save source card"}),"Save source");
     await height(page.getByLabel("Rate card target"),"Rate card target");
   }
   console.log("PASS rate cards",width,theme);
 }
 for(const width of [320,390,1440])for(const theme of ["light","dark"]){
   await setup("pricing",width,theme);
   await page.getByLabel("Client",{exact:true}).selectOption("a");
   await page.getByText("Per-client rate matrices",{exact:true}).waitFor();
   const matrix=page.getByRole("region",{name:"Rate matrix for Standard B2B fallback"});
   assert.equal(await matrix.locator("input").count(),256);
   await matrix.focus();assert.equal(await matrix.evaluate(el=>el===document.activeElement),true);
   await page.getByRole("combobox").filter({has:page.getByRole("option",{name:"SYNTHETIC_COURIER"})}).selectOption("SYNTHETIC_COURIER");
   await noOverflow("pricing:"+theme,width);
   if(width<768){await height(page.getByRole("button",{name:"Preview PSS charge"}),"Preview quote");await height(matrix.locator("input").first(),"Rate input");}
   console.log("PASS pricing",width,theme);
 }
 for(const width of [320,390,1440])for(const theme of ["light","dark"]){
   await setup("support",width,theme);
   await page.getByText("Synthetic long message body").waitFor();
   await height(page.getByRole("button",{name:"Refresh newest messages"}),"Refresh messages");
   await page.getByLabel("Support reply").fill("Draft only");
   await height(page.getByRole("button",{name:"Send reply"}),"Send reply");
   assert.equal(await page.getByRole("button",{name:"Send reply"}).isEnabled(),true);
   await noOverflow("support:"+theme,width);
   console.log("PASS support",width,theme);
   await setup("modal",width,theme);
   await page.getByRole("button",{name:"Open review"}).click();
   const dlg=page.getByRole("dialog",{name:"Review record"});
   await dlg.waitFor();
   assert.equal(await dlg.evaluate(el=>el===document.activeElement),true);
   await page.keyboard.press("Tab");
   assert.equal(await dlg.getByRole("button",{name:"Close dialog"}).evaluate(el=>el===document.activeElement),true);
   await page.keyboard.press("Shift+Tab");
   assert.equal(await dlg.getByRole("button",{name:"Finish review"}).evaluate(el=>el===document.activeElement),true);
   await page.keyboard.press("Tab");
   assert.equal(await dlg.getByRole("button",{name:"Close dialog"}).evaluate(el=>el===document.activeElement),true);
   await page.keyboard.press("Escape");
   assert.equal(await dlg.count(),0);
   assert.equal(await page.getByRole("button",{name:"Open review"}).evaluate(el=>el===document.activeElement),true);
   await noOverflow("modal:"+theme,width);
   console.log("PASS modal",width,theme);
 }
 for(const width of [320,390,1440])for(const theme of ["light","dark"]){
   await setup("tracking",width,theme);
   await page.getByRole("region",{name:"Shipment tracking details"}).waitFor();
   const ref=page.getByRole("heading",{name:/LRN LR-SYNTHETIC-LONG-A/});
   await ref.waitFor();assert.equal(await ref.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
   await height(page.getByRole("button",{name:"Refresh tracking"}),"Tracking refresh");
   await height(page.getByRole("button",{name:"Copy shipment reference"}),"Tracking reference");
   await noOverflow("tracking:"+theme,width);
   console.log("PASS tracking",width,theme);
 }
 for(const width of [320,390,1440])for(const theme of ["light","dark"]){
   await setup("shell",width,theme);
   await page.getByText("Synthetic shell contents").waitFor();
   if(width<768){
     await height(page.getByRole("button",{name:"Toggle Sidebar"}),"Sidebar trigger");
     await height(page.getByRole("button",{name:"Search control center"}),"Global search");
     await height(page.getByRole("button",{name:"Notifications",exact:true}),"Notification button");
     await page.getByRole("button",{name:"Toggle Sidebar"}).click();
     const drawer=page.locator('[data-mobile="true"]');
     await drawer.waitFor();await height(drawer.getByRole("button",{name:"Close",exact:true}),"Sidebar close");
     await drawer.getByRole("button",{name:"Close",exact:true}).click();
     await drawer.waitFor({state:"hidden"});
   }
   await page.getByRole("button",{name:"Notifications",exact:true}).click();
   await page.getByText("Synthetic notification").waitFor();
   const notice=page.getByText("Synthetic notification");
   const box=await notice.boundingBox();assert.ok(box&&box.x>=0&&box.x+box.width<=width+1);
   await page.keyboard.press("Escape");
   await page.getByRole("button",{name:"Search control center"}).click();
   await page.getByPlaceholder("Search employees, clients, shipment LR / LRN...").waitFor();
   await noOverflow("shell:"+theme,width);
   await page.keyboard.press("Escape");
   console.log("PASS shell",width,theme);
 }
 assert.deepEqual(errors,[]);
 console.log("PASS all 44 rendered real-component viewport/theme states; no external requests or writes.");
}finally{await browser?.close();await rm(temp,{recursive:true,force:true});}
