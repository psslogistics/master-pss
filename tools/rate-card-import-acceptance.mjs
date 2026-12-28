import assert from "node:assert/strict";
import fs from "node:fs/promises";
import vm from "node:vm";
import ts from "typescript";
import { randomUUID, webcrypto } from "node:crypto";
import { deflateRawSync } from "node:zlib";

const source = await fs.readFile(new URL("../app/api/admin/rate-cards/route.ts", import.meta.url), "utf8");
const helpers = source.slice(source.indexOf("const allowed"), source.indexOf("export async function GET"));
const post = source.slice(source.indexOf("export async function POST"), source.indexOf("export async function PATCH"));
assert(helpers && post, "find the real parser and upload entry point");
const transpiled = ts.transpileModule(helpers + "\n" + post.replace("export async function POST", "async function POST") + "\nglobalThis.post = POST; globalThis.reviewTerms = reviewTerms;", {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.Script },
}).outputText;

const writes = [];
let previous={id:"fixture",object_path:"previous-active-object",updated_at:"2026-12-24T01:00:00Z"}, mutateOnUpload=false, metaUncertain=false;
const admin = {
  from(table) {
    let mutation=null, payload=null; const filters={};
    const q={
      select() { return this; },
      eq(key,value) { filters[key]=value; return this; },
      async maybeSingle() {
        if(table==="client_accounts")return {data:{id:"fixture"}};
        if(!mutation)return {data:previous};
        assert.equal(mutation,"update");
        if(!previous || filters.id!==previous.id || filters.object_path!==previous.object_path || filters.updated_at!==previous.updated_at)return {data:null,error:null};
        if(metaUncertain){previous={...payload,id:previous.id};return {data:null,error:{code:"NETWORK_ERROR"}};}
        writes.push(["save",table,payload.normalized_matrix_json.length]);previous={...payload,id:previous.id};return {data:previous};
      },
      update(next) { mutation="update";payload=next;return this; },
      async single() {
        if(previous)return {data:null,error:{code:"23505"}};
        if(metaUncertain)return {data:null,error:{code:"NETWORK_ERROR"}};
        writes.push(["save",table,payload.normalized_matrix_json.length]);previous={...payload,id:"new-source"};return {data:previous};
      },
      insert(next) { if(table==="admin_audit_events"){writes.push(["audit",table]);return Promise.resolve({});}mutation="insert";payload=next;return this; },
    }; return q;
  },
  storage: { from() {
    return { upload: async (path) => { writes.push(["upload"]); if(mutateOnUpload)previous={id:"racing-source",object_path:"other-new-object",updated_at:"2026-12-24T02:00:00Z"}; return {}; }, remove: async paths => { assert(!paths.includes("previous-active-object")&&!paths.includes("other-new-object"));writes.push(["remove"]); } };
  } },
};
const context = vm.createContext({
  console, TextDecoder, TextEncoder, Uint8Array, ArrayBuffer, Blob, Response, DecompressionStream, File,
  crypto: { randomUUID, subtle: webcrypto.subtle },
  NextResponse: { json: (body, init) => ({ body, status: init?.status ?? 200 }) },
  requireSuperAdmin: async () => ({ userId: "test-admin" }),
  createAdminClient: () => admin,
});
vm.runInContext(transpiled, context);

const zones = ["N1", "N2", "E", "NE", "W1", "W2", "S1", "S2", "Central"];
const matrix = (fault) => ["From," + zones.join(","), ...zones.map((from, i) =>
  [from, ...zones.map((_, j) => i === 0 && j === 1 && fault !== undefined ? fault : (i + 2) * 10 + j)].join(",")
)].join("\n");
async function upload(input, { preview = false, mime = "text/csv", account = "04", reviewed, name, client="fixture" } = {}) {
  const form = new FormData();
  form.set("clientId", client);
  if (account !== null) form.set("accountCode", account);
  form.set("file", new File([input], name ?? ("synthetic." + (mime === "text/csv" ? "csv" : mime === "application/pdf" ? "pdf" : "xlsx")), { type: mime }));
  if (preview) form.set("validateOnly", "true");
  if(reviewed){form.set("reviewedFileHash",reviewed.fileHash);form.set("reviewedSourceRevision",reviewed.sourceRevision??"none");form.set("reviewedFingerprint",reviewed.reviewFingerprint);}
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
// A complete known matrix is not authoritative if a workbook also claims
// extra origin or destination rates that this courier schema cannot represent.
const standardRows = reorderedMatrix.split("\n");
const extraOrigin = standardRows.concat(["N5," + standard.map(() => "99").join(",")]).join("\n");
const extraDestination = standardRows.map((row, i) => row + (i === 0 ? ",N5" : ",99")).join("\n");
const expandedBoth = extraDestination + "\nN5," + standard.map(() => "99").join(",") + ",99";
const unknownNamedDestination = standardRows.map((row, i) => row + (i === 0 ? ",Remote North" : ",99")).join("\n");
const legacyExpanded = matrix().split("\n").map((row, i) => row + (i === 0 ? ",N5" : ",99")).join("\n");
const partialExtraDestination = standardRows.map((row, i) => row + (i === 0 ? ",N5" : i === 1 ? ",99" : ",")).join("\n");
for (const [account, invalidCard] of [
  ["SYNTHETIC-NEW-COURIER",extraOrigin],["SYNTHETIC-NEW-COURIER",extraDestination],
  ["SYNTHETIC-NEW-COURIER",expandedBoth],["SYNTHETIC-NEW-COURIER",unknownNamedDestination],
  ["SYNTHETIC-NEW-COURIER",partialExtraDestination],["04",legacyExpanded],
]) {
  for (const preview of [true,false]) {
    const r=await upload(invalidCard,{preview,account});
    assert.equal(r.status,400,"unrepresentable zone must not be dropped");
    assert.match(r.body.error,/conflicting or incomplete rate matrices/i);
  }
}
assert.equal(writes.length,0,"extra-zone cards never create a source object or publish rates");
const blankExtraZone = standardRows.map((row,i)=>row+(i===0?",N5":",")).join("\n");
assert.equal((await upload(blankExtraZone,{preview:true,account:"ARBITRARY"})).status,400);
assert.equal((await upload(reorderedMatrix+"\nN5,99",{preview:true,account:"ARBITRARY"})).status,400);
const duplicateHeader = reorderedMatrix.replace("From,NE2,NE1", "From,NE2,NE2");
assert.equal((await upload(duplicateHeader, { preview: true, account: "other" })).status, 400);

// Compact client templates, regardless of the courier account label.
const compact = reorderedMatrix + '\n\nCharge,Calculation,Unit Charge,minmum\nprocessing,Docket,75\nfuel charges,%age,15\nrov_owner risk,,0.1 as per invoice value or 100,,max. 10000 liability\ncsd_army_and mall delivery,LR,5,700\nto_pay and cod charges,Per LR,100\nmin_chg_wt,Per LR,20\ngreen_tax,base_kg,0.5,50,while delivering shipment in Delhi\nappoinment delivery,3 per kg,500\nmin billing charges,,400\nODA Charges,,Min. Chargeable Amount (Rs.)\nODA,3 per kg,500\ngst,18%';
const compactResult = await upload(compact,{preview:true,account:"SYNTHETIC-NEW-COURIER"});
assert.equal(compactResult.status,200); assert.equal(compactResult.body.preview.laneCount,256);
const compactReview=compactResult.body.preview.sourceReview;
const compactValue=(key)=>compactReview.terms.find(t=>t.key===key && t.extracted)?.extracted;
for(const [key,unit,amount,minimum] of [["docket","per LR",75,undefined],["fuel","percent",15,undefined],["minimum_weight","kg",20,undefined],["green_tax","per kg",0.5,50],["appointment_delivery","per kg",3,500],["shipment_minimum","per LR",400,undefined],["oda","per kg",3,500],["gst","percent",18,undefined],["combined_csd_army_mall","per LR",5,700],["combined_to_pay_cod","per LR",100,undefined]]) {
  assert.equal(compactValue(key)?.unit,unit,key); assert.equal(compactValue(key)?.amount,amount,key); assert.equal(compactValue(key)?.minimum,minimum,key);
}
assert(compactReview.terms.some(t=>t.key==="unconfirmed_risk"&&!t.extracted&&t.cells.some(c=>c.value.includes("10000"))));
assert(compactReview.missing.includes("owner_risk")&&compactReview.missing.includes("carrier_risk"));
const decimalGst = await upload(compact.replace("gst,18%","gst,0.18"),{preview:true,account:"other"});
assert(decimalGst.body.preview.sourceReview.missing.includes("gst"),"a bare decimal is not an explicit percentage");
const unknown = await upload(compact+'\nSpecial Remote Handling,,upon request 200\n\nFuel surcharge @ 10% on freight',{preview:true,account:"other"});
assert(unknown.body.preview.sourceReview.terms.some(t=>t.key==="unclassified_charge"&&t.cells.some(c=>c.value.includes("upon request"))));
assert(unknown.body.preview.sourceReview.terms.some(t=>t.key==="unclassified_charge"&&t.cells.some(c=>c.value.includes("Fuel surcharge @"))));
// Side-by-side charge lists must not be lost because a lane starts the row.
const sidePairs=[["Docket","100"],["Fuel","12%"],["Owner Risk","50"],["ODA","4 per kg and Min. 650"],["FM Charge","1 Per kg"],["Min. Charge","400"],["Min. Weight","15Kg."]];
const sideSource=reorderedMatrix.split("\n").map((r,i)=>i>0&&i<=sidePairs.length?r+",,,"+sidePairs[i-1].join(","):r).join("\n");
const side=await upload(sideSource,{preview:true,account:"any-other-account"}); assert.equal(side.status,200);
for(const [key,amount,minimum] of [["docket",100,undefined],["fuel",12,undefined],["owner_risk",50,undefined],["oda",4,650],["fm",1,undefined],["shipment_minimum",400,undefined],["minimum_weight",15,undefined]]) {
  const term=side.body.preview.sourceReview.terms.find(t=>t.key===key&&t.extracted);
  assert.equal(term?.extracted.amount,amount,key); assert.equal(term?.extracted.minimum,minimum,key); assert.match(term.extracted.amountCell,/^U/);
}
assert(side.body.preview.sourceReview.missing.includes("gst"));
const longRows=standard.flatMap((from,i)=>standard.map((to,j)=>`${to},${10+i*16+j},${from}`));
const longSource=["Destination Zone,Rate per kg,Source Zone",...longRows].join("\n");
const longPreview=await upload(longSource,{preview:true,account:"new-courier"});
assert.equal(longPreview.status,200); assert.equal(longPreview.body.preview.laneCount,256);
assert.equal(longPreview.body.preview.rows.find(r=>r.origin_zone==="N2"&&r.destination_zone==="N1").rate_per_kg,26);
for(const bad of [["Destination Zone,Rate per kg,Source Zone",...longRows.slice(1)].join("\n"),longSource+"\nN1,9999,N1",longSource+"\nUNKNOWN,1,UNKNOWN",longSource.replace("N1,10,N1","N1,,N1")]) assert.equal((await upload(bad,{preview:true,account:"other"})).status,400);
assert.equal((await upload(reorderedMatrix+'\nSource,Destination,Rate per kg\n',{preview:true,account:"other"})).status,200,"blank long-form template is not a second tariff");
assert.equal((await upload(reorderedMatrix+'\n'+longSource,{preview:true,account:"other"})).status,400,"wide and long claims disagree");
// Generate arbitrary courier targets and rotate directional columns and rows.
// Verify every lane, not just summary totals or two named CFT accounts.
for(let n=0;n<32;n++){
  const cols=[...standard.slice(n%16),...standard.slice(0,n%16)];
  const origins=n%2?[...standard].reverse():standard;
  const expected=(o,d)=>Number((1+n/100+standard.indexOf(o)/10+standard.indexOf(d)/1000).toFixed(3));
  const content=n%2 ? ["Destination Zone,Source Zone,Rate per kg",...origins.flatMap(o=>cols.map(d=>`${d},${o},${expected(o,d)}`))].join("\n") : ["From,"+cols.join(","),...origins.map(o=>[o,...cols.map(d=>expected(o,d))].join(","))].join("\n");
  const out=await upload(content+`\n\nCharge,Calculation,Unit Charge,Minimum\nprocessing,Docket,${50+n}\nfuel,%age,${10+n/10}\nmin_chg_wt,kg,${20+n/10}`,{preview:true,account:`COURIER-TEST-${n}`});
  assert.equal(out.status,200);assert.equal(out.body.preview.laneCount,256);
  for(const row of out.body.preview.rows)assert.equal(row.rate_per_kg,expected(row.origin_zone,row.destination_zone));
  assert.equal(out.body.preview.sourceReview.terms.find(t=>t.key==="docket").extracted.amount,50+n);
}
assert.equal(writes.length,0,"compact/long/unknown preview tests must not persist anything");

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
assert(slab.body.preview.sourceReview.missing.includes("oda"),"overlapping bands cannot be reported as resolved");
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

const incompleteAlt = await upload(matrix() + '\n\nFrom,N1,N2\nN1,999,999', { preview: true });
assert.equal(incompleteAlt.status, 400, "a separately labelled partial directional matrix must not be hidden behind a complete matrix");
const badWeight = await upload(matrix() + '\n\nCharge,Rate,Unit\nMinimum Chargeable Weight,20,%', { preview: true });
assert(badWeight.body.preview.sourceReview.missing.includes("minimum_weight"), "percent is not a weight unit");
const fixedOdaConflict = await upload(matrix() + '\n\nCharge,Rate,Unit,Minimum\nODA Charge,3,per kg,750\nODA Charge,4,per kg,900', { preview: true });
assert(fixedOdaConflict.body.preview.sourceReview.missing.includes("oda"), "conflicting fixed ODA rows cannot be called resolved");
// Synthetic OOXML archive fixtures exercise the exact XLSX entrypoint without real files.
const xlsxMime="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
function zipEntryFile(entries){
  const local=[],central=[]; let offset=0;
  for(const [name,content,declared] of entries){
    const filename=Buffer.from(name), all=Buffer.from(content), body=deflateRawSync(all);
    const l=Buffer.alloc(30), c=Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(20,4);l.writeUInt16LE(8,8);l.writeUInt32LE(body.length,18);l.writeUInt32LE(declared??all.length,22);l.writeUInt16LE(filename.length,26);
    c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(8,10);c.writeUInt32LE(body.length,20);c.writeUInt32LE(declared??all.length,24);c.writeUInt16LE(filename.length,28);c.writeUInt32LE(offset,42);
    local.push(l,filename,body);central.push(c,filename);offset+=l.length+filename.length+body.length;
  }
  const dir=Buffer.concat(central), e=Buffer.alloc(22); e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(entries.length,8);e.writeUInt16LE(entries.length,10);e.writeUInt32LE(dir.length,12);e.writeUInt32LE(offset,16);
  return Buffer.concat([...local,dir,e]);
}
const sheetXml=(csv)=>'<worksheet><sheetData>'+csv.split('\n').map((line,i)=>'<row r="'+(i+1)+'">'+line.split(',').map((value,j)=>'<c r="'+String.fromCharCode(65+j)+(i+1)+'" t="inlineStr"><is><t>'+value+'</t></is></c>').join('')+'</row>').join('')+'</sheetData></worksheet>';
const bookEntries=(sheets)=>[["xl/workbook.xml",'<workbook><sheets>'+sheets.map((_,i)=>'<sheet name="Tariff '+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>'],["xl/_rels/workbook.xml.rels",'<Relationships>'+sheets.map((_,i)=>'<Relationship Id="rId'+(i+1)+'" Target="worksheets/sheet'+(i+1)+'.xml"/>').join('')+'</Relationships>'],...sheets.flatMap((sheet,i)=>sheet===null?[]:[["xl/worksheets/sheet"+(i+1)+".xml",sheet]])];
const xlsxPreview=(entries,account="04")=>upload(zipEntryFile(entries),{preview:true,mime:xlsxMime,account});
const normalSheet=sheetXml(matrix());
assert.equal((await xlsxPreview(bookEntries([normalSheet]))).status,200,"valid deflated directional legacy XLSX works");
const standardXlsx=await xlsxPreview(bookEntries([sheetXml(reorderedMatrix)]),"other");
assert.equal(standardXlsx.status,200);assert.equal(standardXlsx.body.preview.laneCount,256);assert.equal(standardXlsx.body.preview.rows.find(row=>row.origin_zone==="N1"&&row.destination_zone==="N2").rate_per_kg,11);
assert.equal((await xlsxPreview(bookEntries([normalSheet,null]))).status,400,"missing worksheet must not be silently dropped");
assert.equal((await xlsxPreview(bookEntries([normalSheet,sheetXml("From,N1,N2\nN1,99,99")]))).status,400,"partial matrix on a separate sheet fails closed");
for(const invalidCard of [extraOrigin,extraDestination,expandedBoth,unknownNamedDestination,partialExtraDestination,blankExtraZone]){
  assert.equal((await xlsxPreview(bookEntries([sheetXml(invalidCard)]),"other")).status,400,"XLSX extra zone must fail closed");
}
const duplicatedCell=normalSheet.replace('</row>','<c r="B1" t="inlineStr"><is><t>N2</t></is></c></row>');
assert.equal((await xlsxPreview(bookEntries([duplicatedCell]))).status,400,"duplicate cell references are corrupt");
const formula=normalSheet.replace(/<c r="B2"[^>]*>[\s\S]*?<\/c>/,'<c r="B2"><f>10+10</f><v>20</v></c>');
assert.equal((await xlsxPreview(bookEntries([formula]))).status,400,"cached formula rates must be exported as approved values");
assert.equal((await xlsxPreview([...bookEntries([normalSheet]),["xl/worksheets/sheet1.xml",normalSheet]])).status,400,"duplicate ZIP paths are corrupt");
const liar=bookEntries([normalSheet]);liar[2].push(30);assert.equal((await xlsxPreview(liar)).status,400,"streamed expansion cannot exceed declared size");
const oversize=bookEntries([normalSheet]);oversize[2].push(12*1024*1024+1);assert.equal((await xlsxPreview(oversize)).status,400,"oversize expanded worksheet rejected before decompression");
assert.equal(writes.length,0,"malformed and valid XLSX previews never write");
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
for (const preview of [true,false]){
  assert.equal((await numericUpload(numericRows.concat("16,"+standard.map(()=>99).join(",")),preview)).status,400);
  assert.equal((await upload([numericHeader+",16",...numericRows.map(row=>row+",99")].join("\n"),{preview,account:"other"})).status,400);
  assert.equal((await upload([numericHeader+",16",...numericRows].join("\n"),{preview,account:"other"})).status,400);
}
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
assert.equal((await upload(matrix())).status,409,"unreviewed saves are denied before object creation");
assert.equal((await upload(matrix("200"),{reviewed:ready.body.preview})).status,409,"changed bytes after preview cannot be saved");
assert.equal((await upload(matrix(),{reviewed:ready.body.preview,name:"renamed.csv"})).status,409,"renamed file needs review");
assert.equal((await upload(matrix(),{reviewed:ready.body.preview,account:"08"})).status,409,"review cannot be reused for another courier");
assert.equal((await upload(matrix(),{reviewed:ready.body.preview,client:"other-client"})).status,409,"review cannot be reused for another client");
assert.equal(writes.length,0);
const reviewA=(await upload(matrix(),{preview:true})).body.preview;
const reviewB=(await upload(matrix("55"),{preview:true})).body.preview;
assert.equal((await upload(matrix(),{reviewed:reviewA})).status,200);
assert.deepEqual(writes, [["upload"], ["save", "rate_cards", 81], ["audit", "admin_audit_events"]]);
const savedPath=previous.object_path;
assert.equal((await upload(matrix("55"),{reviewed:reviewB})).status,409,"second review cannot overwrite a newer source");assert.equal(previous.object_path,savedPath);assert.equal(writes.length,3);
const reviewedAgain=(await upload(matrix("55"),{preview:true})).body.preview;
mutateOnUpload=true;assert.equal((await upload(matrix("55"),{reviewed:reviewedAgain})).status,409,"compare-and-swap catches a source change inside upload");mutateOnUpload=false;
assert.equal(previous.object_path,"other-new-object");assert.deepEqual(writes.slice(3),[["upload"],["remove"]]);
const uncertain=(await upload(matrix(),{preview:true})).body.preview;const oldObject=previous.object_path;metaUncertain=true;
assert.equal((await upload(matrix(),{reviewed:uncertain})).status,503);metaUncertain=false;
assert.deepEqual(writes.slice(5),[["upload"]],"an ambiguous commit preserves its uploaded object");assert.notEqual(previous.object_path,oldObject,"mocked metadata commit actually happened before transport failed");
assert.equal((await upload(matrix(),{reviewed:uncertain})).status,409,"no blind retry against newly committed metadata");
const deliberate=(await upload(matrix(),{preview:true})).body.preview;assert.equal(deliberate.fileHash,uncertain.fileHash);assert.notEqual(deliberate.sourceRevision,uncertain.sourceRevision);assert.equal((await upload(matrix(),{reviewed:deliberate})).status,200,"fresh deliberate same-byte replacement remains available");
previous=null;const first=(await upload(matrix(),{preview:true})).body.preview;assert.equal(first.sourceRevision,null);
mutateOnUpload=true;assert.equal((await upload(matrix(),{reviewed:first})).status,409,"first upload collision cannot replace an existing card");mutateOnUpload=false;
assert.equal(previous.object_path,"other-new-object");
previous=null;const newPreview=(await upload(matrix(),{preview:true})).body.preview;assert.equal((await upload(matrix(),{reviewed:newPreview})).status,201);
console.log("Actual rate-card upload route passed: 81 lanes, multiple destinations, preview without writes, invalid/PDF/zero rejection, bounded XLSX, ambiguous charges and concurrent source compare-and-swap.");