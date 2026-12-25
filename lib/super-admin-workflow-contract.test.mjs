import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationRoot = new URL("../supabase/migrations/", import.meta.url);
const assignmentSql = await readFile(new URL("202610130003_rbac_audience_scope_hardening.sql", migrationRoot), "utf8");
const onboardingSql = await readFile(new URL("202610290001_super_admin_client_kyc_drafts.sql", migrationRoot), "utf8");
const kycAssignmentGateSql = await readFile(new URL("202611090001_client_kyc_assignment_gate.sql", migrationRoot), "utf8");
const assignmentKycInvariantSql = await readFile(new URL("202611120002_enforce_client_kyc_before_assignment.sql", migrationRoot), "utf8");
const assignmentKycErrorSql = await readFile(new URL("202611120003_return_kyc_error_for_on_hold_assignment.sql", migrationRoot), "utf8");
const membershipInvariantSql = await readFile(new URL("202611120001_one_active_client_membership.sql", migrationRoot), "utf8");
const assignmentRoute = await readFile(new URL("../app/api/admin/employee-client-assignment/route.ts", import.meta.url), "utf8");
const clientIdentitySql = await readFile(new URL("202610300001_client_test_identity_classification.sql", migrationRoot), "utf8");
const clientIdentityRoute = await readFile(new URL("../app/api/admin/client-environment/route.ts", import.meta.url), "utf8");
const adminNavigation = await readFile(new URL("./admin-navigation.ts", import.meta.url), "utf8");
const moduleWorkspace = await readFile(new URL("../components/admin/master-module-workspace.tsx", import.meta.url), "utf8");
const adminDomain = await readFile(new URL("./admin-domain.ts", import.meta.url), "utf8");
const adminShell = await readFile(new URL("../components/admin/admin-shell.tsx", import.meta.url), "utf8");
const adminProvider = await readFile(new URL("../components/admin/admin-provider.tsx", import.meta.url), "utf8");
const bootstrapRoute = await readFile(new URL("../app/api/admin/bootstrap/route.ts", import.meta.url), "utf8");
const assignmentPage = await readFile(new URL("../app/(admin)/client-assignments/page.tsx", import.meta.url), "utf8");
const kycPage = await readFile(new URL("../components/admin/client-kyc-review.tsx", import.meta.url), "utf8");
const auditPage = await readFile(new URL("../app/(admin)/audit-logs/page.tsx", import.meta.url), "utf8");
const employeeDirectory = await readFile(new URL("../app/(admin)/employees/page.tsx", import.meta.url), "utf8");
const employeeDetail = await readFile(new URL("../components/admin/employee-detail.tsx", import.meta.url), "utf8");
const activityHeartbeat = await readFile(new URL("../app/api/admin/activity-heartbeat/route.ts", import.meta.url), "utf8");
const clientDirectoryWorkspace = await readFile(new URL("../components/admin/master-module-workspace.tsx", import.meta.url), "utf8");
test("client ownership transfer is super-admin-only and accepts active clients and employees", () => {
  assert.match(assignmentSql, /if not private\.is_super_admin\(\) then[\s\S]*?raise exception 'super_admin_required'/i);
  assert.match(assignmentSql, /client_accounts where id = target_client_id and status = 'active'/i);
  assert.match(assignmentSql, /employee_profiles ep join public\.profiles p[\s\S]*?ep\.employment_status = 'active' and p\.status = 'active'/i);
  assert.match(assignmentRoute, /await requireSuperAdmin\(\)/);
  assert.match(assignmentRoute, /sessionData\.session\?\.user\.id !== actor\.userId/);
});

test("ownership transfer replaces prior active owners and records before/after attribution atomically", () => {
  assert.match(assignmentSql, /select coalesce\(array_agg\(employee_user_id\)[\s\S]*?where client_id = target_client_id and is_active = true/i);
  assert.match(assignmentSql, /delete from public\.employee_client_assignments where client_id = target_client_id/i);
  assert.match(assignmentSql, /insert into public\.admin_audit_events \(actor_user_id, action, entity_type, entity_id, before_state, after_state\)[\s\S]*?jsonb_build_object\('employeeIds', previous_employee_ids\)[\s\S]*?jsonb_build_object\('employeeId', target_employee_user_id\)/i);
  assert.match(assignmentSql, /create or replace function private\.transfer_employee_client_assignment[\s\S]*?language plpgsql[\s\S]*?security definer/i);
});

test("client ownership bootstrap paginates directories and assignment UI only shows sourced fields", () => {
  assert.match(bootstrapRoute, /readAllPages\(\(from, to\) => supabase\.from\("client_accounts"\)[\s\S]*?\.range\(from, to\)\)/);
  assert.match(bootstrapRoute, /readAllPages\(\(from, to\) => supabase\.from\("employee_client_assignments"\)[\s\S]*?\.range\(from, to\)\)/);
  assert.match(bootstrapRoute, /readAllPages\(\(from, to\) => supabase\.from\("employee_profiles"\)[\s\S]*?\.range\(from, to\)/);
  assert.match(assignmentPage, /Current owner/);
  assert.doesNotMatch(assignmentPage, /Onboarded by|Workload|Search client, code, or city/);
  assert.match(assignmentPage, /No clients match this search/);
});

test("dashboard shipment cards use authoritative organization totals, not the loaded page", () => {
  assert.match(adminProvider, /\/v1\/shipments\?view=tracking&limit=1&offset=0/);
  assert.match(adminProvider, /typeof pagination\?\.total === "number" && Object\.keys\(statuses\)\.length/);
  assert.match(adminProvider, /setShipmentStats\(\{ total: pagination\.total, delayed: Number\(statuses\.delayed \?\? 0\), statuses/);
  assert.match(adminProvider, /Authoritative shipment totals could not be loaded from the shipment register/);
  assert.doesNotMatch(adminProvider, /setShipmentStats\(\{ total: shipmentRows\.length/);
});

test("generic workspace metrics label loaded rows instead of implying organization totals", () => {
  const metricsSection = moduleWorkspace.match(/function metrics\([\s\S]*?function emptyStateCopy/)?.[0] ?? "";
  assert.match(metricsSection, /label: "Loaded records"/);
  assert.match(metricsSection, /label: "Pending among loaded"/);
  assert.doesNotMatch(metricsSection, /label: "Total records"|label: "Production records"/);
});

test("unmapped live modules report a missing data source instead of a successful empty list", () => {
  assert.match(moduleWorkspace, /module\.label} has no connected production data source/);
  assert.doesNotMatch(moduleWorkspace, /: Promise\.resolve\(\[\] as Row\[\]\);/);
});

test("onboarding drafts are limited to Super Admin and start in a non-active state", () => {
  assert.match(onboardingSql, /if not public\.is_super_admin\(\) then/i);
  assert.match(onboardingSql, /values \(normalized_code, normalized_name, 'on_hold'\)/i);
  assert.match(onboardingSql, /values \(created_client_id, 'draft'\)/i);
  assert.match(onboardingSql, /grant execute on function public\.create_client_kyc_draft\(text, text\) to authenticated/i);
});

test("client onboarding reaches KYC before employee ownership", () => {
  assert.match(kycAssignmentGateSql, /new\.status = 'approved'/i);
  assert.match(kycAssignmentGateSql, /set status = 'active'/i);
  assert.match(kycAssignmentGateSql, /client_kyc_not_approved/i);
  const conversionSection = adminProvider.slice(adminProvider.indexOf("const convertProspectToClient"));
  assert.doesNotMatch(conversionSection, /employee-client-assignment/);
});

test("the database boundary blocks every future active assignment before approved KYC", () => {
  assert.match(assignmentKycInvariantSql, /create or replace function private\.enforce_client_kyc_before_assignment/i);
  assert.match(assignmentKycInvariantSql, /security definer/i);
  assert.match(assignmentKycInvariantSql, /new\.is_active = true/i);
  assert.match(assignmentKycInvariantSql, /client_kyc_profiles[\s\S]*status = 'approved'/i);
  assert.match(assignmentKycInvariantSql, /raise exception 'client_kyc_not_approved'/i);
  assert.match(assignmentKycInvariantSql, /defer[rable]* initially immediate/i);
  assert.match(assignmentKycInvariantSql, /drop trigger if exists employee_assignment_requires_approved_kyc/i);
});

test("on-hold assignment attempts return the KYC-specific error before active-status validation", () => {
  assert.match(assignmentKycErrorSql, /where id = target_client_id\) then[\s\S]*?raise exception 'client_not_found'/i);
  assert.match(assignmentKycErrorSql, /client_kyc_profiles where client_id = target_client_id and status = 'approved'[\s\S]*?raise exception 'client_kyc_not_approved'/i);
  assert.match(assignmentKycErrorSql, /client_accounts where id = target_client_id and status = 'active'[\s\S]*?raise exception 'client_not_active'/i);
  assert.match(assignmentRoute, /client_not_active/);
});

test("client membership invariant repairs duplicates and blocks future multiple active workspaces", () => {
  assert.match(membershipInvariantSql, /row_number\(\) over/i);
  assert.match(membershipInvariantSql, /membership_status = 'active'/i);
  assert.match(membershipInvariantSql, /set membership_status = 'suspended'/i);
  assert.match(membershipInvariantSql, /client_memberships_one_active_user_idx/i);
  assert.match(membershipInvariantSql, /create unique index/i);
  assert.match(membershipInvariantSql, /where membership_status = 'active'/i);
});

test("KYC queue reads profiles separately and never presents a failed read as an empty queue", () => {
  assert.match(kycPage, /from\("client_kyc_profiles"\)\.select\("client_id,status,gst_number,pan_number,aadhaar_number,mobile_number,phone_verified_at,review_notes"\)/);
  assert.match(kycPage, /from\("client_accounts"\)\.select\("id,legal_name,client_code,identity_environment"\)/);
  assert.match(kycPage, /from\("client_kyc_documents"\)\.select\("client_id,document_type,object_path,original_filename,status"\)/);
  assert.equal((kycPage.match(/readAllPages\(/g) ?? []).length, 3);
  assert.equal((kycPage.match(/\.range\(from, to\)/g) ?? []).length, 3);
  assert.doesNotMatch(kycPage, /client_accounts\([^)]*\)|client_kyc_documents\([^)]*\)/);
  assert.match(kycPage, /Records are unavailable until the queue request succeeds/);
  assert.match(kycPage, /KYC records could not be read \(\$\{safeErrorCode\(error\.code\)\}\)/);
  assert.match(kycPage, /detailsIncomplete/);
  assert.match(kycPage, /review actions are unavailable until the full record is loaded/);
  assert.match(kycPage, /KYC queue could not be loaded \(network error\)/);
  assert.match(kycPage, /finally\s*\{\s*setLoading\(false\)/);
});

test("client directory links open that client's KYC record without implying one exists", () => {
  assert.match(clientDirectoryWorkspace, /href=\{`\/clients\/onboarding\?client=\$\{encodeURIComponent\(row\.id\)\}`\}/);
  assert.match(kycPage, /new URLSearchParams\(window\.location\.search\)\.get\("client"\)/);
  assert.match(kycPage, /This client does not have an onboarding or KYC record yet\./);
});

test("test identity classification is explicit, reasoned, and audit-backed", () => {
  assert.match(clientIdentitySql, /identity_environment text not null default 'production'/i);
  assert.doesNotMatch(clientIdentitySql, /update public\.client_accounts[\s\S]*?set identity_environment = 'test'[\s\S]*?email/i);
  assert.match(clientIdentitySql, /Classify QA organizations through the audited Super Admin workflow/i);
  assert.match(clientIdentityRoute, /await requireSuperAdmin\(\)/);
  assert.match(clientIdentityRoute, /reason\.length < 8/);
  assert.match(clientIdentityRoute, /before_state: \{ identity_environment: previous \}/);
  assert.match(clientIdentityRoute, /after_state: \{ identity_environment: environment, reason \}/);
  assert.match(clientIdentityRoute, /Classification was rolled back because its audit event could not be recorded/);
});

test("test identities are excluded from production ticket and pickup assignment in UI and Worker", async () => {
  const worker = await readFile(process.env.PSS_WORKER_SOURCE || new URL("../../admin-pss/worker/src/index.ts", import.meta.url), "utf8");
  assert.match(adminDomain, /export function isExplicitTestEmployee[\s\S]*?identityEnvironment === "test"[\s\S]*?explicitTestMarker\.test\(employee\.employeeCode\)[\s\S]*?explicitTestMarker\.test\(employee\.department\)/);
  assert.match(moduleWorkspace, /employees\.filter\(\(employee\) => employee\.status === "Active" && !isExplicitTestEmployee\(employee\)\)/);
  assert.match(moduleWorkspace, /Test identity \(reassign required\)/);
  assert.match(worker, /identity_environment === "test" \|\| explicitTestMarker\.test\(profile\?\.employee_code \?\? ""\) \|\| explicitTestMarker\.test\(profile\?\.department \?\? ""\)/);
});

test("employee activity time is labeled as a panel heartbeat, not authentication last sign-in", () => {
  assert.match(activityHeartbeat, /last_active_at: new Date\(\)\.toISOString\(\)/);
  assert.match(employeeDirectory, /Last panel activity/);
  assert.match(employeeDirectory, /not the authentication last sign-in/i);
  assert.match(employeeDetail, /label: "Last panel activity"/);
});

test("navigation only claims booking, tracking, and audit capabilities that the workspaces provide", () => {
  assert.match(adminNavigation, /Create a single client-context Delhivery B2B credit shipment/);
  assert.match(adminNavigation, /Invoice and e-way bill validation, reviewed credit quote/);
  assert.doesNotMatch(adminNavigation, /single and bulk bookings|Single and bulk booking/i);
  assert.match(adminNavigation, /Read-only tracking timeline/);
  assert.match(adminNavigation, /Worker operations and Super Admin audit events/);
  assert.match(moduleWorkspace, /if \(module\.status !== "live"\)/);
  assert.match(adminNavigation, /Ticket deadline monitoring/);
  assert.doesNotMatch(adminNavigation, /Response and resolution SLA|Employee SLA performance/);
});

test("shipment editor excludes provider-managed references, status, reconciled weight, and ETA", () => {
  const editSection = moduleWorkspace.match(/function openShipmentEditor[\s\S]*?async function saveShipmentEdit/)?.[0] ?? "";
  assert.match(editSection, /description: String\(raw\.description/);
  assert.match(editSection, /origin: String\(raw\.origin/);
  assert.match(editSection, /declared_value: String\(raw\.declared_value/);
  assert.match(moduleWorkspace, /Courier-owned references, status, reconciled weight, and ETA are provider-managed and cannot be edited here/);
  assert.doesNotMatch(editSection, /lr_number|master_awb|provider_reference|courier_status|weight_override_kg|total_weight_kg|eta|edd/);
});

test("global search exposes shipment lookup failures without hiding other suggestions", async () => {
  const shipmentSearch = await readFile(new URL("../hooks/use-shipment-search.ts", import.meta.url), "utf8");
  assert.match(adminShell, /useShipmentSearch\(searchOpen, searchQuery\)/);
  assert.match(adminShell, /shipmentSearchError/);
  assert.match(shipmentSearch, /Shipment search is temporarily unavailable/);
  assert.match(shipmentSearch, /Other matching pages, clients, and employees are still shown/);
  assert.match(adminShell, /role="status"/);
});

test("audit pagination preserves a failed source cursor so the next load can retry it", () => {
  assert.match(auditPage, /worker: workerFailed \|\| !worker \? current\.worker/);
  assert.match(auditPage, /master: masterFailed \|\| !master \? current\.master/);
  assert.match(auditPage, /use Load older events to retry the failed source/);
  assert.doesNotMatch(auditPage, /worker: \{ \.\.\.current\.worker, hasMore: false \}, master: \{ \.\.\.current\.master, hasMore: false \}/);
});

test("ticket escalation status and SLA state remain visible and persisted consistently", async () => {
  const worker = await readFile(process.env.PSS_WORKER_SOURCE || new URL("../../admin-pss/worker/src/index.ts", import.meta.url), "utf8");
  const sla = await readFile(new URL("./ticket-sla.ts", import.meta.url), "utf8");
  assert.match(sla, /status === "escalated" \|\| escalation === "escalated"/);
  assert.match(worker, /payload\.status === "escalated"\) updates = \[\.\.\.updates, \{ field: "escalation_state", value: "escalated" \}\]/);
  assert.match(worker, /lower\(COALESCE\(status, ''\)\) = 'escalated' OR lower\(COALESCE\(escalation_state, ''\)\) IN/);
});

test("sidebar quick access persists pinned and recent routes and filters them by visible permissions", () => {
  assert.match(adminShell, /pss-admin-favorite-pages/);
  assert.match(adminShell, /pss-admin-recent-pages/);
  assert.match(adminShell, /slice\(0, 5\)/);
  assert.match(adminShell, /slice\(0, 6\)/);
  assert.match(adminShell, /permittedRoutes\.get\(href\)/);
  assert.match(adminShell, /aria-pressed=\{isFavorite\}/);
});
