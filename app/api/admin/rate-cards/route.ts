import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/server";
import { createAdminClient } from "@/lib/supabase/admin";

const allowed = new Set(["application/pdf", "text/csv", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]);
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_EXPANDED_ENTRY = 12 * 1024 * 1024;
const MAX_EXPANDED_WORKBOOK = 40 * 1024 * 1024;
const MAX_WORKBOOK_CELLS = 250_000;
const XLSX_LIMIT = "The workbook is damaged or exceeds the supported review limits. Export one complete CSV/XLSX matrix and try again. No rates were changed.";
type AccountCode = string;
type MatrixRow = { origin_zone: string; destination_zone: string; rate_per_kg: number };
const LEGACY_ZONES = ["N1", "N2", "E", "NE", "W1", "W2", "S1", "S2", "Central"];
const STANDARD_ZONES = ["N1", "N2", "N3", "N4", "C1", "C2", "W1", "W2", "S1", "S2", "S3", "S4", "E1", "E2", "NE1", "NE2"];
function zonesFor(accountCode: AccountCode) { return accountCode === "04" || accountCode === "08" ? LEGACY_ZONES : STANDARD_ZONES; }

// Empty spreadsheet cells are missing data, not a zero rate. Treating them as
// Number("") silently produced sparse cards (for example, 9 populated lanes
// and 72 false zeroes). Explicit numeric zero remains valid.
function requiredRate(value: unknown): number | null {
  const text = String(value ?? "").trim();
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return null;
  const number = Number(text);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function csvRows(text: string): string[][] {
  text = text.replace(/^\uFEFF/, "");
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let quoted = false; let closed = false; let totalCells=0;
  const finishCell = () => { if(++totalCells>MAX_WORKBOOK_CELLS || row.length>=256) throw new Error(XLSX_LIMIT); row.push(cell.trim()); cell = ""; closed = false; };
  const finishRow = () => { if(rows.length>=20000) throw new Error(XLSX_LIMIT); rows.push(row); row=[]; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else cell += c;
    } else if (c === ',') finishCell();
    else if (c === '\r' || c === '\n') {
      finishCell(); finishRow();
      if (c === '\r' && text[i + 1] === '\n') i++;
    } else if (c === '"' && !closed && !cell.trim()) { cell = ""; quoted = true; }
    else if (closed ? /\s/.test(c) : c !== '"') cell += c;
    else throw new Error("Malformed quoted CSV cell");
  }
  if (quoted) throw new Error("Unclosed CSV quote");
  finishCell(); finishRow();
  return rows;
}

const MATRIX_CONFLICT = "This file contains conflicting or incomplete rate matrices. Keep one complete directional lane matrix and preview again. No rates were changed.";

function matrixFromRows(rows: string[][], accountCode: AccountCode): MatrixRow[] | null {
  const zones = zonesFor(accountCode);
  const fullRateRow = (row: string[], indexes: number[]) =>
    indexes.every(index => requiredRate(row[index]) !== null);
  const looksLikeZone = (value: string) => /^(?:[a-z]{1,5}\d+|[newsc]{1,2}|central|zone\s*[a-z0-9]+)$/i.test(value);
  // Additional ambiguous numeric columns cannot be discarded simply because
  // the required zones are all present. A charge table beside the matrix is
  // still supported if it is not a full extra lane column.
  const assertNoExtraColumns = (data: string[][], header: string[] | undefined, indexes: number[]) => {
    const width = Math.max(header?.length ?? 0, ...data.map(row => row.length));
    const known = new Set([0, ...indexes]);
    for (let i = 1; i < width; i++) {
      if (known.has(i)) continue;
      const populated = data.filter(row => requiredRate(row[i]) !== null).length;
      const label = (header?.[i] ?? "").trim();
      const explicitZone = looksLikeZone(label) || (header && !header[0]?.trim() && /^\d+$/.test(label));
      if (explicitZone || (data.length === zones.length && populated === data.length)) {
        throw new Error(MATRIX_CONFLICT);
      }
    }
  };
  // Explicit destination labels take precedence over positional formats.
  const headerIndex = rows.findIndex((row) => zones.filter((zone) => row.some((cell) => cell.trim() === zone)).length >= Math.min(3, zones.length));
  // Positional B2B matrices use decimal origin indexes in the standard
  // zone order. Scan all complete rows so a later conflicting repeat cannot
  // be hidden by the optional numeric column header.
  if (headerIndex < 0 && zones.length === STANDARD_ZONES.length) {
    const indexedRows = new Map<number, number[]>();
    for (const row of rows) {
      const index = row[0]?.trim() ?? "";
      if (!/^\d+$/.test(index) || row.length < zones.length + 1) continue;
      const origin = Number(index);
      if (!Number.isSafeInteger(origin) || origin >= zones.length) continue;
      const rates = row.slice(1, zones.length + 1).map(requiredRate);
      if (rates.some(rate => rate === null)) continue;
      const prior = indexedRows.get(origin);
      if (prior && rates.some((rate, i) => rate !== prior[i])) throw new Error(MATRIX_CONFLICT);
      indexedRows.set(origin, rates as number[]);
    }
    if (indexedRows.size === zones.length) {
      const indexes = zones.map((_, i) => i + 1);
      const data = rows.filter(row => /^\d+$/.test(row[0]?.trim() ?? "") && fullRateRow(row, indexes));
      if (data.some(row => Number(row[0]) >= zones.length)) throw new Error(MATRIX_CONFLICT);
      const byIndex = new Map(data.map(row => [Number(row[0]), row]));
      const numericHeader = rows.find(row => !row[0]?.trim() && indexes.every((i, j) => row[i]?.trim() === String(j)));
      assertNoExtraColumns([...byIndex.values()], numericHeader, indexes);
      return zones.flatMap((origin, rowIndex) => zones.map((destination, columnIndex) => ({
        origin_zone: origin,
        destination_zone: destination,
        rate_per_kg: indexedRows.get(rowIndex)![columnIndex],
      })));
    }
  }
  if (headerIndex < 0 && zones.length === STANDARD_ZONES.length) {
    const unlabelledDestinationRows = new Map<string, number[]>();
    for (const row of rows) {
      const origin = row[0]?.trim();
      if (!origin || !zones.includes(origin) || row.length < zones.length + 1) continue;
      const rates = row.slice(1, zones.length + 1).map(requiredRate);
      if (rates.some(rate => rate === null)) continue;
      const prior = unlabelledDestinationRows.get(origin);
      if (prior && rates.some((rate, i) => rate !== prior[i])) throw new Error(MATRIX_CONFLICT);
      unlabelledDestinationRows.set(origin, rates as number[]);
    }
    if (unlabelledDestinationRows.size === zones.length) {
      const indexes = zones.map((_, i) => i + 1);
      const numericClaims = rows.filter(row => row[0]?.trim() && fullRateRow(row, indexes));
      if (numericClaims.some(row => !zones.includes(row[0].trim()))) throw new Error(MATRIX_CONFLICT);
      const byOrigin = new Map(numericClaims.map(row => [row[0].trim(), row]));
      assertNoExtraColumns([...byOrigin.values()], undefined, indexes);
      return zones.flatMap(origin => zones.map((destination, columnIndex) => ({
        origin_zone: origin,
        destination_zone: destination,
        rate_per_kg: unlabelledDestinationRows.get(origin)![columnIndex],
      })));
    }
  }
  if (headerIndex < 0) return null;
  const header = rows[headerIndex];
  const columns = new Map<string, number>();
  for (const [index, cell] of header.entries()) {
    const zone = (cell ?? "").trim();
    if (!zones.includes(zone)) continue;
    if (columns.has(zone)) return null;
    columns.set(zone, index);
  }
  if (columns.size !== zones.length) return null;
  const result: MatrixRow[] = [];
  const matrixRows = new Map<string, string[]>();
  for (const row of rows.slice(headerIndex + 1)) {
    const origin = row[0]?.trim();
    if (!origin || !zones.includes(origin)) {
      // A complete numeric row attributed to an unrecognized origin is
      // evidence of an unsupported or ambiguous zone schema, not a note.
      if (origin && (fullRateRow(row, [...columns.values()]) || (looksLikeZone(origin) && [...columns.values()].some(index => requiredRate(row[index]) !== null)))) throw new Error(MATRIX_CONFLICT);
      continue;
    }
    const prior = matrixRows.get(origin);
    if (prior) {
      const repeatedRates = zones.map(zone => requiredRate(row[columns.get(zone)!]));
      // A later sparse zone row may be city/charge metadata. A complete
      // numerical repeat is another claim about the same lane rates.
      if (repeatedRates.every(rate => rate !== null)
        && repeatedRates.some((rate, i) => rate !== requiredRate(prior[columns.get(zones[i])!]))) throw new Error(MATRIX_CONFLICT);
    } else {
      matrixRows.set(origin, row);
    }
  }
  if (matrixRows.size !== zones.length) return null;
  assertNoExtraColumns([...matrixRows.values()], header, [...columns.values()]);
  for (const origin of zones) {
    const row = matrixRows.get(origin);
    if (!row) return null;
    for (const destination of zones) {
      const value = requiredRate(row[columns.get(destination) ?? -1]);
      if (value === null) return null;
      result.push({ origin_zone: origin, destination_zone: destination, rate_per_kg: value });
    }
  }
  return result.length === zones.length * zones.length && new Set(result.map((row) => `${row.origin_zone}->${row.destination_zone}`)).size === result.length ? result : null;
}

function xmlText(value: string) { return value.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").trim(); }

function cellColumn(reference: string) { const letters = reference.replace(/\d/g, ""); return letters.split("").reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1; }

async function inflateRaw(bytes: Uint8Array, expectedSize: number, maxBytes: number) {
  const stream = new DecompressionStream("deflate-raw" as CompressionFormat);
  const reader = new Blob([bytes.slice().buffer as ArrayBuffer]).stream().pipeThrough(stream).getReader();
  const chunks: Uint8Array[] = []; let total = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > expectedSize || total > maxBytes) throw new Error(XLSX_LIMIT);
      chunks.push(value);
    }
  } catch(error) { await reader.cancel().catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
  if (total !== expectedSize) throw new Error(XLSX_LIMIT);
  const output = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
  return output;
}

async function zipEntries(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let index = bytes.length - 22; index >= Math.max(0, bytes.length - 65557); index -= 1) if (view.getUint32(index, true) === 0x06054b50 && index + 22 + view.getUint16(index + 20, true) === bytes.length) { eocd = index; break; }
  if (eocd < 0) throw new Error(XLSX_LIMIT);
  const count = view.getUint16(eocd + 10, true), directorySize = view.getUint32(eocd + 12, true), directoryOffset = view.getUint32(eocd + 16, true);
  if (view.getUint16(eocd + 4, true) || view.getUint16(eocd + 6, true) || view.getUint16(eocd + 8, true) !== count || count < 1 || count > 1024 || directoryOffset + directorySize !== eocd) throw new Error(XLSX_LIMIT);
  const entries = new Map<string, Uint8Array>(); const seen = new Set<string>(); let cursor = directoryOffset, expanded = 0;
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > eocd || view.getUint32(cursor, true) !== 0x02014b50) throw new Error(XLSX_LIMIT);
    const flags=view.getUint16(cursor + 8, true), method = view.getUint16(cursor + 10, true), compressedSize = view.getUint32(cursor + 20, true), uncompressedSize=view.getUint32(cursor + 24, true), nameLength = view.getUint16(cursor + 28, true), extraLength = view.getUint16(cursor + 30, true), commentLength = view.getUint16(cursor + 32, true), localOffset = view.getUint32(cursor + 42, true);
    const next=cursor+46+nameLength+extraLength+commentLength;
    if (!nameLength || next>eocd || localOffset+30>directoryOffset || (flags&1) || view.getUint16(cursor+34,true)!==0) throw new Error(XLSX_LIMIT);
    const name = new TextDecoder("utf-8", {fatal:true}).decode(bytes.slice(cursor + 46, cursor + 46 + nameLength));
    if (seen.has(name)) throw new Error(XLSX_LIMIT); seen.add(name);
    if (view.getUint32(localOffset,true)!==0x04034b50 || view.getUint16(localOffset+6,true)!==flags || view.getUint16(localOffset+8,true)!==method) throw new Error(XLSX_LIMIT);
    const localNameLength=view.getUint16(localOffset+26,true), localExtraLength=view.getUint16(localOffset+28,true), dataOffset=localOffset+30+localNameLength+localExtraLength;
    if(dataOffset+compressedSize>directoryOffset || new TextDecoder("utf-8",{fatal:true}).decode(bytes.slice(localOffset+30,localOffset+30+localNameLength))!==name) throw new Error(XLSX_LIMIT);
    cursor=next;
    // Embedded images and unrelated XML cannot consume the parser's expansion budget.
    if(!/^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(name)) continue;
    if(uncompressedSize>MAX_EXPANDED_ENTRY || expanded+uncompressedSize>MAX_EXPANDED_WORKBOOK || (method!==0 && method!==8)) throw new Error(XLSX_LIMIT);
    const compressed=bytes.slice(dataOffset,dataOffset+compressedSize);
    const entry=method===0?compressed:await inflateRaw(compressed,uncompressedSize,MAX_EXPANDED_WORKBOOK-expanded);
    if(entry.byteLength!==uncompressedSize) throw new Error(XLSX_LIMIT);
    expanded+=entry.byteLength; entries.set(name,entry);
  }
  if(cursor!==eocd) throw new Error(XLSX_LIMIT);
  return entries;
}

type SourceTerm = { key: string; sheet: string; cells: Array<{ cell: string; value: string }>; extracted?: { unit: string; amount: number; minimum?: number; amountCell: string; minimumCell?: string } };
type SourceReview = { terms: SourceTerm[]; missing: string[]; warnings: string[] };
const TERM_KEYS: Record<string, string> = {
  fsc: "fuel", fuel: "fuel", fuel_surcharge: "fuel", fuel_charges: "fuel", fuel_charge: "fuel", docket: "docket", docket_charge: "docket",
  lr_charge: "docket", docket_charges: "docket", processing: "docket", min_lr_charge: "shipment_minimum",
  minimum_freight: "shipment_minimum", minimum_billing_charge: "shipment_minimum",
  min_chg_wt: "minimum_weight", minimum_weight: "minimum_weight", minimum_chargeable_weight: "minimum_weight",
  divisor: "divisor", volumetric_divisor: "divisor", gst: "gst", gst_percent: "gst",
  rov_owner: "owner_risk", owner_risk: "owner_risk", rov_carrier: "carrier_risk", carrier_risk: "carrier_risk",
  fov: "fov", rov: "rov", fm_cost: "fm", fm: "fm", lm_cost: "lm", oda: "oda",
  oda_charges: "oda", oda_pincode: "oda_eligibility", pickup_oda_list: "oda_exemptions",
  dlv_oda_list: "oda_exemptions", green_tax: "green_tax", apt_handling: "appointment_delivery",
  appointment_delivery: "appointment_delivery", csd_army_delivery: "csd_army_delivery", mall_delivery: "mall_delivery",
  cash_handling: "cod", cod: "cod", to_pay: "to_pay", cheque_handling: "cheque_handling",
  handling: "handling", demurrage_charge: "demurrage", floor_delivery: "floor_delivery",
  re_attempt_charge: "reattempt", re_attempt_free_attempts: "reattempt_free", rto: "rto", weight_rule: "weight_rule", round_off: "rounding",
  demurrage_free_store_period: "demurrage_free_days", sun_hol_delivery: "holiday_delivery", pod_charges: "proof_of_delivery",
  pod_charges_options: "proof_of_delivery_method", billing_cycle: "billing_cycle", invoice_type: "invoice_timing",
  billing_start_date: "billing_start_date", weight_slab_based_billing: "weight_slab_billing",
  max_dead_wt: "maximum_dead_weight", liability_limit: "liability_limit", intra_city_rate: "intracity",
  fuel_base_rate: "dynamic_fuel", change_in_fuel_rate: "dynamic_fuel", change_in_freight: "dynamic_fuel",
  fuel_hike_threshold: "dynamic_fuel", fuel_hike_duration: "dynamic_fuel",
  first_mile: "fm", first_mile_charge: "fm", fm_charge: "fm", final_mile_charge: "lm", lm_charge: "lm", docket_fee: "docket", min_charge: "shipment_minimum",
  minimum_shipment_charge: "shipment_minimum", minimum_billable_weight: "minimum_weight", min_billing_charges: "shipment_minimum", min_billing_charge: "shipment_minimum", minimum_billing_charges: "shipment_minimum", min_weight: "minimum_weight",
  courier_risk: "carrier_risk", courier_insurance: "carrier_risk", owner_risk_charge: "owner_risk", insurance: "carrier_risk", insaurance: "carrier_risk", rov_owner_risk: "unconfirmed_risk",
  appointment_delivery_charge: "appointment_delivery", appoinment_delivery: "appointment_delivery", mall_delivery_charge: "mall_delivery", csd_army_and_mall_delivery: "combined_csd_army_mall", to_pay_and_cod_charges: "combined_to_pay_cod",
  cash_on_delivery: "cod", cod_charge: "cod", to_pay_charge: "to_pay", oda_charge: "oda",
  fuel_hike_application: "dynamic_fuel", fuel_hike_logic: "dynamic_fuel", fuel_hike_location: "dynamic_fuel",
};
type TermTable = { label: number; unit: number; amount: number; minimum: number };
const termLabel = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const termKey = (label: string) => Object.hasOwn(TERM_KEYS, label) ? TERM_KEYS[label] : undefined;
const chargeUnits = new Map([
  ["%age", "percent"], ["%", "percent"], ["percent", "percent"], ["percentage", "percent"],
  ["per kg", "per kg"], ["inr/kg", "per kg"], ["₹/kg", "per kg"], ["base_kg", "per kg"], ["kg", "kg"],
  ["dcn", "percent of declared value"], ["base_mul", "divisor"], ["lr", "per LR"], ["per lr", "per LR"],
  ["flat", "flat"], ["inr", "flat"], ["₹", "flat"], ["rs.", "flat"],
]);
function tableColumns(row: string[]): TermTable | undefined {
  const heads = row.map(termLabel);
  const col = (options: string[]) => {
    const matches = heads.flatMap((head, i) => options.includes(head) ? [i] : []);
    return matches.length === 1 ? matches[0] : -1;
  };
  const label = col(["charge", "charge_name", "charge_type", "fee", "fee_name", "surcharge", "surcharge_name", "billing_term", "particulars"]);
  const amount = col(["amount", "rate", "value", "charges", "charge_amount", "charge_rate", "rate_value", "unit_charge"]);
  if (label < 0 || amount < 0) return undefined;
  return { label, amount, unit: col(["unit", "uom", "charge_unit", "rate_unit", "billing_unit", "calculation_type", "calculation"]),
    minimum: col(["minimum", "min", "minimum_charge", "min_charge", "min_amount", "minimum_amount", "floor", "minmum", "minimum_chargeable_amount_rs"]) };
}
function termAmount(value: string | undefined): number | null {
  if ((value?.length ?? 0)>128) return null;
  const cleaned = (value ?? "").trim().replace(/^(?:₹|INR\s+|Rs\.?\s+)/i, "").replace(/\s*%$/, "");
  // Strip grouping only when it is valid Western or Indian currency grouping.
  const numeric = /^(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})+,\d{3})(?:\.\d+)?$/.test(cleaned)
    ? cleaned.replace(/,/g, "") : cleaned;
  return /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(numeric) ? requiredRate(numeric) : null;
}
function sourceCell(column: number, row: number) {
  let letters = "";
  for (let n = column + 1; n > 0; n = Math.floor((n - 1) / 26)) letters = String.fromCharCode(65 + (n - 1) % 26) + letters;
  return letters + (row + 1);
}
// Headerless pairs (including a charge list next to a matrix) carry their
// own evidence. Never infer a percentage from an unformatted decimal, or
// split a combined service into two billable fees.
function compactPair(key: string, value: string, column: number, row: number): SourceTerm["extracted"] {
  const numeric = "(\\d+(?:\\.\\d+)?|\\.\\d+)";
  const raw = value.trim();
  if (raw.length>700) return undefined;
  const rate = raw.match(new RegExp("^" + numeric + "\\s*(?:per\\.?\\s*kg\\.?|/\\s*kg\\.?)(?:\\s*(?:and|or|,|;)\\s*min(?:imum)?\\.?\\s*(?:₹|INR\\s*)?" + numeric + ")?$", "i"));
  const percent = raw.match(new RegExp("^" + numeric + "\\s*%(?:\\s*(?:and|or|,|;)\\s*min(?:imum)?\\.?\\s*(?:₹|INR\\s*)?" + numeric + ")?$", "i"));
  const weight = raw.match(new RegExp("^" + numeric + "\\s*kg\\.?$", "i"));
  const cell = sourceCell(column,row);
  if ([rate,percent,weight].some(match=>match && match.slice(1).some(part=>part!==undefined && termAmount(part)===null))) return undefined;
  if (rate && ["oda","fm","lm","appointment_delivery","green_tax","csd_army_delivery","mall_delivery","combined_csd_army_mall"].includes(key)) return {unit:"per kg",amount:Number(rate[1]),amountCell:cell,...(rate[2]!==undefined?{minimum:Number(rate[2]),minimumCell:cell}:{})};
  if (percent && ["fuel","gst","carrier_risk","fov","rov","cod"].includes(key)) return {unit:"percent",amount:Number(percent[1]),amountCell:cell,...(percent[2]!==undefined?{minimum:Number(percent[2]),minimumCell:cell}:{})};
  if (key==="minimum_weight" && weight) return {unit:"kg",amount:Number(weight[1]),amountCell:cell};
  const amount = termAmount(raw);
  if (amount!==null && !/%\s*$/.test(raw) && ["docket","owner_risk","shipment_minimum","to_pay","cod","combined_to_pay_cod"].includes(key)) return {unit:"per LR",amount,amountCell:cell};
  return undefined;
}
const isConsumerSheet = (name: string) => /(?:^|[^a-z0-9])B2C(?:$|[^a-z0-9])/i.test(name);
function reviewTerms(sheets: Array<{ name: string; rows: string[][] }>): SourceReview {
  const terms: SourceTerm[] = [];
  const warnings = new Set<string>();
  const found = new Set<string>();
  let odaAmbiguous=false; const bandClaims=new Set<string>();
  for (const { name, rows } of sheets) {
    // This entry point imports B2B tariffs. A named B2C tab can coexist in the
    // same workbook, but its charges cannot supply missing B2B terms.
    if (isConsumerSheet(name)) {
      warnings.add(name + ": excluded from B2B charge review because the worksheet is labeled B2C.");
      continue;
    }
    let odaSlabTable = false;
    let table: TermTable | undefined;
    const odaBands: Array<{ lower: number; upper: number; perKg: number; floor: number; row: number }> = [];
    for (const [index, row] of rows.entries()) {
      const header = tableColumns(row);
      if (header) { table = header; odaSlabTable = false; continue; }
      if (!row.some(cell => cell.trim())) { table = undefined; odaSlabTable = false; continue; }
      const first = row.findIndex(cell => Boolean(cell.trim()));
      const legacyLabel = termLabel(row[first] ?? "");
      const labelCol = table && !termKey(legacyLabel) ? table.label : table && termKey(termLabel(row[table.label] ?? "")) ? table.label : first;
      const label = termLabel(row[labelCol] ?? "");
      const key = termKey(label);
      const structured = table && labelCol === table.label ? table : undefined;
      if (label === "oda_charges" && /lower\s*limit/i.test(row[labelCol + 1] ?? "") && /upper\s*limit/i.test(row[labelCol + 2] ?? "")) {
        odaSlabTable = true; table = undefined;
      } else if (label !== "oda") odaSlabTable = false;
      if (!key) {
        // A carrier workbook can put its charges alongside the lanes, rather
        // than beneath them. Separate these exact label/value pairs from the
        // numeric matrix, with original column provenance.
        if (!structured) for (let col = first + 1; col + 1 < row.length && terms.length < 150; col++) {
          const sideKey = termKey(termLabel(row[col] ?? ""));
          const value = row[col + 1]?.trim();
          if (!sideKey || !value || !/\d/.test(value)) continue;
          const extracted = compactPair(sideKey,value,col+1,index);
          terms.push({key:sideKey,sheet:name,cells:[{cell:sourceCell(col,index),value:row[col].trim().slice(0,700)},{cell:sourceCell(col+1,index),value:value.slice(0,700)}],extracted});
          if (extracted) found.add(sideKey); else warnings.add(name + " " + sourceCell(col,index) + ": unconfirmed side-table charge. Review the unit and formula.");
          if (sideKey==="fm") warnings.add("Confirm if first-mile charges are restricted to coloader pickups.");
          if (sideKey==="owner_risk" && extracted) warnings.add("Confirm whether the owner-risk amount is flat per shipment.");
          col++;
        }
        if (terms.length>=150) {warnings.add("Terms were capped at 150 rows. Review the full workbook before publishing.");break;}
        const unknownTableTerm = structured && label && (row[structured.amount]?.trim() || row[structured.minimum]?.trim());
        const proseTerm = !structured && /\b(?:surcharge|docket|insurance|freight|fuel|tax|gst|handling|delivery|minimum|charge|charges|oda|cod)\b/i.test(row[first] ?? "") && /\d/.test(row.slice(first, first + 8).join(" "));
        if (unknownTableTerm || proseTerm) {
          const cap = Math.min(row.length, Math.max(labelCol + 9, (structured?.amount ?? -1) + 1, (structured?.minimum ?? -1) + 1, (structured?.unit ?? -1) + 1));
          const start = Math.min(labelCol, ...[structured?.amount, structured?.minimum, structured?.unit].filter((col): col is number => col !== undefined && col >= 0));
          const cells = row.slice(start, cap).flatMap((value, offset) => value?.trim() ? [{ cell: sourceCell(start + offset, index), value: value.trim().slice(0, 700) }] : []);
          terms.push({key: "unclassified_charge", sheet: name, cells});
          warnings.add(name + " " + sourceCell(labelCol, index) + ": unrecognized charge or tariff note “" + (row[labelCol] ?? "").trim().slice(0, 120) + "”. Review the source evidence; no amount inferred.");
          if (terms.length >= 150) { warnings.add("Terms were capped at 150 rows. Review the full workbook before publishing."); break; }
        }
        continue;
      }
      if (key === "unconfirmed_risk") warnings.add(name + " " + sourceCell(labelCol, index) + ": risk label conflicts with the invoice-value terms; confirm owner versus courier risk before mapping it.");
      if (key === "combined_csd_army_mall" || key === "combined_to_pay_cod") warnings.add(name + " " + sourceCell(labelCol, index) + ": combined service charge; confirm applicability before mapping to individual services. Never charge both automatically.");
      if (key === "fm" && row.some(cell => /co[-\s]?loaders?/i.test(cell))) warnings.add("First-mile terms mention coloaders. Confirm and map eligible pickup warehouses; do not apply the fee to all pickups.");
      if (key === "oda_eligibility") warnings.add("Check whether ODA is based on pickup, delivery, or both. The fee and its eligibility are separate terms.");
      // Show coordinates and original values, including explicit zero. These
      // are source evidence only: carrier terms are not client billing rules.
      const evidenceEnd = Math.min(row.length, Math.max(labelCol + 9, (structured?.amount ?? -1) + 1, (structured?.minimum ?? -1) + 1, (structured?.unit ?? -1) + 1));
      const evidenceStart = Math.min(labelCol, ...[structured?.amount, structured?.minimum, structured?.unit].filter((col): col is number => col !== undefined && col >= 0));
      const cells = row.slice(evidenceStart, evidenceEnd).flatMap((value, offset) => value?.trim()
        ? [{ cell: sourceCell(evidenceStart + offset, index), value: value.trim().slice(0, 700) }] : []);
      const unitIndex = structured?.unit ?? row.findIndex((value, col) => col > labelCol && col < labelCol + 8 && chargeUnits.has(value.trim().toLowerCase()));
      let amountIndex = structured?.amount ?? (unitIndex >= 0 ? unitIndex + 1 : -1);
      let minimumIndex = structured?.minimum ?? (amountIndex >= 0 && ["owner_risk","carrier_risk","fm","lm","appointment_delivery","green_tax","csd_army_delivery","mall_delivery","cod","demurrage","reattempt","fov","oda","combined_csd_army_mall","combined_to_pay_cod"].includes(key) ? amountIndex + 1 : -1);
      const calculation = (row[unitIndex] ?? "").trim();
      let sourceAmount = row[amountIndex] ?? "";
      let explicitUnit = chargeUnits.get(calculation.toLowerCase());
      // Compact charge tables may put the per-kg rate in Calculation and
      // the floor in Unit Charge. Recognize only the complete, explicit pattern.
      const inlineRate = calculation.match(/^(\d+(?:\.\d+)?)\s*(?:per\s*kg\.?|\/\s*kg)$/i);
      if (structured && ["appointment_delivery", "oda", "fm", "lm", "green_tax", "combined_csd_army_mall"].includes(key) && inlineRate && termAmount(sourceAmount) !== null && !row[minimumIndex]?.trim()) {
        minimumIndex = amountIndex; amountIndex = unitIndex; sourceAmount = inlineRate[1]; explicitUnit = "per kg";
      }
      // In the compact header the GST value may be in Calculation, not Unit Charge.
      // An explicit percent (including Excel percent formatting) is required.
      if (structured && key === "gst" && !sourceAmount.trim() && /^\d+(?:\.\d+)?%$/.test(calculation)) {
        amountIndex = unitIndex; sourceAmount = calculation; explicitUnit = "percent";
      }
      if (structured && key === "docket" && /^docket$/i.test(calculation)) explicitUnit = "per LR";
      if (structured && key === "shipment_minimum" && !calculation && termAmount(sourceAmount) !== null) explicitUnit = "per LR";
      if (key === "minimum_weight" && explicitUnit === "per LR" && /^(?:min_chg_wt|minimum_weight|minimum_chargeable_weight|minimum_billable_weight|min_weight)$/.test(label)) explicitUnit = "kg";
      const unit = key === "minimum_weight" ? (explicitUnit === "kg" ? "kg" : undefined) : explicitUnit ?? (/%\s*$/.test(sourceAmount) ? "percent" : /^(?:₹|INR\s+|Rs\.?\s+)/i.test(sourceAmount.trim()) ? "flat" : undefined);
      const amount = termAmount(sourceAmount);
      const minimum = termAmount(row[minimumIndex]);
      const validMinimum = minimumIndex < 0 || !row[minimumIndex]?.trim() || minimum !== null;
      const conflictingUnit = /%\s*$/.test(sourceAmount) && explicitUnit !== undefined && !explicitUnit.startsWith("percent");
      let extracted: SourceTerm["extracted"] = unit && amount !== null && validMinimum && !conflictingUnit
        ? { unit, amount, amountCell: sourceCell(amountIndex, index), ...(minimum !== null ? { minimum, minimumCell: sourceCell(minimumIndex, index) } : {}) } : undefined;
      if (!extracted && !structured && row[labelCol+1]?.trim() && !row.slice(labelCol+2,labelCol+8).some(cell=>cell.trim())) extracted=compactPair(key,row[labelCol+1],labelCol+1,index);
      if (odaSlabTable && label === "oda") {
        const [lower, upper, perKg, floor] = Array.from({ length: 4 }, (_, i) => requiredRate(row[labelCol + i + 1]));
        if (lower == null || upper == null || upper <= lower || perKg == null || floor == null) {
          odaAmbiguous=true; warnings.add(name + ": ODA band in row " + (index + 1) + " has invalid or missing bounds, rate or minimum.");
        } else {
          odaBands.push({ lower, upper, perKg, floor, row: index + 1 });
          extracted = { unit: "per kg (ODA band)", amount: perKg, minimum: floor, amountCell: sourceCell(labelCol + 3, index), minimumCell: sourceCell(labelCol + 4, index) };
        }
      }
      if (!extracted && (structured && (sourceAmount.trim() || calculation) || key === "unconfirmed_risk")) warnings.add(name + " " + sourceCell(labelCol, index) + ": charge has an unclear unit, amount or minimum. Review the source.");
      terms.push({ key, sheet: name, cells, extracted });
      if (extracted) found.add(key);
      if (terms.length >= 150) { warnings.add("Terms were capped at 150 rows. Review the full workbook before publishing."); break; }
    }
    odaBands.sort((a, b) => a.lower - b.lower);
    let previous: typeof odaBands[number] | undefined;
    for (const band of odaBands) {
      if (previous && band.lower < previous.upper) { odaAmbiguous=true; warnings.add(name + ": ODA weight bands overlap in rows " + previous.row + " and " + band.row + ". Review before publishing."); }
      if (previous && band.lower > previous.upper) { odaAmbiguous=true; warnings.add(name + ": Gap between ODA weight bands in rows " + previous.row + " and " + band.row + ". Review before publishing."); }
      if (!previous || band.upper > previous.upper) previous = band;
    }
    if(odaBands.length)bandClaims.add(JSON.stringify(odaBands.map(({lower,upper,perKg,floor})=>[lower,upper,perKg,floor])));
    if (terms.length >= 150) break;
  }
  if(bandClaims.size>1){odaAmbiguous=true;warnings.add("Conflicting ODA weight-band definitions across worksheets. Review before publishing.");}
  if(odaAmbiguous)found.delete("oda");
  for (const key of found) {
    if (["dynamic_fuel", "rounding"].includes(key)) continue;
    const candidates = terms.filter(term => term.key === key && term.extracted);
    const fixed = key === "oda" ? candidates.filter(term => term.extracted!.unit !== "per kg (ODA band)") : candidates;
    const values = new Set(fixed.map(({ extracted }) => JSON.stringify([extracted!.unit, extracted!.amount, extracted!.minimum])));
    const unresolvedAmount = terms.some(term => term.key === key && !term.extracted && term.cells.some(({value}) => /\d/.test(value)) && !(key === "oda" && term.cells.some(({value}) => /(?:lower\s*limit|chargeable\s*amount)/i.test(value))));
    if (values.size > 1 || unresolvedAmount || (key === "oda" && fixed.length > 0 && fixed.length < candidates.length)) {
      found.delete(key);
      warnings.add("Conflicting source values for " + key.replace(/_/g, " ") + ". Review all matching rows before publishing.");
    }
  }
  if (found.has("fuel")) warnings.add("Confirm the fuel calculation basis; a percentage alone is not a complete rule.");
  if (found.has("shipment_minimum")) warnings.add("Confirm which components count toward the shipment minimum; min_lr_charge is not a docket fee.");
  if (found.has("dynamic_fuel") || found.has("rounding")) warnings.add("Check workbook-specific fuel escalation and rounding separately. These source rows are not mapped automatically.");
  return { terms, missing: ["docket","fuel","shipment_minimum","minimum_weight","divisor","gst","fm","oda","owner_risk","carrier_risk"].filter(k => !found.has(k)), warnings: [...warnings] };
}

async function xlsxSheets(bytes: Uint8Array): Promise<Array<{ name: string; rows: string[][] }>> {
  const entries = await zipEntries(bytes);
  if (!entries.has("xl/workbook.xml") || !entries.has("xl/_rels/workbook.xml.rels")) throw new Error(XLSX_LIMIT);
  const workbook = new TextDecoder().decode(entries.get("xl/workbook.xml")); const rels = new TextDecoder().decode(entries.get("xl/_rels/workbook.xml.rels"));
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/gi)].map(match => ({ name: xmlText(match[0].match(/\bname="([^"]+)"/i)?.[1] ?? ""), id: match[0].match(/\br:id="([^"]+)"/i)?.[1] ?? "" }));
  if (!sheets.length || sheets.length > 32 || sheets.some(sheet=>!sheet.id || !sheet.name) || new Set(sheets.map(sheet=>sheet.id)).size!==sheets.length) throw new Error(XLSX_LIMIT);
  const shared = entries.get("xl/sharedStrings.xml") ? new TextDecoder().decode(entries.get("xl/sharedStrings.xml")) : "";
  const strings = [...shared.matchAll(/<si[\s\S]*?<\/si>/g)].map(match => xmlText(match[0]));
  const styles = new TextDecoder().decode(entries.get("xl/styles.xml"));
  const xfs = styles.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/i)?.[1] ?? "";
  // Built-in Excel percentage formats 9 and 10 are unambiguous. Never
  // guess a custom format or convert a bare decimal from a CSV into a percent.
  const percentageStyles = [...xfs.matchAll(/<xf\b[^>]*>/gi)].flatMap((match, i) => /\bnumFmtId="(?:9|10)"/i.test(match[0]) ? [i] : []);
  const percentStyleSet = new Set(percentageStyles);
  let cellCount = 0; const paths = new Set<string>(); const decoded = sheets.flatMap(sheet => {
    const relation = [...rels.matchAll(/<Relationship\b[^>]*>/gi)].find(item => item[0].match(/\bId="([^"]+)"/i)?.[1] === sheet.id);
    const target = relation?.[0].match(/\bTarget="([^"]+)"/i)?.[1] ?? "";
    const sheetPath = target.startsWith("/") ? target.slice(1) : target.startsWith("xl/") ? target : "xl/" + target;
    const entry = entries.get(sheetPath);
    if (!entry || paths.has(sheetPath) || !/^xl\/worksheets\/[^/]+\.xml$/.test(sheetPath)) throw new Error(XLSX_LIMIT);
    paths.add(sheetPath);
    const xml = new TextDecoder().decode(entry);
    const rows: string[][] = [];
    for (const rowMatch of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const rowIndex = Number(rowMatch[1].match(/\br="(\d+)"/)?.[1] ?? rows.length + 1) - 1;
      if (!Number.isSafeInteger(rowIndex) || rowIndex < 0 || rowIndex >= 20000 || rows[rowIndex] !== undefined) throw new Error(XLSX_LIMIT);
      const cells: string[] = [];
      for (const cell of rowMatch[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = cell[1]; const content = cell[2] ?? "";
        const reference=attrs.match(/\br="([A-Z]+)(\d+)"/i);
        if (!reference || Number(reference[2])!==rowIndex+1 || ++cellCount>MAX_WORKBOOK_CELLS) throw new Error(XLSX_LIMIT);
        const index=cellColumn(reference[1].toUpperCase()+reference[2]);
        if (!Number.isSafeInteger(index) || index<0 || index>=16384) throw new Error(XLSX_LIMIT);
        if (index>=256) { if (content.trim()) throw new Error(XLSX_LIMIT); continue; }
        if (cells[index]!==undefined) throw new Error(XLSX_LIMIT);
        // Cached formula results are not authoritative; never infer a tariff rate or surcharge from them.
        if (/<f(?:\s|\/?>)/i.test(content)) { cells[index]="Formula cell: export approved values for review"; continue; }
        const type = attrs.match(/\bt="([^"]+)"/)?.[1];
        const raw = type === "inlineStr" ? xmlText(content) : content.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? "";
        if (type === "s" && (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) || Number(raw)>=strings.length)) throw new Error(XLSX_LIMIT);
        const style = Number(attrs.match(/\bs="(\d+)"/)?.[1] ?? -1);
        const asPercent = (type === undefined || type === "n") && percentStyleSet.has(style) && raw.trim() !== "" && Number.isFinite(Number(raw));
        cells[index] = type === "s" ? strings[Number(raw)] : asPercent ? String(Number((Number(raw) * 100).toPrecision(15))) + "%" : raw;
      }
      rows[rowIndex] = Array.from(cells, value => value ?? "");
    }
    return [{ name: sheet.name || "Sheet", rows: Array.from(rows, value => value ?? []) }];
  });
  return decoded.sort((a, b) => Number(/b2b/i.test(b.name)) - Number(/b2b/i.test(a.name)));
}

// Two complete matrices can appear on one worksheet (for example, old and
// new tariffs pasted together). Compare them just like separate tabs.
function matrixCandidates(rows: string[][], accountCode: AccountCode): Array<MatrixRow[] | null> {
  const zones = zonesFor(accountCode);
  const directionalColumns = (row: string[]) => {
    const heads = row.map(termLabel);
    const pick = (aliases: string[]) => { const matches = heads.flatMap((head,i) => aliases.includes(head) ? [i] : []); return matches.length === 1 ? matches[0] : -1; };
    const origin = pick(["from","source","origin","origin_zone","from_zone","source_zone"]);
    const destination = pick(["to","destination","destination_zone","to_zone"]);
    const rate = pick(["rate_per_kg","freight_per_kg","price_per_kg","inr_per_kg","rate_kg"]);
    return origin >= 0 && destination >= 0 && rate >= 0 ? {origin,destination,rate} : null;
  };
  const headers = rows.flatMap((row, i) => {
    if (directionalColumns(row)) return [i];
    const labels = new Set(row.map(cell => cell.trim()));
    const explicitDirectional = /^(?:from|origin|origin_zone|from_zone|from_to|source_zone)$/.test(termLabel(row[0] ?? "")) && (zones.filter(zone=>labels.has(zone)).length>=2 || row.some(cell=>/^(?:destination|destination_zone|to_zone)$/.test(termLabel(cell))));
    if (explicitDirectional) return [i];
    if (row.length < zones.length + 1) return [];
    const explicitIndex = zones.length === STANDARD_ZONES.length && !row[0]?.trim() && row.slice(1, zones.length + 1).every((cell, index) => cell.trim() === String(index));
    return explicitIndex || zones.every(zone => labels.has(zone)) ? [i] : [];
  });
  if (!headers.length) {
    const matrix = matrixFromRows(rows, accountCode);
    return matrix ? [matrix] : [];
  }
  return headers.flatMap((start, i) => {
    const block = rows.slice(start, headers[i + 1]);
    const columns = directionalColumns(block[0]);
    if (!columns) return [matrixFromRows(block, accountCode)];
    const lanes = new Map<string, number>();
    let claims = 0; let invalid = false;
    for (const row of block.slice(1)) {
      const origin = (row[columns.origin] ?? "").trim();
      const destination = (row[columns.destination] ?? "").trim();
      const value = (row[columns.rate] ?? "").trim();
      if (!origin && !destination && !value) continue;
      // A trailing charge table or source note is not a lane claim. A row
      // with either known zone is a claim and must be complete and valid.
      if (!zones.includes(origin) && !zones.includes(destination)) {
        if (tableColumns(row)) break;
        if (origin && destination && value) { claims++; invalid = true; }
        continue;
      }
      claims++;
      const rate = requiredRate(value);
      if (!zones.includes(origin) || !zones.includes(destination) || rate === null) { invalid = true; continue; }
      const id = origin + "|" + destination;
      if (lanes.has(id) && lanes.get(id) !== rate) invalid = true;
      lanes.set(id,rate);
    }
    // Blank long-format templates coexist with real matrices in actual cards.
    if (!claims) return [];
    if (invalid || lanes.size !== zones.length * zones.length) return [null];
    return [zones.flatMap(origin_zone => zones.map(destination_zone => ({origin_zone,destination_zone,rate_per_kg:lanes.get(origin_zone + "|" + destination_zone)!})))];
  });
}

async function normalizeSource(file: File, accountCode: AccountCode): Promise<{ rows: MatrixRow[] | null; status: "normalized" | "manual_review" | "failed"; sourceReview?: SourceReview; issue?: string }> {
  if (file.type === "application/pdf") return { rows: null, status: "manual_review" };
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sheets = file.type === "text/csv" || file.type === "application/vnd.ms-excel"
      ? [{ name: "CSV", rows: csvRows(new TextDecoder().decode(bytes)) }]
      : await xlsxSheets(bytes);
    const matrices = sheets.filter(sheet => !isConsumerSheet(sheet.name)).flatMap(sheet => matrixCandidates(sheet.rows, accountCode));
    const matrix = matrices[0];
    // A duplicate matrix tab is harmless; conflicting matrices need human
    // disambiguation instead of publishing whichever tab happened to be first.
    if (matrices.length > 1 && (!matrix || matrices.some(candidate => !candidate || candidate.some((row, i) => Math.abs(row.rate_per_kg - matrix[i].rate_per_kg) > 1e-8)))) return { rows: null, status: "failed", issue: MATRIX_CONFLICT };
    if (!matrix) return { rows: null, status: "failed", issue: "No complete supported directional lane matrix was found. A single-origin, unknown zone scheme, blank lane or incomplete card needs manual review; no origin or rate will be invented." };
    return { rows: matrix, status: "normalized", sourceReview: reviewTerms(sheets) };
  } catch (error) {
    return { rows: null, status: "failed", ...(error instanceof Error && [MATRIX_CONFLICT,XLSX_LIMIT].includes(error.message) ? { issue: error.message } : {}) };
  }
}

export async function GET(request: Request) {
  await requireSuperAdmin();
  const admin = createAdminClient();
  const search = new URL(request.url).searchParams;
  const reviewId = search.get("reviewCardId");
  if (reviewId) {
    const clientId = search.get("clientId");
    const account = search.get("account");
    if (!clientId || !account) return NextResponse.json({ error: "Select the client and courier." }, { status: 400 });
    const { data: card } = await admin.from("rate_cards").select("id,updated_at,object_path,original_filename,mime_type,byte_size")
      .eq("id", reviewId).eq("client_id", clientId).eq("account_code", account).maybeSingle();
    if (!card) return NextResponse.json({ error: "Source card not found for this client and courier." }, { status: 404 });
    if (Number(card.byte_size) > MAX_BYTES) return NextResponse.json({ error: "Source file is too large for review." }, { status: 422 });
    const { data: bytes, error: downloadError } = await admin.storage.from("rate-cards").download(card.object_path);
    if (downloadError || !bytes || bytes.size > MAX_BYTES) return NextResponse.json({ error: "Could not open the private source workbook." }, { status: 422 });
    const normalized = await normalizeSource(new File([bytes], card.original_filename, { type: card.mime_type }), account);
    if (!normalized.rows || !normalized.sourceReview) return NextResponse.json({ error: "Source workbook could not be reviewed. It has not changed active pricing." }, { status: 422 });
    return NextResponse.json({ review: normalized.sourceReview, updated_at: card.updated_at, filename: card.original_filename, laneCount: normalized.rows.length });
  }
  const { data, error } = await admin.from("rate_cards").select("id,client_id,account_code,object_path,original_filename,mime_type,byte_size,normalized_matrix_json,normalization_status,updated_at,client_accounts(legal_name,client_code)").order("updated_at", { ascending: false });
  if (error) return NextResponse.json({ error: "Unable to load rate cards." }, { status: 500 });
  return NextResponse.json({ rateCards: data ?? [] });
}

export async function POST(request: Request) {
  const actor = await requireSuperAdmin();
  const form = await request.formData(); const clientId = String(form.get("clientId") ?? "");
  const target = form.get("accountCode");
  if (typeof target !== "string" || !target.trim()) return NextResponse.json({ error: "Select a courier account or explicitly choose Standard B2B fallback." }, { status: 400 });
  const rawAccountCode = target.trim(); const accountCode = rawAccountCode === "04" || rawAccountCode === "08" || rawAccountCode.toLowerCase() === "other" ? rawAccountCode.toLowerCase() : rawAccountCode.toUpperCase().replace(/\s+/g, " "); const file = form.get("file");
  if (!clientId || !/^(04|08|other|[A-Z0-9][A-Z0-9 ._-]{1,99})$/.test(accountCode) || !(file instanceof File)) return NextResponse.json({ error: "A client, provider account scope, and rate-card file are required." }, { status: 400 });
  if (!allowed.has(file.type) || file.size < 1 || file.size > MAX_BYTES) return NextResponse.json({ error: "Upload a PDF, CSV, or XLSX file up to 10 MB." }, { status: 400 });
  const normalized = await normalizeSource(file, accountCode);
  if (normalized.status !== "normalized") return NextResponse.json({ error: normalized.issue ?? "This file needs manual review and was not activated. Upload a complete CSV/XLSX directional zone matrix; blank or missing lanes are rejected." }, { status: 400 });
  const admin = createAdminClient();
  const { data: client } = await admin.from("client_accounts").select("id").eq("id", clientId).maybeSingle();
  if (!client) return NextResponse.json({ error: "Client account was not found." }, { status: 404 });
  const matrix = normalized.rows ?? [];
  const zeroLanes = matrix.filter((row) => row.rate_per_kg === 0).map((row) => row.origin_zone + " → " + row.destination_zone);
  const { data: previous, error: sourceError } = await admin.from("rate_cards").select("id,object_path,updated_at").eq("client_id", clientId).eq("account_code", accountCode).maybeSingle();
  if (sourceError || (previous && (!previous.id || !previous.object_path || !previous.updated_at))) return NextResponse.json({ error: "Could not verify the current source. Reload and preview again; no rates were changed." }, { status: 503 });
  const sha = async (bytes: ArrayBuffer) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), byte => byte.toString(16).padStart(2,"0")).join("");
  const sourceRevision = previous ? await sha(new TextEncoder().encode(JSON.stringify([previous.id,previous.object_path,previous.updated_at])).buffer as ArrayBuffer) : null;
  const fileHash = await sha(await file.arrayBuffer());
  const reviewFingerprint = await sha(new TextEncoder().encode(JSON.stringify([clientId,accountCode,file.name,file.type,file.size,fileHash,sourceRevision])).buffer as ArrayBuffer);
  if (form.get("validateOnly") === "true") {
    return NextResponse.json({ preview: { clientId, filename: file.name, accountCode, fileHash, sourceRevision, reviewFingerprint, laneCount: matrix.length, zeroLanes, rows: matrix, sourceReview: normalized.sourceReview } });
  }
  if (zeroLanes.length) return NextResponse.json({ error: "Zero-rate lanes are not billable rates and cannot be saved: " + zeroLanes.slice(0, 6).join(", ") + (zeroLanes.length > 6 ? " and others." : ".") }, { status: 400 });
  const reviewedHash=form.get("reviewedFileHash"), reviewedRevision=form.get("reviewedSourceRevision");
  if (reviewedHash !== fileHash || reviewedRevision !== (sourceRevision ?? "none") || form.get("reviewedFingerprint") !== reviewFingerprint) return NextResponse.json({ error: "The file or existing source changed since review. Preview this exact client and courier again before saving; no rates were changed." }, { status: 409 });
  const extension = file.type === "application/pdf" ? "pdf" : file.type === "text/csv" || file.type === "application/vnd.ms-excel" ? "csv" : "xlsx";
  const objectPath = `${clientId}/${crypto.randomUUID()}.${extension}`;
  const upload = await admin.storage.from("rate-cards").upload(objectPath, file, { contentType: file.type, upsert: false });
  if (upload.error) return NextResponse.json({ error: "Unable to upload rate card." }, { status: 500 });
  const payload = { client_id: clientId, account_code: accountCode, object_path: objectPath, original_filename: file.name, mime_type: file.type, byte_size: file.size, normalized_matrix_json: normalized.rows, normalization_status: normalized.status, uploaded_by: actor.userId, updated_at: new Date().toISOString() };
  const selection = "id,client_id,account_code,original_filename,mime_type,byte_size,normalized_matrix_json,normalization_status,updated_at";
  const { data: saved, error } = previous
    ? await admin.from("rate_cards").update(payload).eq("id",previous.id).eq("client_id",clientId).eq("account_code",accountCode).eq("updated_at",previous.updated_at).eq("object_path",previous.object_path).select(selection).maybeSingle()
    : await admin.from("rate_cards").insert(payload).select(selection).single();
  if ((!error && !saved) || (!previous && error?.code === "23505")) {
    // Definitive no-write: only this attempt's newly staged object can be removed.
    await admin.storage.from("rate-cards").remove([objectPath]);
    return NextResponse.json({ error: "Another source was saved while you were reviewing. The newer source was preserved. Preview again before replacing it." }, { status: 409 });
  }
  if (error || !saved) {
    // An unconfirmed write might have committed; deleting its object could break
    // the row that now references it. Preserve the staged object for reconciliation.
    return NextResponse.json({ error: "Source metadata save could not be confirmed. Reload the saved list before retrying; the uploaded object was preserved." }, { status: 503 });
  }
  // Preserve the previous object because published pricing versions may reference it for audit history.
  await admin.from("admin_audit_events").insert({ actor_user_id: actor.userId, action: previous ? "Replaced rate card" : "Uploaded rate card", entity_type: "Client", entity_id: clientId, before_state: previous ? { objectPath: previous.object_path, accountCode } : null, after_state: { objectPath, filename: file.name, accountCode } });
  return NextResponse.json({ rateCard: saved }, { status: previous ? 200 : 201 });
}

export async function PATCH(request: Request) {
  await requireSuperAdmin();
  const { clientId, cardId } = await request.json() as { clientId?: string; cardId?: string };
  if (!clientId && !cardId) return NextResponse.json({ error: "clientId or cardId is required." }, { status: 400 });
  const admin = createAdminClient(); let query = admin.from("rate_cards").select("object_path"); if (cardId) query = query.eq("id", cardId); else query = query.eq("client_id", clientId!); const { data } = await query.maybeSingle();
  if (!data) return NextResponse.json({ error: "Rate card was not found." }, { status: 404 });
  const signed = await admin.storage.from("rate-cards").createSignedUrl(data.object_path, 60);
  if (signed.error) return NextResponse.json({ error: "Unable to prepare download." }, { status: 500 });
  return NextResponse.json({ url: signed.data.signedUrl });
}
