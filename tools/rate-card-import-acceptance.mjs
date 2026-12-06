import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import { randomUUID } from "node:crypto";

const source = await fs.readFile(new URL("../app/api/admin/rate-cards/route.ts", import.meta.url), "utf8");
const helpers = source.slice(source.indexOf("const allowed"), source.indexOf("export async function GET"));
const post = source.slice(source.indexOf("export async function POST"), source.indexOf("export async function PATCH"));
assert(helpers && post, "find the real parser and upload entry point");
const transpiled = ts.transpileModule(helpers + "\n" + post.replace("export async function POST", "async function POST") + "\nglobalThis.post = POST;", {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.Script },
}).outputText;

const writes = [];
const admin = {
  from(table) {
    return {
      select() { return this; },
      eq() { return this; },
      async maybeSingle() { return { data: { id: "fixture", object_path: "previous-active-object" } }; },
      upsert(payload) { writes.push(["save", table, payload.normalized_matrix_json.length]); return this; },
      async single() { return { data: { id: "fixture" } }; },
      async insert() { writes.push(["audit", table]); },
    };
  },
  storage: { from() {
    return { upload: async () => { writes.push(["upload"]); return {}; }, remove: async () => { writes.push(["remove"]); } };
  } },
};
const context = vm.createContext({
  console, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer, Blob, Response, DecompressionStream, File,
  crypto: { randomUUID },
  NextResponse: { json: (body, init) => ({ body, status: init?.status ?? 200 }) },
  requireSuperAdmin: async () => ({ userId: "test-admin" }),
  createAdminClient: () => admin,
});
vm.runInContext(transpiled, context);

const zones = ["N1", "N2", "E", "NE", "W1", "W2", "S1", "S2", "Central"];
const matrix = (fault) => ["From," + zones.join(","), ...zones.map((from, i) =>
  [from, ...zones.map((_, j) => i === 0 && j === 1 && fault !== undefined ? fault : (i + 2) * 10 + j)].join(",")
)].join("\n");
async function upload(input, { preview = false, mime = "text/csv", account = "04" } = {}) {
  const form = new FormData();
  form.set("clientId", "fixture"); form.set("accountCode", account);
  form.set("file", new File([input], "synthetic." + (mime === "text/csv" ? "csv" : "pdf"), { type: mime }));
  if (preview) form.set("validateOnly", "true");
  return context.post({ formData: async () => form });
}

const ready = await upload(matrix(), { preview: true });
assert.equal(ready.status, 200);
assert.equal(ready.body.preview.laneCount, 81);
assert.equal(ready.body.preview.rows.find(r => r.origin_zone === "N1" && r.destination_zone === "N1").rate_per_kg, 20);
assert.equal(ready.body.preview.rows.find(r => r.origin_zone === "N1" && r.destination_zone === "N2").rate_per_kg, 21);
const standard = ["N1","N2","N3","N4","C1","C2","W1","W2","S1","S2","S3","S4","E1","E2","NE1","NE2"];
const reversed = [...standard].reverse();
const reorderedMatrix = ["From," + reversed.join(","), ...standard.map(from => [from, ...reversed.map(to => standard.indexOf(to) + 10)].join(","))].join("\n");
const labeled = await upload(reorderedMatrix, { preview: true, account: "other" });
assert.equal(labeled.status, 200);
assert.equal(labeled.body.preview.laneCount, 256);
assert.equal(labeled.body.preview.rows.find(r => r.origin_zone === "N1" && r.destination_zone === "N2").rate_per_kg, 11, "align to the explicit column label, not its position");
const duplicateHeader = reorderedMatrix.replace("From,NE2,NE1", "From,NE2,NE2");
assert.equal((await upload(duplicateHeader, { preview: true, account: "other" })).status, 400);
assert.equal(writes.length, 0, "preview never writes");
for (const invalid of ["", "not-a-number", "-4"]) {
  assert.equal((await upload(matrix(invalid))).status, 400);
}
assert.equal((await upload("not supported", { mime: "application/pdf" })).status, 400);
const zero = await upload(matrix("0"), { preview: true });
assert.equal(zero.status, 200);
assert.equal(zero.body.preview.zeroLanes[0], "N1 → N2");
assert.equal((await upload(matrix("0"))).status, 400);
assert.equal(writes.length, 0, "blank, malformed, PDF and zero-rate uploads never write");
assert.equal((await upload(matrix())).status, 200);
assert.deepEqual(writes, [["upload"], ["save", "rate_cards", 81], ["audit", "admin_audit_events"]]);
console.log("Actual rate-card upload route passed: 81 lanes, multiple destinations, preview without writes, invalid/PDF/zero rejection and safe valid save.");