import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import { safeErrorDigest, serverErrorEvent } from "./safe-error-reference.ts";
const read=path=>readFileSync(new URL(path,import.meta.url),"utf8");
test("server error events contain only safe digest and enumerated metadata",()=>{
 const err=Object.assign(Error("private"),{digest:"secret-customer-key",request:{headers:{Authorization:"secret"}}});
 assert.deepEqual(serverErrorEvent(err,"GET","route"),{event:"master_request_error",digest:null,method:"GET",routeType:"route"});
 assert.equal(safeErrorDigest({digest:"123456"}),"123456");assert.equal(safeErrorDigest({digest:"x".repeat(500)}),null);assert.equal(serverErrorEvent(err,"SECRET","https://secret").method,"OTHER");
});
test("liveness is no-store, minimal, and bypasses auth only for exact health path",()=>{
 const route=read("../app/api/health/route.ts"),proxy=read("../proxy.ts");assert.match(route,/ok: true, service: "master-panel"/);assert.match(route,/Cache-Control.*no-store/);assert.doesNotMatch(route,/fetch\(|SUPABASE|process\.env/);assert.match(proxy,/pathname === "\/api\/health"/);assert.match(proxy,/return updateSession\(request\)/);
});
test("catch-all workspace dynamically imports heavy route-specific components",()=>{
 const source=read("../components/admin/master-module-workspace.tsx");for(const name of ["master-booking-workspace","master-pickup-form","master-tracking-workspace","master-shipment-workspace-client-v2","margin-workspace","credit-receipt-panel"]){assert.ok(source.includes(`dynamic(() => import("@/components/admin/${name}"`),name);}
});
