import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\//, "").replace(/^([A-Za-z]):/, "$1:"));
const read = (relative) => fs.readFileSync(path.join(here, "..", relative), "utf8");
const migration = read("supabase/migrations/202610240001_super_admin_task_permission_catalog.sql");
const pricingMigration = read("supabase/migrations/202609300002_pricing_permissions.sql");
const rolesApi = read("app/api/admin/roles/route.ts");
const rolesPage = read("app/(admin)/roles-permissions/page.tsx");
const employeeDetail = read("components/admin/employee-detail.tsx");

const nonEmployeeKeys = [...migration.matchAll(/^\s*\('([^']+)'[^\n]*,\s*false,\s*'employee'/gm)].map((match) => match[1]);

test("catalogue has explicit non-employee permission set", () => {
  assert.deepEqual(nonEmployeeKeys, [
    "admin.roles.create",
    "admin.roles.edit",
    "admin.roles.delete",
    "admin.roles.permissions.manage",
    "admin.employees.permissions.view",
    "admin.employees.permissions.grant",
    "admin.employees.permissions.revoke",
    "admin.couriers.credentials.manage",
    "admin.api_keys.view",
    "admin.api_keys.manage",
    "admin.security.view",
    "admin.security.session_revoke",
    "admin.settings.manage",
  ]);
});

test("separate pricing migration protects provider cost and internal pricing permissions", () => {
  const keys = [...pricingMigration.matchAll(/^\s*\('([^']+)'[^\n]*,\s*false\)/gm)].map(match => match[1]);
  assert.deepEqual(keys, ["admin.pricing.view", "admin.pricing.manage", "admin.pricing.publish", "admin.pricing.override", "admin.provider_cost.view"]);
});

test("role APIs reject non-employee-assignable permissions", () => {
  assert.match(rolesApi, /eq\("assignable_to_employee", true\)/);
  assert.match(rolesApi, /Only non-system employee roles can receive Admin permissions/);
});

test("Master role and employee override editors disable non-assignable controls", () => {
  assert.match(rolesPage, /const assignable = permission\.assignableToEmployee !== false/);
  assert.match(rolesPage, /selected\.id === "role-super" \|\| !assignable/);
  assert.match(employeeDetail, /const assignable = permission\.assignableToEmployee !== false/);
  assert.match(employeeDetail, /disabled=\{!assignable\}/);
});

console.log(`Non-employee permission contract passed (${nonEmployeeKeys.length} catalogue keys covered).`);
