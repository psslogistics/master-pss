"use client";

import { useEffect, useRef, useState } from "react";
import { pssApi } from "@/lib/pss-api";
import { requireVersionAck } from "@/lib/pricing-editor";
import { SourceChargeEvidence, type SourceReview } from "./source-charge-evidence";

const requiredSourceRules = ["docket","fuel","minimum_freight","fm","oda","fov","rov","owner_risk","carrier_risk","rto","green_tax","cod_fee","appointment_delivery","csd_army_mall"];
type Comparison = { name: string; before: { total: number; lines: { code: string; amount: number }[] }; after: { total: number; lines: { code: string; amount: number }[] } };

type Rule = { code: string; label: string; calculation_type: string; basis: string; value: string; minimum: string; maximum: string; condition: string; enabled: boolean };
type Stored = Omit<Rule, "value" | "minimum" | "maximum" | "enabled"> & { value: number; minimum_value?: number | null; maximum_value?: number | null; enabled: number };
const styles = "min-h-11 min-w-0 w-full rounded border border-input bg-background px-2 text-sm";
const asForm = (rule: Stored): Rule => ({ ...rule, value: String(rule.value), minimum: rule.minimum_value == null ? "" : String(rule.minimum_value), maximum: rule.maximum_value == null ? "" : String(rule.maximum_value), condition: rule.condition || "", enabled: rule.enabled !== 0 });
const presets: Record<string, [string, string, string, string]> = {
  docket: ["Docket / LR", "fixed", "freight", "50"],
  fuel: ["Fuel surcharge", "percent", "freight_plus_docket", "10"],
  minimum_freight: ["Minimum freight + docket + fuel", "minimum", "freight_plus_docket", "350"],
  fm: ["FM charge", "per_kg", "chargeable_weight", "1"],
  oda: ["ODA / OPA", "per_kg", "chargeable_weight", "3"],
  fov: ["FOV", "percent", "invoice_value", "0.3"],
  rov: ["ROV", "percent", "invoice_value", "0.3"],
  owner_risk: ["Owner risk", "percent", "invoice_value", "0.1"],
  carrier_risk: ["Carrier risk", "percent", "invoice_value", "0.3"],
  rto: ["RTO charge", "per_kg", "chargeable_weight", "0"],
  green_tax: ["Delhi green tax", "per_kg", "chargeable_weight", "0.5"],
  cod_fee: ["COD / To-pay fee", "fixed", "freight", "100"],
  appointment_delivery: ["Appointment delivery", "per_kg", "chargeable_weight", "3"],
  csd_army_delivery: ["CSD / Army delivery only", "fixed", "freight", "0"],
  mall_delivery: ["Mall delivery only", "fixed", "freight", "0"],
  csd_army_mall: ["CSD / Army / mall delivery", "fixed", "freight", "0"],
};

export function ClientChargeSettings({ clientId, versionId, hasDraft, sourceCards, history, onSaved }: { clientId: string; versionId: string; hasDraft: boolean; sourceCards: Array<{ id: string; account_code: string; updated_at: string; original_filename: string; normalization_status?: string }>; history: Array<{ id: string; status: string; effective_at: string }>; onSaved: () => void }) {
  const [scope, setScope] = useState("");
  const [restoreFrom, setRestoreFrom] = useState("");
  const [useSource, setUseSource] = useState(false);
  const source = sourceCards.find(row => row.account_code === scope && row.normalization_status === "normalized");
  const sourceStamp = source ? JSON.stringify([clientId,scope,source.id,source.updated_at]) : "";
  const [accounts, setAccounts] = useState<Record<string, {charge_rules: Stored[]; gst_percent: number | null; minimum_weight_kg: number | null; volumetric_divisor?: number | null; coloader_warehouse_ids?: string[]}>>({});
  const [weight, setWeight] = useState("");
  const [divisor, setDivisor] = useState("");
  const [coloaderWarehouses, setColoaderWarehouses] = useState<string[]>([]);
  const [pickupWarehouses, setPickupWarehouses] = useState<Array<{ id: string; name: string; city?: string; pincode: string }> | null>(null);
  const [warehouseError, setWarehouseError] = useState("");
  const [reviewState, setSourceReview] = useState<{ stamp: string; review: SourceReview } | null>(null);
  const sourceReview = reviewState?.stamp===sourceStamp ? reviewState.review : null;
  const [reviewApproved, setReviewed] = useState(false);
  const reviewed = Boolean(sourceReview && reviewApproved);
  const [comparisonState, setComparison] = useState<{ token: string; cases: Comparison[]; payload: string; stamp: string } | null>(null);
  const comparison= comparisonState?.stamp===(useSource?sourceStamp:"") ? comparisonState : null;
  const [baseline, setBaseline] = useState<Stored[]>([]);
  const [rules, setRules] = useState<Rule[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [gst, setGst] = useState("");
  const [defaultGst, setDefaultGst] = useState(18);
  const [defaultWeight, setDefaultWeight] = useState(20);
  const [status, setStatus] = useState("");
  const [selected, setSelected] = useState("");
  const [chargeDraft, setChargeDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const operation=useRef(false);
  const [observedSourceStamp,setObservedSourceStamp]=useState(sourceStamp);
  if (observedSourceStamp!==sourceStamp) {
    setObservedSourceStamp(sourceStamp);
    setComparison(null);setReviewed(false);setSourceReview(null);
  }
  const showsColoaderPicker = rules.some(rule => rule.code === "fm" && rule.condition === "coloader_pickup");
  useEffect(() => {
    if (!showsColoaderPicker || !versionId) return;
    let mounted = true;
    void pssApi<{data: {warehouses: NonNullable<typeof pickupWarehouses>}}>("/v1/pricing/versions/" + encodeURIComponent(versionId) + "?include=coloader_warehouses")
      .then(result => { if (mounted) { setPickupWarehouses(result.data.warehouses); setWarehouseError(""); } })
      .catch(() => { if (mounted) setWarehouseError("Could not load saved pickup warehouses. Reopen this courier to retry."); });
    return () => { mounted = false; };
  }, [showsColoaderPicker, versionId, scope]);

  useEffect(() => {
    if (!versionId) return;
    let mounted = true;
    void pssApi<{ data: { version: { id?: string; client_id?: string; status?: string; gst_percent?: number; minimum_weight_kg?: number }; courier_charge_overrides: typeof accounts; default_client_charge_rules: Stored[] } }>("/v1/pricing/versions/" + encodeURIComponent(versionId),{cache:"no-store"}).then(result => {
      if (!mounted) return;
      if (result.data?.version?.id!==versionId || result.data.version.client_id!==clientId || result.data.version.status!=="active" || !result.data.courier_charge_overrides || !Array.isArray(result.data.default_client_charge_rules)) { setStatus("Courier pricing is not available on the pricing server yet."); return; }
      setDefaultGst(result.data.version.gst_percent ?? 18);
      setDefaultWeight(result.data.version.minimum_weight_kg ?? 20);
      setAccounts(result.data.courier_charge_overrides);
      setBaseline(result.data.default_client_charge_rules ?? []);
      setLoaded(true);
    }).catch(() => { if (mounted) setStatus("Could not load current charges. Refresh before editing."); });
    return () => { mounted = false; };
  }, [versionId,clientId]);

  const selectScope = (value: string) => {
    const existing = accounts[value];
    setScope(value); setColoaderWarehouses(existing?.coloader_warehouse_ids ?? []); setWarehouseError(""); setPickupWarehouses(null); setRestoreFrom(""); setUseSource(false); setSourceReview(null); setReviewed(false); setComparison(null); setDivisor(existing?.volumetric_divisor == null ? "" : String(existing.volumetric_divisor));
    setRules(existing?.charge_rules.map(asForm) ?? []);
    setGst(existing?.gst_percent == null ? "" : String(existing.gst_percent));
    setWeight(existing?.minimum_weight_kg == null ? "" : String(existing.minimum_weight_kg));
    setSelected(""); setChargeDraft(""); setStatus(""); setDirty(false);
  };
  const update = (index: number, values: Partial<Rule>) => { setRules(current => current.map((rule, i) => i === index ? { ...rule, ...values } : rule)); setComparison(null); setDirty(true); };
  const add = () => {
    if (!selected) return;
    const original = baseline.find(rule => rule.code === selected);
    const [label, calculation_type, basis, value] = presets[selected] ?? ["", "fixed", "freight", "0"];
    const rule = original ? asForm(original) : { code: selected === "__custom" ? "" : selected, label, calculation_type, basis, value, minimum: "", maximum: "", condition: selected === "green_tax" ? "delivery_delhi" : selected === "cod_fee" ? "cod_or_to_pay" : selected === "appointment_delivery" || selected === "csd_army_mall" ? selected : selected === "csd_army_delivery" ? "csd_army_only" : selected === "mall_delivery" ? "mall_only" : "", enabled: true };
    // A source-card review must not seed a new rule with illustrative prices.
    // Enter the source amount or explicitly set zero and disable the service.
    const nextRule = useSource ? { ...rule, value: "", minimum:"", maximum:"" } : rule;
    setRules(current => [...current, nextRule]); setDirty(true); setComparison(null); setReviewed(false); setSelected("");
  };

  const reviewDraft = () => {
    if (!scope || !chargeDraft.trim()) return;
    try {
      const candidate = JSON.parse(chargeDraft) as { account_scope?: unknown; gst_percent?: unknown; minimum_weight_kg?: unknown; volumetric_divisor?: unknown; charge_rules?: unknown };
      if (candidate.account_scope !== scope || !Array.isArray(candidate.charge_rules) || !candidate.charge_rules.length || candidate.charge_rules.length > 60) throw new Error();
      const kinds = new Set(["fixed", "percent", "per_kg", "minimum", "maximum"]);
      const bases = new Set(["freight", "freight_plus_docket", "invoice_value", "chargeable_weight", "subtotal"]);
      const conditions = new Set(["", "oda_or_opa", "oda_pickup_only", "oda_destination_only", "rto", "cod_or_to_pay", "cod_only", "to_pay_only", "delivery_delhi", "appointment_delivery", "csd_army_mall", "csd_army_only", "mall_only", "coloader_pickup", "all_coloader_pickups"]);
      const seen = new Set<string>();
      const numeric = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
      const next = candidate.charge_rules.map((item): Rule => {
        if (!item || typeof item !== "object") throw new Error();
        const { code, label, calculation_type, basis, enabled, value, minimum, maximum } = item;
        const condition = item.condition ?? "";
        if (typeof code !== "string" || !/^[a-z][a-z0-9_]{1,47}$/.test(code) || seen.has(code) || typeof label !== "string" || !label.trim() || !kinds.has(calculation_type) || !bases.has(basis) || !conditions.has(condition) || (condition === "all_coloader_pickups" && code !== "fm") || typeof enabled !== "boolean" || !numeric(value) || (minimum != null && !numeric(minimum)) || (maximum != null && !numeric(maximum))) throw new Error();
        seen.add(code);
        return { code, label, calculation_type, basis, condition, enabled, value: String(value), minimum: minimum == null ? "" : String(minimum), maximum: maximum == null ? "" : String(maximum) };
      });
      if (candidate.gst_percent != null && (!numeric(candidate.gst_percent) || Number(candidate.gst_percent) > 100)) throw new Error();
      if (candidate.minimum_weight_kg != null && (!numeric(candidate.minimum_weight_kg) || Number(candidate.minimum_weight_kg) <= 0)) throw new Error();
      if (candidate.volumetric_divisor != null && (!numeric(candidate.volumetric_divisor) || Number(candidate.volumetric_divisor) < 1 || Number(candidate.volumetric_divisor) > 1000000)) throw new Error();
      setRules(next);
      if (candidate.gst_percent !== undefined) setGst(candidate.gst_percent == null ? "" : String(candidate.gst_percent));
      if (candidate.minimum_weight_kg !== undefined) setWeight(candidate.minimum_weight_kg == null ? "" : String(candidate.minimum_weight_kg));
      if (candidate.volumetric_divisor != null) setDivisor(String(candidate.volumetric_divisor));
      setUseSource(false); setComparison(null); setDirty(true);
      setStatus("Draft loaded into the form. Review it before saving. Nothing has been published.");
    } catch { setStatus("Could not load this draft. Check that its courier account matches and every rule is valid."); }
  };

  const loadSourceReview = async () => {
    if (!source || !scope || operation.current) return;
    operation.current=true; setSaving(true); setStatus(""); setSourceReview(null); setReviewed(false); setComparison(null);
    try {
      const search = new URLSearchParams({ reviewCardId: source.id, clientId, account: scope });
      const response = await fetch("/api/admin/rate-cards?" + search.toString(), { cache: "no-store" });
      const result = await response.json() as { review?: SourceReview; updated_at?: string; error?: string };
      if (!response.ok || !result.review || result.updated_at !== source.updated_at) throw new Error(result.error ?? "The source changed. Reload before reviewing.");
      setSourceReview({stamp:sourceStamp,review:result.review});
    } catch (error) { setStatus(error instanceof Error ? error.message : "Unable to open the source workbook."); }
    finally { operation.current=false; setSaving(false); }
  };
  const missingTerms = requiredSourceRules.filter(code => !rules.some(rule => rule.code === code));
  const activeTerms = accounts[scope]?.charge_rules ?? [];
  const setWorkbookInputs = () => {
    if (!sourceReview) return;
    const draftScalar = (key: string, unit: string, allowZero=false) => {
      if (sourceReview.missing.includes(key)) return null;
      const terms=sourceReview.terms.filter(term=>term.key===key);
      if (!terms.length || terms.some(term=>!term.extracted || term.extracted.unit!==unit || !Number.isFinite(term.extracted.amount) || term.extracted.minimum!==undefined)) return null;
      const figures=[...new Set(terms.map(term=>term.extracted!.amount))];
      return figures.length===1 && (allowZero ? figures[0]>=0 : figures[0]>0) ? String(figures[0]) : null;
    };
    const w = draftScalar("minimum_weight", "kg"); const d = draftScalar("divisor", "divisor");
    const tax = draftScalar("gst", "percent", true);
    if (w !== null) setWeight(w);
    if (d !== null) setDivisor(d);
    if (tax !== null && Number(tax)<=100) setGst(tax);
    setReviewed(false); setComparison(null); setDirty(true);
    setStatus(w !== null || d !== null || tax !== null && Number(tax)<=100 ? "Workbook weight, divisor and explicit GST copied where unambiguous, as draft only. Confirm the customer contract." : "No unambiguous weight, divisor or explicit GST found. Enter approved values manually.");
  };
  const save = async (previewOnly = false) => {
    if (!loaded || !dirty || saving || operation.current || !versionId || (!accounts[scope] && !(useSource && source)) || hasDraft) return;
    const good = (value: string) => value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;
    if (rules.some(rule => !/^[a-z][a-z0-9_]{1,47}$/.test(rule.code.trim()) || !rule.label.trim() || !good(rule.value) || (rule.minimum !== "" && !good(rule.minimum)) || (rule.maximum !== "" && !good(rule.maximum)) || (rule.minimum !== "" && rule.maximum !== "" && Number(rule.minimum) > Number(rule.maximum))) || new Set(rules.map(rule => rule.code.trim())).size !== rules.length) {
      setStatus("Use unique charge codes, labels, and valid non-negative amounts. Check minimums and caps."); return;
    }
    if (gst.trim() && (!good(gst) || Number(gst) > 100)) { setStatus("GST must be between 0 and 100 percent."); return; }
    if (weight.trim() && (!good(weight) || Number(weight) <= 0)) { setStatus("Minimum chargeable weight must be positive."); return; }
    if (divisor.trim() && (!good(divisor) || Number(divisor) < 1 || Number(divisor) > 1000000)) { setStatus("The volumetric divisor must be positive and at most 1,000,000."); return; }
    if (useSource && (!source || !sourceReview || !reviewed || missingTerms.length || !gst.trim() || !weight.trim() || !divisor.trim())) { setStatus("Review the workbook and explicitly enter each required charge, GST, minimum weight and divisor. Add and disable any charge that does not apply."); return; }
    const overrides = rules.map(rule => ({ ...rule, code: rule.code.trim(), label: rule.label.trim(), value: Number(rule.value), minimum: rule.minimum === "" ? null : Number(rule.minimum), maximum: rule.maximum === "" ? null : Number(rule.maximum), condition: rule.code === "minimum_freight" ? null : rule.condition || null }));
    operation.current=true; setSaving(true); setStatus("");
    try {
      const coloaderIds = showsColoaderPicker ? coloaderWarehouses.slice().sort() : [];
      if (rules.some(rule => rule.enabled && rule.condition === "coloader_pickup") && !coloaderIds.length) { setStatus("Select at least one saved coloader pickup warehouse before enabling this fee."); return; }
      const payload = { coloader_warehouse_ids: coloaderIds, client_id: clientId, account_scope: scope, overrides, gst_percent: gst.trim() ? Number(gst) : null, minimum_weight_kg: weight.trim() ? Number(weight) : null, ...(divisor.trim() ? { volumetric_divisor: Number(divisor) } : {}), ...(useSource && source ? { source_rate_card: { id: source.id, updated_at: source.updated_at } } : {}) };
      const fingerprint = JSON.stringify(payload);
      const path = "/v1/pricing/versions/" + encodeURIComponent(versionId) + "/client-charges";
      if (previewOnly) {
        const result = await pssApi<{ data: { token: string; cases: Comparison[] } }>(path, { method: "POST", body: JSON.stringify({ ...payload, preview_only: true }) });
        if (!result.data || typeof result.data.token!=="string" || !result.data.token || !Array.isArray(result.data.cases) || !result.data.cases.length || result.data.cases.some(row=>!row.name||!Number.isFinite(row.before?.total)||!Number.isFinite(row.after?.total)||!Array.isArray(row.before.lines)||!Array.isArray(row.after.lines)||[...row.before.lines,...row.after.lines].some(line=>!line||typeof line.code!=="string"||!Number.isFinite(line.amount)))) throw Error("The comparison service did not return verified cases.");
        setComparison({ ...result.data, payload: fingerprint, stamp: useSource?sourceStamp:"" }); setStatus("Comparison calculated without changing active pricing."); return;
      }
      if (!comparison || fingerprint !== comparison.payload) { setComparison(null); setStatus("Run the comparison on these exact terms before publishing."); return; }
      const result = await pssApi<unknown>(path, { method: "POST", body: JSON.stringify({ ...payload, review_token: comparison.token }) });
      requireVersionAck(result,clientId,"active",undefined,scope);
      setDirty(false); onSaved();
    } catch (error) { setStatus(error instanceof Error ? error.message : "Could not save charges. Refresh before retrying."); }
    finally { operation.current=false; setSaving(false); }
  };

  const restore = async () => {
    if (!restoreFrom || !scope || !accounts[scope] || dirty || saving || operation.current || hasDraft) return;
    if (!window.confirm("Restore the selected historic rates for " + scope + " for future quotes only? Other couriers and existing invoices will not change.")) return;
    operation.current=true; setSaving(true); setStatus("");
    try {
      const result = await pssApi<unknown>("/v1/pricing/versions/" + encodeURIComponent(versionId) + "/restore-courier", {
        method: "POST", body: JSON.stringify({ client_id: clientId, account_scope: scope, restore_version_id: restoreFrom }),
      });
      requireVersionAck(result,clientId,"active",undefined,scope);
      onSaved();
    } catch (error) { setStatus(error instanceof Error ? error.message : "Could not restore this courier."); }
    finally { operation.current=false; setSaving(false); }
  };
  const scopes = [...new Set([...Object.keys(accounts), ...sourceCards.filter(card => card.account_code !== "other" && card.normalization_status === "normalized").map(card => card.account_code)])];
  const options = [...new Set([...Object.keys(presets), ...baseline.map(rule => rule.code)])].filter(code => !rules.some(rule => rule.code === code));
  return <section className="master-pricing-workspace min-w-0 space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4">
    <header><h2 className="text-sm font-semibold">Courier account pricing</h2><p className="text-xs text-muted-foreground">Set charges for one Delhivery B2B courier account at a time. Changes apply only to future quotes and bookings for that account and client. Lane rates can only be replaced from an uploaded rate card.</p></header>
    {!versionId && <p className="text-xs text-muted-foreground">Select a client with an active pricing version.</p>}
    {hasDraft && <p className="text-xs text-muted-foreground">Publish or resolve this client’s existing pricing draft before saving charge overrides.</p>}
    <label className="block text-xs">Courier account<select className={styles} value={scope} disabled={!loaded || saving} onChange={event => { if (!dirty || window.confirm("Discard unsaved edits to this courier?")) selectScope(event.target.value); }}><option value="">Select a courier account</option>{scopes.map(account => <option key={account} value={account}>{account}</option>)}</select></label>
    {loaded && !scopes.length && <p className="text-xs text-muted-foreground">Upload an account-specific rate card first.</p>}
    <fieldset disabled={!loaded || !scope || saving || hasDraft} className="space-y-3 disabled:opacity-70">
      <div className="grid gap-3 sm:grid-cols-2"><label className="min-w-0 text-sm">GST %<input type="number" min="0" max="100" step="0.01" placeholder={"Default: " + defaultGst} className={styles} value={gst} onChange={event => { setGst(event.target.value); setDirty(true); setComparison(null); }} /></label>
      <label className="min-w-0 text-sm">Minimum chargeable kg<input type="number" min="0.01" step="0.01" placeholder={"Default: " + defaultWeight} className={styles} value={weight} onChange={event => { setWeight(event.target.value); setDirty(true); setComparison(null); }} /></label></div>
      <label className="block text-xs">Volumetric divisor<input type="number" min="1" max="1000000" step="any" placeholder="Existing value if left blank" className={styles} value={divisor} onChange={event => { setDivisor(event.target.value); setDirty(true); setComparison(null); }} /></label>
      <details className="rounded border border-border p-2"><summary className="cursor-pointer text-xs font-medium">Paste charge draft for review</summary><label className="mt-2 block text-xs">Charge draft JSON<textarea rows={4} className="w-full rounded border border-input bg-background p-2" value={chargeDraft} onChange={event => setChargeDraft(event.target.value)} /></label><button type="button" className="mt-1 rounded border border-input px-2 py-1 text-xs" disabled={!chargeDraft.trim()} onClick={reviewDraft}>Load draft for review</button></details>
      <div className="flex flex-col gap-2 sm:flex-row"><select aria-label="Charge to override" className={styles} value={selected} onChange={event => setSelected(event.target.value)}><option value="">Choose a charge</option>{options.map(code => <option key={code} value={code}>{presets[code]?.[0] ?? baseline.find(rule => rule.code === code)?.label ?? code}</option>)}<option value="__custom">New custom charge</option></select><button type="button" disabled={!selected} onClick={add} className="min-h-11 shrink-0 rounded border border-input px-3 text-sm">Add override</button></div>
      {rules.map((rule, i) => <div key={i} className="grid min-w-0 gap-3 rounded border border-border p-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-xs">Code<input className={styles} value={rule.code} onChange={event => update(i, { code: event.target.value })} /></label>
        <label className="text-xs">Label<input className={styles} value={rule.label} onChange={event => update(i, { label: event.target.value })} /></label>
        <label className="text-xs">Type<select value={rule.calculation_type} className={styles} onChange={event => update(i, { calculation_type: event.target.value })}>{[["fixed","Fixed rupees"],["per_kg","Rupees per kg"],["percent","Percentage"],["minimum","Minimum adjustment"],["maximum","Capped charge"]].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="text-xs">Basis<select value={rule.basis} className={styles} onChange={event => update(i, { basis: event.target.value })}>{[["freight","Freight"],["freight_plus_docket","Freight + docket"],["invoice_value","Declared value"],["chargeable_weight","Chargeable weight"],["subtotal","Running subtotal"]].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        {(rule.code === "minimum_freight" ? (["value"] as const) : (["value","minimum","maximum"] as const)).map(key => <label className="text-xs capitalize" key={key}>{key}<input type="number" min="0" step="any" className={styles} value={rule[key]} onChange={event => update(i, { [key]: event.target.value })} /></label>)}
        <label className="text-xs">When to apply<select disabled={["rto","minimum_freight"].includes(rule.code)} className={styles} value={rule.condition || (rule.code === "oda" ? "oda_or_opa" : "")} onChange={event => update(i, { condition: event.target.value })}>{rule.code === "oda" ? <><option value="oda_or_opa">Pickup or destination ODA (legacy)</option><option value="oda_pickup_only">Pickup ODA only</option><option value="oda_destination_only">Destination ODA only</option></> : <><option value="">Always</option><option value="oda_or_opa">ODA / OPA</option>{rule.code === "fm" && <><option value="coloader_pickup">Mapped coloader pickup only</option><option value="all_coloader_pickups">All pickup locations (exclude RTO)</option></>}<option value="rto">Returns</option><option value="cod_or_to_pay">COD / To-pay</option><option value="cod_only">COD only</option><option value="to_pay_only">To Pay only</option><option value="delivery_delhi">Destination Delhi</option><option value="appointment_delivery">Appointment delivery</option><option value="csd_army_mall">CSD / Army / mall delivery</option>{rule.code === "csd_army_delivery" && <option value="csd_army_only">CSD / Army only</option>}{rule.code === "mall_delivery" && <option value="mall_only">Mall only</option>}</>}</select></label>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={rule.enabled} onChange={event => update(i, { enabled: event.target.checked })} />Enabled</label>
        <button type="button" onClick={() => { setRules(current => current.filter((_, index) => i !== index)); setDirty(true); setComparison(null); }} className="min-h-11 text-left text-sm underline">Remove override (use default)</button>
      </div>)}
      {scope && rules.some(rule=>rule.code==="fm"&&rule.enabled&&rule.condition==="all_coloader_pickups") && <p className="rounded border p-2 text-xs">First mile applies to all existing and future pickup locations for this courier account, including manually entered addresses. Return shipments are excluded.</p>}
      {scope && showsColoaderPicker && <div className="space-y-1 rounded border border-border p-2 text-xs">
        <p className="font-medium">Coloader pickup warehouses</p>
        <p>Select only locations your team has confirmed as coloader pickups. Other locations will not get this fee.</p>
        {warehouseError ? <p role="alert">{warehouseError}</p> : pickupWarehouses === null ? <p>Loading saved pickup warehouses…</p> : pickupWarehouses.length === 0 ? <p>No saved Delhivery pickup warehouses for this client.</p> :
          <div className="max-h-36 overflow-y-auto">{pickupWarehouses.map(warehouse => <label className="flex gap-2 py-1" key={warehouse.id}><input type="checkbox" checked={coloaderWarehouses.includes(warehouse.id)} onChange={event => { const checked = event.target.checked; setColoaderWarehouses(existing => checked ? [...existing, warehouse.id] : existing.filter(id => id !== warehouse.id)); setDirty(true); setComparison(null); }} />{warehouse.name} · {[warehouse.city, warehouse.pincode].filter(Boolean).join(" ")}</label>)}</div>}
        {pickupWarehouses && coloaderWarehouses.filter(id => !pickupWarehouses.some(w => w.id === id)).map(id => <label key={id} className="flex gap-2"><input type="checkbox" checked onChange={() => { setColoaderWarehouses(existing => existing.filter(item => item !== id)); setComparison(null); setDirty(true); }} />Saved location is no longer eligible; deselect to remove ({id}).</label>)}
      </div>}
      {scope && !accounts[scope] && <p className="text-xs">This account currently has no exact matrix in this version. Review the source to add one.</p>}
      {source && <label className="flex gap-2 text-xs"><input type="checkbox" checked={useSource} onChange={event => { setUseSource(event.target.checked); setReviewed(false); setComparison(null); setDirty(true); }} /> Publish the lanes from {source.original_filename} together with these charges</label>}
      {useSource && <div className="space-y-2 rounded border border-border p-3 text-xs">
        <button type="button" className="underline" onClick={() => void loadSourceReview()}>Open workbook charge evidence</button>
        {sourceReview && <><SourceChargeEvidence review={sourceReview} />
          <button type="button" className="underline" onClick={setWorkbookInputs}>Use unambiguous weight, divisor and GST as draft inputs</button>
          <details><summary className="cursor-pointer">Compare against the published charge configuration</summary><div role="region" aria-label="Published configuration and workbook comparison" tabIndex={0} className="max-h-64 overflow-auto"><table className="w-full text-left"><thead><tr><th>Charge</th><th>Published configuration</th><th>Workbook sources</th></tr></thead><tbody>
            {requiredSourceRules.map(code => { const explicit = activeTerms.find(item => item.code === code); const live = explicit ?? baseline.find(item => item.code === code); const keys = ({ minimum_freight: ["shipment_minimum"], cod_fee: ["cod","to_pay","cheque_handling","combined_to_pay_cod"], csd_army_mall: ["csd_army_delivery","mall_delivery","combined_csd_army_mall"], owner_risk: ["owner_risk","unconfirmed_risk"], carrier_risk: ["carrier_risk","unconfirmed_risk"], oda: ["oda","oda_eligibility","oda_exemptions"] } as Record<string,string[]>)[code] ?? [code];
              const evidence = sourceReview.terms.filter(item => keys.includes(item.key));
              return <tr key={code} className="border-t"><th scope="row">{code}</th><td>{live ? (explicit ? "Courier: " : "Client baseline: ") + (live.enabled ? [String(live.value), live.calculation_type, live.basis, live.minimum_value == null ? "" : "min " + live.minimum_value, live.condition ?? ""].filter(Boolean).join(" / ") : "disabled") : "No stored rule shown; check quote"}</td><td>{evidence.map((term,i) => <span className="block" key={i}>{term.sheet}!{term.extracted?.amountCell ?? term.cells[0]?.cell}{term.extracted ? " = " + term.extracted.amount + " " + term.extracted.unit : " (review raw row)"}</span>)}</td></tr>;
            })}
          </tbody></table></div></details><label className="flex gap-2"><input type="checkbox" checked={reviewed} onChange={event => { setReviewed(event.target.checked); setComparison(null); }} />I reviewed the source, each client-facing rule and any excluded or unsupported source term.</label></>}
        {missingTerms.length > 0 && <p>Explicit decisions required (add and disable if not applicable): {missingTerms.join(", ")}.</p>}
      </div>}
      <button type="button" disabled={!dirty || (useSource && (!reviewed || missingTerms.length > 0))} className="rounded border px-3 py-1 disabled:opacity-50" onClick={() => void save(true)}>Compare active vs. draft quotes</button>
        {comparison && <ul className="space-y-1">{comparison.cases.map(row => <li key={row.name}><details><summary className="cursor-pointer">{row.name}: ₹{row.before.total.toFixed(2)} → ₹{row.after.total.toFixed(2)}</summary><div>Active: {row.before.lines.map(line => line.code + " ₹" + line.amount.toFixed(2)).join(" · ")}</div><div>Draft: {row.after.lines.map(line => line.code + " ₹" + line.amount.toFixed(2)).join(" · ")}</div></details></li>)}</ul>}
      <button type="button" disabled={!dirty || !comparison || (useSource && (!reviewed || missingTerms.length > 0))} onClick={() => void save()} className="min-h-11 rounded bg-primary px-3 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? "Saving…" : useSource ? "Publish reviewed lanes and charges" : "Save pricing for this courier"}</button>
    </fieldset>
    {scope && accounts[scope] && history.some(item => item.status === "retired") && <details className="border rounded p-2 text-xs"><summary className="cursor-pointer">Restore a previous tariff for this courier</summary>
      <p className="my-2">Only exact historical courier rates can be restored. If shared terms changed, prepare a reviewed draft instead.</p>
      <label>Retired version<select className={styles} value={restoreFrom} onChange={event => setRestoreFrom(event.target.value)}><option value="">Choose retired version</option>{history.filter(item => item.status === "retired").map(item => <option key={item.id} value={item.id}>{new Date(item.effective_at).toLocaleString("en-IN")} / {item.id.slice(0,8)}</option>)}</select></label>
      <button type="button" className="mt-1 rounded border px-2 py-1 disabled:opacity-50" disabled={!restoreFrom || dirty || saving || hasDraft} onClick={() => void restore()}>Restore only this courier</button>
    </details>}
    {status && <p role="status" className="text-sm">{status}</p>}
  </section>;
}
