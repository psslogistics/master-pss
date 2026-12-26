/** Pure contracts shared by the pricing screen and its isolated regression tests. */
export type MatrixRow = { origin_zone: string; destination_zone: string; rate_per_kg: number };
export type PricingVersion = { id: string; client_id: string; provider?: string; service_level?: string; status: string; effective_at: string; source_rate_card_id?: string | null; source_rate_card_ids_json?: string | null; source_rate_card_filename?: string | null; source_rate_card_uploaded_at?: string | null; created_at: string; minimum_weight_kg?: number; volumetric_divisor?: number; gst_percent?: number };
type Calculation = "fixed" | "percent" | "per_kg" | "minimum" | "maximum";
type Basis = "freight" | "freight_plus_docket" | "invoice_value" | "chargeable_weight" | "subtotal";
type Condition = string;
export type StoredRule = { code: string; label: string; calculation_type: Calculation; value: number; basis: Basis; minimum_value?: number | null; maximum_value?: number | null; condition?: Condition | null; marker?: "*" | null; enabled?: number; display_order?: number };
export type CustomChargeRule = { code: string; label: string; calculation_type: Calculation; basis: Basis; value: string; minimum: string; maximum: string; condition: Condition; marker: boolean; enabled: boolean; display_order?: number };
export type SourceCard = { id: string; client_id: string; account_code: string; original_filename: string; updated_at: string; normalized_matrix_json?: MatrixRow[] | null; normalization_status?: "normalized" | "manual_review" | "failed" };

export const initialValues = { docket: "50", fuel: "10", fov: "0.3", fovMin: "80", oda: "3", odaMin: "750", rto: "0", fm: "1", minFreight: "0", gst: "18", minimumWeight: "20", divisor: "5000" };
export type PricingValues = typeof initialValues;
export const blankPricingValues: PricingValues = Object.fromEntries(Object.keys(initialValues).map(key=>[key, ""])) as PricingValues;
export const fixedCodes = new Set(["docket", "fuel", "fm", "oda", "fov", "rto", "minimum_freight"]);
const kinds = new Set(["fixed","percent","per_kg","minimum","maximum"]);
const bases = new Set(["freight","freight_plus_docket","invoice_value","chargeable_weight","subtotal"]);
const conditions = new Set(["", "oda_or_opa", "rto"]);
const codeOk = (value: string) => /^[a-z][a-z0-9_]{1,48}$/.test(value);
const numberOk = (value: string) => value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;
const positive = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value > 0;
const nonnegative = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

export function matrixIsValid(value: unknown, requirePositive = false) {
  if (!Array.isArray(value) || !value.length) return false;
  const seen = new Set<string>();
  for (const row of value) {
    if (!record(row) || typeof row.origin_zone !== "string" || !row.origin_zone || typeof row.destination_zone !== "string" || !row.destination_zone || !nonnegative(row.rate_per_kg) || (requirePositive && row.rate_per_kg === 0)) return false;
    const key = JSON.stringify([row.origin_zone, row.destination_zone]);
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}
const standardZones = ["N1","N2","N3","N4","C1","C2","W1","W2","S1","S2","S3","S4","E1","E2","NE1","NE2"];
export function isStandardMatrix(value: unknown): value is MatrixRow[] {
  return matrixIsValid(value, true) && (value as MatrixRow[]).length === 256 && (value as MatrixRow[]).every(row => standardZones.includes(row.origin_zone) && standardZones.includes(row.destination_zone));
}
export function isApprovedFallback(card: SourceCard, clientId: string) {
  return card.client_id === clientId && card.account_code === "other" && card.normalization_status === "normalized" && Boolean(card.id) && Number.isFinite(Date.parse(card.updated_at)) && isStandardMatrix(card.normalized_matrix_json);
}
export type SourceStamp = { id: string; updatedAt: string };
export function sourceMatches(card: SourceCard, stamp: SourceStamp | null) {
  return !!stamp && card.id === stamp.id && Number.isFinite(Date.parse(stamp.updatedAt)) && Date.parse(card.updated_at) === Date.parse(stamp.updatedAt);
}
type Snapshot = { versions: PricingVersion[]; version: PricingVersion | null; matrices: Record<string, MatrixRow[]>; rules: StoredRule[]; values: PricingValues; override: string; customRules: CustomChargeRule[]; source: SourceStamp | null };
type Api = <T>(path: string, init: RequestInit) => Promise<T>;

export async function readPricingSnapshot(api: Api, clientId: string): Promise<Snapshot> {
  if (!clientId) throw new Error("Select a client first.");
  const list = await api<{ data?: unknown }>("/v1/pricing/versions?client_id=" + encodeURIComponent(clientId), { cache: "no-store" });
  if (!Array.isArray(list.data) || list.data.some(row => !record(row) || row.client_id !== clientId || typeof row.id !== "string" || !row.id || typeof row.status !== "string")) throw new Error("Pricing history could not be verified for this exact client.");
  const versions = (list.data as PricingVersion[]).filter(row => (!row.provider || row.provider === "delhivery") && (!row.service_level || row.service_level === "b2b"));
  const latest = versions.find(row => row.status === "draft") ?? versions.find(row => row.status === "active") ?? versions[0];
  if (!latest) return { versions, version: null, matrices: {}, rules: [], values: { ...blankPricingValues }, override: "", customRules: [], source: null };
  const response = await api<{ data?: { version?: PricingVersion; rate_matrices?: Record<string, MatrixRow[]>; charge_rules?: StoredRule[]; default_client_charge_rules?: StoredRule[]; oda_minimum_override?: number | null } }>("/v1/pricing/versions/" + encodeURIComponent(latest.id), { cache: "no-store" });
  const data = response.data, version = data?.version;
  if (!version || version.id !== latest.id || version.client_id !== clientId || version.status !== latest.status || !positive(version.minimum_weight_kg) || !positive(version.volumetric_divisor) || !nonnegative(version.gst_percent) || version.gst_percent > 100) throw new Error("Saved pricing policy is missing or does not match this client. Reload before editing.");
  if (!record(data.rate_matrices) || !Object.keys(data.rate_matrices).length || !Object.values(data.rate_matrices).some(rows => Array.isArray(rows) && rows.length) || Object.values(data.rate_matrices).some(rows => !Array.isArray(rows) || (rows.length && !matrixIsValid(rows)))) throw new Error("Saved rate matrices could not be verified. Reload before editing.");
  if (!Array.isArray(data.charge_rules) || new Set(data.charge_rules.map(rule => rule?.code)).size !== data.charge_rules.length || data.charge_rules.some(rule => !rule || typeof rule.code !== "string" || typeof rule.label !== "string" || !kinds.has(rule.calculation_type) || !bases.has(rule.basis) || !nonnegative(rule.value) || (rule.condition != null && typeof rule.condition !== "string") || (rule.minimum_value != null && !nonnegative(rule.minimum_value)) || (rule.maximum_value != null && !nonnegative(rule.maximum_value)) || (rule.minimum_value != null && rule.maximum_value != null && rule.minimum_value > rule.maximum_value))) throw new Error("Saved shared charges cannot be safely represented by this editor. Review the tariff before publishing.");
  let rules = data.charge_rules;
  // Legacy standard tariffs can have an old zero-minimum row while the live
  // engine upgrades the effective rule to the mandatory 350 floor. Preserve the
  // server-reported effective policy when replacing that exact legacy baseline.
  const legacy = !version.source_rate_card_id && ["","[]","{}"].includes((version.source_rate_card_ids_json ?? "").trim());
  if (legacy && version.minimum_weight_kg===20) {
    const minimum = rules.find(row=>row.code==="minimum_freight");
    const effective = data.default_client_charge_rules?.find(row=>row.code==="minimum_freight");
    if (minimum?.calculation_type==="minimum" && minimum.value===0 && minimum.basis==="subtotal" && effective?.calculation_type==="minimum" && effective.value===350 && effective.basis==="freight_plus_docket") rules=rules.map(row=>row===minimum?{...row,value:effective.value,basis:effective.basis}:row);
  }
  const rule = (code: string) => rules.find(item => item.code === code);
  const value = (code: string) => rule(code)?.value?.toString() ?? "";
  const minimum = (code: string) => rule(code)?.minimum_value?.toString() ?? "";
  const rawOverride = Object.prototype.hasOwnProperty.call(data, "oda_minimum_override") ? data.oda_minimum_override : (rule("oda")?.minimum_value != null && rule("oda")?.minimum_value !== 750 ? rule("oda")?.minimum_value : null);
  if (rawOverride != null && !nonnegative(rawOverride)) throw new Error("Saved ODA policy is invalid.");
  return { versions, version, matrices: Object.fromEntries(Object.entries(data.rate_matrices).filter(([,rows]) => rows.length)), rules,
    values: { docket:value("docket"), fuel:value("fuel"), fov:value("fov"), fovMin:minimum("fov"), oda:value("oda"), odaMin:minimum("oda"), rto:value("rto"), fm:value("fm"), minFreight:value("minimum_freight"), gst:String(version.gst_percent), minimumWeight:String(version.minimum_weight_kg), divisor:String(version.volumetric_divisor) },
    override: rawOverride == null ? "" : String(rawOverride),
    customRules: rules.filter(item => !fixedCodes.has(item.code)).map(item => ({ code:item.code, label:item.label, calculation_type:item.calculation_type, basis:item.basis, value:String(item.value), minimum:item.minimum_value == null ? "" : String(item.minimum_value), maximum:item.maximum_value == null ? "" : String(item.maximum_value), condition:item.condition ?? "", marker:item.marker === "*", enabled:item.enabled !== 0, display_order:item.display_order })),
    source: version.source_rate_card_id && version.source_rate_card_uploaded_at && Number.isFinite(Date.parse(version.source_rate_card_uploaded_at)) ? {id:version.source_rate_card_id,updatedAt:version.source_rate_card_uploaded_at} : null };
}

/** Keep existing calculation metadata, conditions, caps, disabled flags and ordering on a baseline edit. */
export function buildSharedPricing(values: PricingValues, customRules: CustomChargeRule[], original: StoredRule[], overrideText: string, matrices: Record<string, MatrixRow[]>) {
  if (!original.length && [values.docket,values.fuel,values.fov,values.fovMin,values.oda,values.odaMin,values.rto,values.fm,values.minFreight].some(value=>!numberOk(value))) throw new Error("For a new client, enter every shared charge from the approved tariff (explicit 0 if not applicable). No sample charges are assumed.");
  if (!numberOk(values.gst) || Number(values.gst)>100 || !numberOk(values.minimumWeight) || Number(values.minimumWeight)<=0 || !numberOk(values.divisor) || Number(values.divisor)<=0) throw new Error("Enter a valid GST rate, positive minimum weight and volumetric divisor.");
  if (!isStandardMatrix(matrices.other) || Object.values(matrices).some(rows => !matrixIsValid(rows))) throw new Error("Shared publication requires 256 unique positive Standard B2B lanes and valid exact account matrices.");
  const override = overrideText.trim();
  if (override && (!numberOk(override) || !/^\d+(?:\.\d{1,2})?$/.test(override))) throw new Error("ODA minimum override must be a non-negative rupee amount with up to two decimals, or blank for the account default.");
  const defaults = [
    {code:"docket",label:"Docket / LR charge",calculation_type:"fixed",basis:"freight",value:values.docket,display_order:10},
    {code:"fuel",label:"Fuel surcharge",calculation_type:"percent",basis:"freight_plus_docket",value:values.fuel,display_order:20},
    {code:"fm",label:"FM charge",calculation_type:"per_kg",basis:"chargeable_weight",value:values.fm,display_order:30},
    {code:"oda",label:"ODA surcharge",calculation_type:"per_kg",basis:"chargeable_weight",value:values.oda,minimum:"750",marker:"*",condition:"oda_or_opa",display_order:40},
    {code:"fov",label:"FOV",calculation_type:"percent",basis:"invoice_value",value:values.fov,minimum:values.fovMin,display_order:50},
    {code:"rto",label:"RTO charge",calculation_type:"per_kg",basis:"chargeable_weight",value:values.rto,condition:"rto",display_order:55},
    {code:"minimum_freight",label:"Minimum freight adjustment",calculation_type:"minimum",basis:"subtotal",value:values.minFreight,display_order:60},
  ];
  if (original.some(rule=>!conditions.has(rule.condition ?? ""))) throw new Error("A saved shared condition is unsupported by the shared publication endpoint. Use the reviewed courier workflow or contact the tariff owner; no pricing has changed.");
  const rules: Array<Record<string, unknown>> = [];
  for (const item of defaults) {
    const prior = original.find(rule => rule.code === item.code);
    if (!prior && !item.value.trim()) { if (item.code === "fov" && values.fovMin.trim()) throw new Error("Enter the FOV rate when providing its minimum."); continue; }
    if (!numberOk(item.value)) throw new Error("Enter a non-negative amount for " + item.label + ".");
    const minText = item.code === "fov" ? values.fovMin : item.code === "oda" ? values.odaMin : prior ? prior.minimum_value?.toString() ?? "" : item.minimum ?? "";
    const maxText = prior?.maximum_value?.toString() ?? "";
    if ((minText && !numberOk(minText)) || (maxText && !numberOk(maxText)) || (minText && maxText && Number(minText)>Number(maxText))) throw new Error("Invalid minimum or cap for " + item.label + ".");
    rules.push({ code:item.code, label:prior?.label ?? item.label, calculation_type:prior?.calculation_type ?? item.calculation_type, basis:prior?.basis ?? item.basis, value:Number(item.value), minimum:minText ? Number(minText) : undefined, maximum:maxText ? Number(maxText) : undefined, enabled:prior ? prior.enabled!==0 : true, marker:prior ? prior.marker==="*"?"*":undefined : item.marker, condition:prior ? prior.condition || undefined : item.condition, display_order:prior?.display_order ?? item.display_order });
  }
  const codes = new Set(fixedCodes);
  for (const [index,item] of customRules.entries()) {
    const code = item.code.trim();
    if (!codeOk(code) || codes.has(code) || !item.label.trim() || !kinds.has(item.calculation_type) || !bases.has(item.basis) || !conditions.has(item.condition) || !numberOk(item.value) || (item.minimum !== "" && !numberOk(item.minimum)) || (item.maximum !== "" && !numberOk(item.maximum)) || (item.minimum !== "" && item.maximum !== "" && Number(item.minimum)>Number(item.maximum))) throw new Error("Custom charges need unique codes, valid amounts and ordered minimums/caps.");
    codes.add(code);
    rules.push({ code,label:item.label.trim(),calculation_type:item.calculation_type,value:Number(item.value),basis:item.basis,minimum:item.minimum===""?undefined:Number(item.minimum),maximum:item.maximum===""?undefined:Number(item.maximum),condition:item.condition||undefined,marker:item.marker?"*":undefined,enabled:item.enabled,display_order:item.display_order ?? 100+index });
  }
  if (!rules.length) throw new Error("At least one shared charge rule is required.");
  return { rate_matrices:matrices, charge_rules:rules, minimum_weight_kg:Number(values.minimumWeight), volumetric_divisor:Number(values.divisor), gst_percent:Number(values.gst), oda_minimum_override:override==="" ? null : Number(override) };
}

export function requireVersionAck(value: unknown, clientId: string, status: string, id?: string, accountScope?: string) {
  if (!record(value) || value.ok !== true || !record(value.data) || value.data.client_id !== clientId || value.data.status !== status || typeof value.data.id !== "string" || !value.data.id || (id && value.data.id !== id) || (accountScope && value.data.account_scope !== accountScope)) throw new Error("Pricing service did not confirm the requested change. Refresh and verify the version before retrying.");
}

export async function verifyCurrentPricingHistory(api: Api, clientId: string, expected: PricingVersion[]) {
  const response = await api<{data?: unknown}>("/v1/pricing/versions?client_id="+encodeURIComponent(clientId),{cache:"no-store"});
  if (!Array.isArray(response.data) || response.data.some(row=>!record(row)||row.client_id!==clientId||typeof row.id!=="string"||typeof row.status!=="string")) throw new Error("Current pricing history could not be verified.");
  const fingerprint = (rows: PricingVersion[]) => JSON.stringify(rows.filter(row=>(!row.provider||row.provider==="delhivery")&&(!row.service_level||row.service_level==="b2b")&&(row.status==="active"||row.status==="draft")).map(row=>[row.id,row.status]).sort((a,b)=>a[0].localeCompare(b[0])));
  if (fingerprint(response.data as PricingVersion[])!==fingerprint(expected)) throw new Error("Pricing changed since you loaded it. Reload before publishing.");
}
export function sameRates(a: MatrixRow[], b: MatrixRow[]) {
  if (!matrixIsValid(a) || !matrixIsValid(b) || a.length!==b.length) return false;
  const lane = (r: MatrixRow) => JSON.stringify([r.origin_zone,r.destination_zone]);
  const lookup = new Map(a.map(row=>[lane(row),row.rate_per_kg]));
  return b.every(row=>lookup.get(lane(row))===row.rate_per_kg);
}

export function canonicalRateAccount(value:string) { const trimmed=value.trim();return trimmed==="04"||trimmed==="08"||trimmed.toLowerCase()==="other"?trimmed.toLowerCase():trimmed.toUpperCase().replace(/\s+/g," "); }
