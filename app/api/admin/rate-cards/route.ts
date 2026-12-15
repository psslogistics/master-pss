import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/server";
import { createAdminClient } from "@/lib/supabase/admin";

const allowed = new Set(["application/pdf", "text/csv", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"]);
const MAX_BYTES = 10 * 1024 * 1024;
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
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let quoted = false; let closed = false;
  const finishCell = () => { row.push(cell.trim()); cell = ""; closed = false; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') { quoted = false; closed = true; }
      else cell += c;
    } else if (c === ',') finishCell();
    else if (c === '\r' || c === '\n') {
      finishCell(); rows.push(row); row = [];
      if (c === '\r' && text[i + 1] === '\n') i++;
    } else if (c === '"' && !closed && !cell.trim()) { cell = ""; quoted = true; }
    else if (closed ? /\s/.test(c) : c !== '"') cell += c;
    else throw new Error("Malformed quoted CSV cell");
  }
  if (quoted) throw new Error("Unclosed CSV quote");
  finishCell(); rows.push(row);
  return rows;
}

const MATRIX_CONFLICT = "This file contains conflicting or incomplete rate matrices. Keep one complete directional lane matrix and preview again. No rates were changed.";

function matrixFromRows(rows: string[][], accountCode: AccountCode): MatrixRow[] | null {
  const zones = zonesFor(accountCode);
  // Explicit destination labels take precedence over positional formats.
  const headerIndex = rows.findIndex((row) => zones.filter((zone) => row.some((cell) => cell.trim() === zone)).length >= Math.min(3, zones.length));
  const indexedRows = headerIndex < 0 && zones.length === STANDARD_ZONES.length
    ? rows.filter((row) => {
        if (row.length < zones.length + 1) return false;
        const origin = Number(String(row[0] ?? "").trim());
        return Number.isInteger(origin) && origin >= 0 && origin < zones.length && row.slice(1, zones.length + 1).every((cell) => {
          return requiredRate(cell) !== null;
        });
      })
    : [];
  if (indexedRows.length === zones.length && new Set(indexedRows.map((row) => Number(String(row[0]).trim()))).size === zones.length) {
    const orderedRows = [...indexedRows].sort((a, b) => Number(String(a[0]).trim()) - Number(String(b[0]).trim()));
    return zones.flatMap((origin, rowIndex) => zones.map((destination, columnIndex) => ({
      origin_zone: origin,
      destination_zone: destination,
      rate_per_kg: requiredRate(orderedRows[rowIndex][columnIndex + 1])!,
    })));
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
      return zones.flatMap(origin => zones.map((destination, columnIndex) => ({
        origin_zone: origin,
        destination_zone: destination,
        rate_per_kg: unlabelledDestinationRows.get(origin)![columnIndex],
      })));
    }
  }
  // The supplied XLSX cards use numeric row/column indexes (0..15) rather
  // than repeating the zone labels. Those indexes follow the standard B2B
  // zone order used by the pricing engine.
  const indexedHeader = rows.findIndex((row) => zones.length === STANDARD_ZONES.length && row.length >= zones.length + 1 && !String(row[0] ?? "").trim() && row.slice(1, zones.length + 1).every((cell, index) => String(cell).trim() === String(index)));
  if (headerIndex < 0 && indexedHeader >= 0) {
    const matrixRows = rows.slice(indexedHeader + 1, indexedHeader + 1 + zones.length);
    if (matrixRows.length !== zones.length || !matrixRows.every((row, index) => String(row[0]).trim() === String(index) && row.length >= zones.length + 1)) return null;
    const indexedMatrix = zones.flatMap((origin, rowIndex) => zones.map((destination, columnIndex) => {
      const value = requiredRate(matrixRows[rowIndex][columnIndex + 1]);
      return { origin_zone: origin, destination_zone: destination, rate_per_kg: value };
    }));
    return indexedMatrix.every((row) => row.rate_per_kg !== null) ? indexedMatrix as MatrixRow[] : null;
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
    if (!origin || !zones.includes(origin)) continue;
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

async function inflateRaw(bytes: Uint8Array) {
  const stream = new DecompressionStream("deflate-raw" as CompressionFormat);
  const response = new Response(new Blob([bytes.slice().buffer as ArrayBuffer]).stream().pipeThrough(stream));
  return new Uint8Array(await response.arrayBuffer());
}

async function zipEntries(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let index = bytes.length - 22; index >= Math.max(0, bytes.length - 65557); index -= 1) if (view.getUint32(index, true) === 0x06054b50) { eocd = index; break; }
  if (eocd < 0) throw new Error("XLSX archive directory is missing");
  const count = view.getUint16(eocd + 10, true); const directoryOffset = view.getUint32(eocd + 16, true); const entries = new Map<string, Uint8Array>(); let cursor = directoryOffset;
  for (let index = 0; index < count; index += 1) {
    if (view.getUint32(cursor, true) !== 0x02014b50) throw new Error("XLSX archive entry is invalid");
    const method = view.getUint16(cursor + 10, true); const compressedSize = view.getUint32(cursor + 20, true); const nameLength = view.getUint16(cursor + 28, true); const extraLength = view.getUint16(cursor + 30, true); const commentLength = view.getUint16(cursor + 32, true); const localOffset = view.getUint32(cursor + 42, true); const name = new TextDecoder().decode(bytes.slice(cursor + 46, cursor + 46 + nameLength));
    const localNameLength = view.getUint16(localOffset + 26, true); const localExtraLength = view.getUint16(localOffset + 28, true); const compressed = bytes.slice(localOffset + 30 + localNameLength + localExtraLength, localOffset + 30 + localNameLength + localExtraLength + compressedSize);
    entries.set(name, method === 0 ? compressed : method === 8 ? await inflateRaw(compressed) : (() => { throw new Error("Unsupported XLSX compression"); })());
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}


type SourceTerm = { key: string; sheet: string; cells: Array<{ cell: string; value: string }>; extracted?: { unit: string; amount: number; minimum?: number; amountCell: string; minimumCell?: string } };
type SourceReview = { terms: SourceTerm[]; missing: string[]; warnings: string[] };
const TERM_KEYS: Record<string, string> = {
  fsc: "fuel", fuel: "fuel", fuel_surcharge: "fuel", docket: "docket", docket_charge: "docket",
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
  first_mile: "fm", first_mile_charge: "fm", final_mile_charge: "lm", docket_fee: "docket",
  minimum_shipment_charge: "shipment_minimum", minimum_billable_weight: "minimum_weight",
  courier_risk: "carrier_risk", courier_insurance: "carrier_risk", owner_risk_charge: "owner_risk",
  appointment_delivery_charge: "appointment_delivery", mall_delivery_charge: "mall_delivery",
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
  const amount = col(["amount", "rate", "value", "charges", "charge_amount", "charge_rate", "rate_value"]);
  if (label < 0 || amount < 0) return undefined;
  return { label, amount, unit: col(["unit", "uom", "charge_unit", "rate_unit", "billing_unit", "calculation_type"]),
    minimum: col(["minimum", "min", "minimum_charge", "min_charge", "min_amount", "minimum_amount", "floor"]) };
}
function termAmount(value: string | undefined): number | null {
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
const isConsumerSheet = (name: string) => /(?:^|[^a-z0-9])B2C(?:$|[^a-z0-9])/i.test(name);
function reviewTerms(sheets: Array<{ name: string; rows: string[][] }>): SourceReview {
  const terms: SourceTerm[] = [];
  const warnings = new Set<string>();
  const found = new Set<string>();
  for (const { name, rows } of sheets) {
    // This entry point imports B2B tariffs. A named B2C tab can coexist in the
    // same workbook, but its charges cannot supply missing B2B terms.
    if (isConsumerSheet(name)) {
      warnings.add(name + ": excluded from B2B charge review because the worksheet is labeled B2C.");
      continue;
    }
    let odaSlabTable = false;
    let table: TermTable | undefined;
    const odaBands: Array<{ lower: number; upper: number; row: number }> = [];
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
        if (structured && label && termAmount(row[structured.amount]) !== null) {
          warnings.add(name + " " + sourceCell(labelCol, index) + ": unrecognized charge “" + row[labelCol].trim().slice(0, 120) + "”. Review the source.");
        }
        continue;
      }
      if (key === "fm" && row.some(cell => /co[-\s]?loaders?/i.test(cell))) warnings.add("First-mile terms mention coloaders. Confirm and map eligible pickup warehouses; do not apply the fee to all pickups.");
      if (key === "oda_eligibility") warnings.add("Check whether ODA is based on pickup, delivery, or both. The fee and its eligibility are separate terms.");
      // Show coordinates and original values, including explicit zero. These
      // are source evidence only: carrier terms are not client billing rules.
      const evidenceEnd = Math.min(row.length, Math.max(labelCol + 9, (structured?.amount ?? -1) + 1, (structured?.minimum ?? -1) + 1, (structured?.unit ?? -1) + 1));
      const evidenceStart = Math.min(labelCol, ...[structured?.amount, structured?.minimum, structured?.unit].filter((col): col is number => col !== undefined && col >= 0));
      const cells = row.slice(evidenceStart, evidenceEnd).flatMap((value, offset) => value?.trim()
        ? [{ cell: sourceCell(evidenceStart + offset, index), value: value.trim().slice(0, 700) }] : []);
      const unitIndex = structured?.unit ?? row.findIndex((value, col) => col > labelCol && col < labelCol + 8 && chargeUnits.has(value.trim().toLowerCase()));
      const amountIndex = structured?.amount ?? (unitIndex >= 0 ? unitIndex + 1 : -1);
      const minimumIndex = structured?.minimum ?? (amountIndex >= 0 && ["owner_risk","carrier_risk","fm","lm","appointment_delivery","green_tax","csd_army_delivery","mall_delivery"].includes(key) ? amountIndex + 1 : -1);
      const sourceAmount = row[amountIndex] ?? "";
      const explicitUnit = chargeUnits.get((row[unitIndex] ?? "").trim().toLowerCase());
      const unit = key === "minimum_weight" && explicitUnit ? "kg" : explicitUnit ?? (/%\s*$/.test(sourceAmount) ? "percent" : /^(?:₹|INR\s+|Rs\.?\s+)/i.test(sourceAmount.trim()) ? "flat" : undefined);
      const amount = termAmount(sourceAmount);
      const minimum = termAmount(row[minimumIndex]);
      const validMinimum = minimumIndex < 0 || !row[minimumIndex]?.trim() || minimum !== null;
      const conflictingUnit = /%\s*$/.test(sourceAmount) && explicitUnit !== undefined && !explicitUnit.startsWith("percent");
      let extracted: SourceTerm["extracted"] = unit && amount !== null && validMinimum && !conflictingUnit
        ? { unit, amount, amountCell: sourceCell(amountIndex, index), ...(minimum !== null ? { minimum, minimumCell: sourceCell(minimumIndex, index) } : {}) } : undefined;
      if (odaSlabTable && label === "oda") {
        const [lower, upper, perKg, floor] = Array.from({ length: 4 }, (_, i) => requiredRate(row[labelCol + i + 1]));
        if (lower == null || upper == null || upper <= lower || perKg == null || floor == null) {
          warnings.add(name + ": ODA band in row " + (index + 1) + " has invalid or missing bounds, rate or minimum.");
        } else {
          odaBands.push({ lower, upper, row: index + 1 });
          extracted = { unit: "per kg (ODA band)", amount: perKg, minimum: floor, amountCell: sourceCell(labelCol + 3, index), minimumCell: sourceCell(labelCol + 4, index) };
        }
      }
      if (!extracted && structured && sourceAmount.trim()) warnings.add(name + " " + sourceCell(labelCol, index) + ": charge has an unclear unit, amount or minimum. Review the source.");
      terms.push({ key, sheet: name, cells, extracted });
      if (extracted) found.add(key);
      if (terms.length >= 150) { warnings.add("Terms were capped at 150 rows. Review the full workbook before publishing."); break; }
    }
    odaBands.sort((a, b) => a.lower - b.lower);
    let previous: typeof odaBands[number] | undefined;
    for (const band of odaBands) {
      if (previous && band.lower < previous.upper) warnings.add(name + ": ODA weight bands overlap in rows " + previous.row + " and " + band.row + ". Review before publishing.");
      if (previous && band.lower > previous.upper) warnings.add(name + ": Gap between ODA weight bands in rows " + previous.row + " and " + band.row + ". Review before publishing.");
      if (!previous || band.upper > previous.upper) previous = band;
    }
    if (terms.length >= 150) break;
  }
  for (const key of found) {
    if (["oda", "dynamic_fuel", "rounding"].includes(key)) continue;
    const candidates = terms.filter(term => term.key === key && term.extracted);
    const values = new Set(candidates.map(({ extracted }) => JSON.stringify([extracted!.unit, extracted!.amount, extracted!.minimum])));
    if (values.size > 1) {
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
  const entries = await zipEntries(bytes); const workbook = new TextDecoder().decode(entries.get("xl/workbook.xml")); const rels = new TextDecoder().decode(entries.get("xl/_rels/workbook.xml.rels"));
  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/gi)].map(match => ({ name: xmlText(match[0].match(/\bname="([^"]+)"/i)?.[1] ?? ""), id: match[0].match(/\br:id="([^"]+)"/i)?.[1] ?? "" })).filter(sheet => sheet.id);
  if (!sheets.length || sheets.length > 32) throw new Error("XLSX worksheet count is not supported");
  const shared = entries.get("xl/sharedStrings.xml") ? new TextDecoder().decode(entries.get("xl/sharedStrings.xml")) : "";
  const strings = [...shared.matchAll(/<si[\s\S]*?<\/si>/g)].map(match => xmlText(match[0]));
  const decoded = sheets.flatMap(sheet => {
    const relation = [...rels.matchAll(/<Relationship\b[^>]*>/gi)].find(item => item[0].match(/\bId="([^"]+)"/i)?.[1] === sheet.id);
    const target = relation?.[0].match(/\bTarget="([^"]+)"/i)?.[1] ?? "";
    const sheetPath = target.startsWith("/") ? target.slice(1) : target.startsWith("xl/") ? target : "xl/" + target;
    const entry = entries.get(sheetPath);
    if (!entry) return [];
    const xml = new TextDecoder().decode(entry);
    const rows: string[][] = [];
    for (const rowMatch of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const rowIndex = Number(rowMatch[1].match(/\br="(\d+)"/)?.[1] ?? rows.length + 1) - 1;
      if (rowIndex < 0 || rowIndex >= 20000) throw new Error("XLSX row is outside the supported review range");
      const cells: string[] = [];
      for (const cell of rowMatch[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = cell[1]; const content = cell[2] ?? "";
        const index = cellColumn(attrs.match(/\br="([A-Z]+\d+)"/i)?.[1] ?? "A1");
        if (index >= 256) continue;
        const type = attrs.match(/\bt="([^"]+)"/)?.[1];
        const raw = type === "inlineStr" ? xmlText(content) : content.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? "";
        cells[index] = type === "s" ? strings[Number(raw)] ?? "" : raw;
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
  const headers = rows.flatMap((row, i) => {
    if (row.length < zones.length + 1) return [];
    const labels = new Set(row.map(cell => cell.trim()));
    const explicitIndex = zones.length === STANDARD_ZONES.length && !row[0]?.trim() && row.slice(1, zones.length + 1).every((cell, index) => cell.trim() === String(index));
    return explicitIndex || zones.every(zone => labels.has(zone)) ? [i] : [];
  });
  if (!headers.length) {
    const matrix = matrixFromRows(rows, accountCode);
    return matrix ? [matrix] : [];
  }
  return headers.map((start, i) => matrixFromRows(rows.slice(start, headers[i + 1]), accountCode));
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
    if (!matrix) return { rows: null, status: "failed" };
    return { rows: matrix, status: "normalized", sourceReview: reviewTerms(sheets) };
  } catch (error) {
    return { rows: null, status: "failed", ...(error instanceof Error && error.message === MATRIX_CONFLICT ? { issue: MATRIX_CONFLICT } : {}) };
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
  if (form.get("validateOnly") === "true") {
    return NextResponse.json({ preview: { filename: file.name, accountCode, laneCount: matrix.length, zeroLanes, rows: matrix, sourceReview: normalized.sourceReview } });
  }
  if (zeroLanes.length) return NextResponse.json({ error: "Zero-rate lanes are not billable rates and cannot be saved: " + zeroLanes.slice(0, 6).join(", ") + (zeroLanes.length > 6 ? " and others." : ".") }, { status: 400 });
  const { data: previous } = await admin.from("rate_cards").select("id,object_path").eq("client_id", clientId).eq("account_code", accountCode).maybeSingle();
  const extension = file.type === "application/pdf" ? "pdf" : file.type === "text/csv" || file.type === "application/vnd.ms-excel" ? "csv" : "xlsx";
  const objectPath = `${clientId}/${crypto.randomUUID()}.${extension}`;
  const upload = await admin.storage.from("rate-cards").upload(objectPath, file, { contentType: file.type, upsert: false });
  if (upload.error) return NextResponse.json({ error: "Unable to upload rate card." }, { status: 500 });
  const { data: saved, error } = await admin.from("rate_cards").upsert({ client_id: clientId, account_code: accountCode, object_path: objectPath, original_filename: file.name, mime_type: file.type, byte_size: file.size, normalized_matrix_json: normalized.rows, normalization_status: normalized.status, uploaded_by: actor.userId, updated_at: new Date().toISOString() }, { onConflict: "client_id,account_code" }).select("id,client_id,account_code,original_filename,mime_type,byte_size,normalized_matrix_json,normalization_status,updated_at").single();
  if (error) { await admin.storage.from("rate-cards").remove([objectPath]); return NextResponse.json({ error: "Unable to save rate-card metadata." }, { status: 500 }); }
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
