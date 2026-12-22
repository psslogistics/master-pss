import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import { randomUUID } from "node:crypto";

const source = await fs.readFile(new URL("../app/api/admin/rate-cards/route.ts", import.meta.url), "utf8");
const helpers = source.slice(source.indexOf("const allowed"), source.indexOf("export async function GET"));
const post = source.slice(source.indexOf("export async function POST"), source.indexOf("export async function PATCH"));
assert(helpers && post, "find the real parser and upload entry point");
const transpiled = ts.transpileModule(helpers + "\n" + post.replace("export async function POST", "async function POST") + "\nglobalThis.post = POST; globalThis.reviewTerms = reviewTerms;", {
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
  form.set("clientId", "fixture");
  if (account !== null) form.set("accountCode", account);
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
for (const preview of [true, false]) {
  for (const account of [null, "", "  "]) {
    const noTarget = await upload(reorderedMatrix, { preview, account });
    assert.equal(noTarget.status, 400, "omission must never select fallback");
    assert.match(noTarget.body.error, /explicitly choose/);
  }
}
assert.equal(writes.length, 0, "missing targets do not save files or touch the existing card");
const labeled = await upload(reorderedMatrix, { preview: true, account: "other" });
assert.equal(labeled.status, 200);
assert.equal(labeled.body.preview.laneCount, 256);
assert.equal(labeled.body.preview.rows.find(r => r.origin_zone === "N1" && r.destination_zone === "N2").rate_per_kg, 11, "align to the explicit column label, not its position");
const duplicateHeader = reorderedMatrix.replace("From,NE2,NE1", "From,NE2,NE2");
assert.equal((await upload(duplicateHeader, { preview: true, account: "other" })).status, 400);

const evidence = await upload(matrix() + '\r\nfsc,"Fuel surcharge; amount, but no basis",%age,15\r\nmin_lr_charge,,LR,250\r\nrov_owner,,dcn,0,25\r\ndivisor,,base_mul,4500\r\nmin_chg_wt,,LR,20', { preview: true });
assert.equal(evidence.status, 200);
assert.equal(evidence.body.preview.sourceReview.terms.find(row => row.key === "owner_risk").extracted.amount, 0, "an explicit zero survives");
assert.equal(evidence.body.preview.sourceReview.terms.find(row => row.key === "owner_risk").extracted.minimum, 25);
assert.equal(evidence.body.preview.sourceReview.terms.find(row => row.key === "shipment_minimum").extracted.amount, 250);
assert.equal(evidence.body.preview.sourceReview.terms.find(row => row.key === "fuel").extracted.amountCell, "D11");
assert.match(evidence.body.preview.sourceReview.warnings.join(" "), /fuel calculation basis/);
assert(evidence.body.preview.sourceReview.missing.includes("docket"), "shipment minimum is never a docket");
const slab = await upload(matrix() + '\r\nprocessing,Processing charge per LR,LR,50\r\nfm_cost,For Coloaders,per kg,1,50\r\nODA Charges,Lower Limit (kg >=),Upper Limit (<kg),per kg,Min. Chargeable Amount (Rs.)\r\nODA,0,750,3,750\r\nODA,500,999999,3,750', { preview: true });
assert.equal(slab.status, 200);
assert.equal(slab.body.preview.sourceReview.terms.find(row => row.key === "docket").extracted.amount, 50);
assert.equal(slab.body.preview.sourceReview.terms.filter(row => row.key === "oda" && row.extracted?.minimum === 750).length, 2);
assert.match(slab.body.preview.sourceReview.warnings.join(" "), /first-mile terms mention coloaders/i);
assert.match(slab.body.preview.sourceReview.warnings.join(" "), /ODA weight bands overlap/);
const gap = await upload(matrix() + '\r\nfsc,Fuel,%age,,15', { preview: true });
assert(gap.body.preview.sourceReview.missing.includes("fuel"), "a missing amount cannot be filled from the next column");
assert.equal((await upload(matrix() + '\r\n"unfinished', { preview: true })).status, 400);
// Different carrier layouts, shared parser. Neither the client nor the
// account name should be needed to identify a charge table.
const generic = await upload(reorderedMatrix + '\n\n,,Charge Name,Minimum,Rate,Unit\n,,Courier Insurance,100,0.25,%\n,,Owner Risk,,0,Flat\n,,Appointment Delivery Charge,750,3,per kg\n,,Unmapped Fee,,45,INR\n,,Fuel Surcharge,,15%,\n,,Minimum Shipment Charge,invalid,400,INR', { preview: true, account: "unrelated-account" });
assert.equal(generic.status, 200);
const review = generic.body.preview.sourceReview;
const extract = (key) => review.terms.find(term => term.key === key)?.extracted;
assert.equal(extract("carrier_risk").amount, 0.25);
assert.equal(extract("carrier_risk").minimum, 100);
assert.equal(extract("carrier_risk").amountCell, "E20");
assert.equal(extract("carrier_risk").minimumCell, "D20");
assert.equal(extract("owner_risk").amount, 0);
assert.equal(extract("appointment_delivery").unit, "per kg");
assert.equal(extract("fuel").unit, "percent");
assert.equal(extract("shipment_minimum"), undefined, "an invalid minimum must not be discarded");
assert.match(review.warnings.join(" "), /unrecognized charge.*Unmapped Fee/i);
const duplicate = await upload(matrix() + '\n\n,Charge,Rate,Unit\n,Fuel Surcharge,15,%\n,Fuel Surcharge,17,%\n,Docket Fee,"INR 1,250",', { preview: true });
assert.equal(duplicate.status, 200);
assert(duplicate.body.preview.sourceReview.missing.includes("fuel"));
assert.match(duplicate.body.preview.sourceReview.warnings.join(" "), /conflicting source values for fuel/i);
assert.equal(duplicate.body.preview.sourceReview.terms.find(term => term.key === "docket").extracted.amount, 1250);
const shifted = await upload(matrix() + '\n\n,,ODA Charges,Lower Limit (kg >=),Upper Limit (<kg),per kg,Min. Chargeable Amount\n,,ODA,0,750,3,750', { preview: true });
assert.equal(shifted.body.preview.sourceReview.terms.find(term => term.key === "oda" && term.extracted).extracted.amountCell, "F13");
const mixed = context.reviewTerms([
  { name: "B2C_Rates", rows: [["Charge", "Rate", "Unit"], ["Fuel Surcharge", "99", "%"]] },
  { name: "B2BC Terms", rows: [["Particulars", "Charges", "Unit"], ["Docket Fee", "75", "INR"]] },
]);
assert(mixed.missing.includes("fuel"), "consumer rates must not populate missing B2B charges");
assert.equal(mixed.terms.find(term => term.key === "docket").extracted.amount, 75);
assert.match(mixed.warnings.join(" "), /excluded from B2B charge review/);

const sameSheet = await upload(matrix() + '\n\n' + matrix("999"), { preview: true });
assert.equal(sameSheet.status, 400, "conflicting matrices on a single sheet must not select the first");
assert.match(sameSheet.body.error, /conflicting or incomplete rate matrices/i);
const sameRepeated = await upload(matrix() + '\n\n' + matrix(), { preview: true });
assert.equal(sameRepeated.status, 200, "an identical repeated matrix is safe to preview");
const partialSecondMatrix = await upload(matrix() + '\n\n' + matrix().split('\n').slice(0, 5).join('\n'), { preview: true });
assert.equal(partialSecondMatrix.status, 400, "an incomplete second tariff must be flagged for review");
// A repeated origin inside one directional table must not silently select a rate.
const conflictingOrigin = matrix().split('\n');
const secondOrigin = conflictingOrigin[1].split(',');
secondOrigin[2] = "99";
conflictingOrigin.splice(2, 0, secondOrigin.join(','));
assert.equal((await upload(conflictingOrigin.join('\n'), { preview: true })).status, 400);
const repeatedOrigin = matrix().split('\n');
repeatedOrigin.splice(2, 0, repeatedOrigin[1]);
assert.equal((await upload(repeatedOrigin.join('\n'), { preview: true })).status, 200);
const standardWithoutHeader = reorderedMatrix.split('\n').slice(1);
const alternateOrigin = standardWithoutHeader[0].split(',');
alternateOrigin[3] = "98";
standardWithoutHeader.push(alternateOrigin.join(','));
assert.equal((await upload(standardWithoutHeader.join('\n'), { preview: true, account: "other" })).status, 400);
assert.equal((await upload(matrix("0x15"), { preview: true })).status, 400, "a hex literal is not a decimal tariff");
assert.equal((await upload(matrix("2.1e1"), { preview: true })).status, 200, "decimal exponent formats remain supported");
const numericHeader = ["", ...standard.map((_, i) => i)].join(",");
const numericRows = standard.map((_, i) => [i, ...standard.map((_, j) => 100 + i * 16 + j)].join(","));
const numericUpload = (rows, preview = true) => upload([numericHeader, ...rows].join("\n"), { preview, account: "other" });
const indexed = await numericUpload([...numericRows].reverse().concat(numericRows[4], "4,999", "fsc,Fuel,%age,15"));
assert.equal(indexed.status, 200);
assert.equal(indexed.body.preview.laneCount, 256);
assert.equal(indexed.body.preview.rows.find(r => r.origin_zone === "N1" && r.destination_zone === "N2").rate_per_kg, 101);
assert.equal(indexed.body.preview.sourceReview.terms.find(row => row.key === "fuel").extracted.amount, 15);
const alteredIndex = numericRows[4].split(",");
alteredIndex[2] = "999";
for (const preview of [true, false]) {
  const conflict = await numericUpload(numericRows.concat(alteredIndex.join(",")), preview);
  assert.equal(conflict.status, 400);
  assert.match(conflict.body.error, /conflicting or incomplete rate matrices/i);
}
for (const origin of ["", "0x0", "0e0", "0.0"]) {
  assert.equal((await numericUpload([numericRows[0].replace(/^0,/, origin + ","), ...numericRows.slice(1)])).status, 400);
}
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