import test from "node:test";
import assert from "node:assert/strict";
import {normalizeWorkspaceSlug, workspaceHost, workspaceLink, workspaceLinksEnabled} from "../lib/employee-workspace.ts";
test("Master uses canonical nested employee links and strict slug checks",()=>{
 assert.equal(workspaceHost("rajesh"),"rajesh.admin.psslogistics.in");
 assert.equal(workspaceLink("rajesh"),"https://rajesh.admin.psslogistics.in/sign-in");
 for(const slug of ["",null,"api","employee","auth","admin","mail","www","-rajesh","rajesh-","a.b","xn--bad","a".repeat(64),"RAJESH","x/../../"])assert.equal(workspaceLink(slug),null,String(slug));
 assert.equal(normalizeWorkspaceSlug(" Rajesh "),"rajesh");
});
test("copy/open link stays suppressed until exact pilot slug or verified wildcard activated",()=>{
 const saved={enabled:process.env.NEXT_PUBLIC_EMPLOYEE_WORKSPACE_LINKS_ENABLED,slugs:process.env.NEXT_PUBLIC_EMPLOYEE_WORKSPACE_PUBLISHED_SLUGS};
 try{
  delete process.env.NEXT_PUBLIC_EMPLOYEE_WORKSPACE_LINKS_ENABLED; delete process.env.NEXT_PUBLIC_EMPLOYEE_WORKSPACE_PUBLISHED_SLUGS;
  assert.equal(workspaceLinksEnabled("rajesh"),false);
  process.env.NEXT_PUBLIC_EMPLOYEE_WORKSPACE_LINKS_ENABLED="true";
  assert.equal(workspaceLinksEnabled("rajesh"),false);
  process.env.NEXT_PUBLIC_EMPLOYEE_WORKSPACE_PUBLISHED_SLUGS="meenu, rajesh";
  assert.equal(workspaceLinksEnabled("rajesh"),true);
  assert.equal(workspaceLinksEnabled("meenu"),true);
  assert.equal(workspaceLinksEnabled("other"),false);
  process.env.NEXT_PUBLIC_EMPLOYEE_WORKSPACE_PUBLISHED_SLUGS="*";
  assert.equal(workspaceLinksEnabled("other"),true);
  assert.equal(workspaceLinksEnabled("admin"),false);
 }finally{
  if(saved.enabled===undefined)delete process.env.NEXT_PUBLIC_EMPLOYEE_WORKSPACE_LINKS_ENABLED; else process.env.NEXT_PUBLIC_EMPLOYEE_WORKSPACE_LINKS_ENABLED=saved.enabled;
  if(saved.slugs===undefined)delete process.env.NEXT_PUBLIC_EMPLOYEE_WORKSPACE_PUBLISHED_SLUGS; else process.env.NEXT_PUBLIC_EMPLOYEE_WORKSPACE_PUBLISHED_SLUGS=saved.slugs;
 }
});
