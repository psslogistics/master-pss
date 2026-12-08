"use client";

import { useEffect, useState } from "react";
import { pssApi } from "@/lib/pss-api";

type Rule = { code: string; label: string; calculation_type: string; basis: string; value: string; minimum: string; maximum: string; condition: string; enabled: boolean };
type Stored = Omit<Rule, "value" | "minimum" | "maximum" | "enabled"> & { value: number; minimum_value?: number | null; maximum_value?: number | null; enabled: number };
const styles = "h-9 w-full rounded border border-input bg-background px-2";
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
  csd_army_mall: ["CSD / Army / mall delivery", "fixed", "freight", "0"],
};

export function ClientChargeSettings({ clientId, versionId, hasDraft, sourceCards, onSaved }: { clientId: string; versionId: string; hasDraft: boolean; sourceCards: Array<{ id: string; account_code: string; updated_at: string; original_filename: string; normalization_status?: string }>; onSaved: () => void }) {
  const [scope, setScope] = useState("");
  const [useSource, setUseSource] = useState(false);
  const source = sourceCards.find(row => row.account_code === scope && row.normalization_status === "normalized");
  const [accounts, setAccounts] = useState<Record<string, {charge_rules: Stored[]; gst_percent: number | null; minimum_weight_kg: number | null}>>({});
  const [weight, setWeight] = useState("");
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

  useEffect(() => {
    if (!versionId) return;
    let mounted = true;
    void pssApi<{ data: { version: { gst_percent?: number; minimum_weight_kg?: number }; courier_charge_overrides: typeof accounts; default_client_charge_rules: Stored[] } }>("/v1/pricing/versions/" + encodeURIComponent(versionId)).then(result => {
      if (!mounted) return;
      if (!result.data.courier_charge_overrides) { setStatus("Courier pricing is not available on the pricing server yet."); return; }
      setDefaultGst(result.data.version.gst_percent ?? 18);
      setDefaultWeight(result.data.version.minimum_weight_kg ?? 20);
      setAccounts(result.data.courier_charge_overrides);
      setBaseline(result.data.default_client_charge_rules ?? []);
      setLoaded(true);
    }).catch(() => { if (mounted) setStatus("Could not load current charges. Refresh before editing."); });
    return () => { mounted = false; };
  }, [versionId]);

  const selectScope = (value: string) => {
    const existing = accounts[value];
    setScope(value); setUseSource(false);
    setRules(existing?.charge_rules.map(asForm) ?? []);
    setGst(existing?.gst_percent == null ? "" : String(existing.gst_percent));
    setWeight(existing?.minimum_weight_kg == null ? "" : String(existing.minimum_weight_kg));
    setSelected(""); setChargeDraft(""); setStatus(""); setDirty(false);
  };
  const update = (index: number, values: Partial<Rule>) => { setRules(current => current.map((rule, i) => i === index ? { ...rule, ...values } : rule)); setDirty(true); };
  const add = () => {
    if (!selected) return;
    const original = baseline.find(rule => rule.code === selected);
    const [label, calculation_type, basis, value] = presets[selected] ?? ["", "fixed", "freight", "0"];
    const rule = original ? asForm(original) : { code: selected === "__custom" ? "" : selected, label, calculation_type, basis, value, minimum: "", maximum: "", condition: selected === "green_tax" ? "delivery_delhi" : selected === "cod_fee" ? "cod_or_to_pay" : selected === "appointment_delivery" || selected === "csd_army_mall" ? selected : "", enabled: true };
    setRules(current => [...current, rule]); setDirty(true); setSelected("");
  };

  const reviewDraft = () => {
    if (!scope || !chargeDraft.trim()) return;
    try {
      const candidate = JSON.parse(chargeDraft) as { account_scope?: unknown; gst_percent?: unknown; minimum_weight_kg?: unknown; charge_rules?: unknown };
      if (candidate.account_scope !== scope || !Array.isArray(candidate.charge_rules) || !candidate.charge_rules.length || candidate.charge_rules.length > 60) throw new Error();
      const kinds = new Set(["fixed", "percent", "per_kg", "minimum", "maximum"]);
      const bases = new Set(["freight", "freight_plus_docket", "invoice_value", "chargeable_weight", "subtotal"]);
      const conditions = new Set(["", "oda_or_opa", "rto", "cod_or_to_pay", "cod_only", "delivery_delhi", "appointment_delivery", "csd_army_mall"]);
      const seen = new Set<string>();
      const numeric = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
      const next = candidate.charge_rules.map((item): Rule => {
        if (!item || typeof item !== "object") throw new Error();
        const { code, label, calculation_type, basis, enabled, value, minimum, maximum } = item;
        const condition = item.condition ?? "";
        if (typeof code !== "string" || !/^[a-z][a-z0-9_]{1,47}$/.test(code) || seen.has(code) || typeof label !== "string" || !label.trim() || !kinds.has(calculation_type) || !bases.has(basis) || !conditions.has(condition) || typeof enabled !== "boolean" || !numeric(value) || (minimum != null && !numeric(minimum)) || (maximum != null && !numeric(maximum))) throw new Error();
        seen.add(code);
        return { code, label, calculation_type, basis, condition, enabled, value: String(value), minimum: minimum == null ? "" : String(minimum), maximum: maximum == null ? "" : String(maximum) };
      });
      if (candidate.gst_percent != null && (!numeric(candidate.gst_percent) || Number(candidate.gst_percent) > 100)) throw new Error();
      if (candidate.minimum_weight_kg != null && (!numeric(candidate.minimum_weight_kg) || Number(candidate.minimum_weight_kg) <= 0)) throw new Error();
      setRules(next); setGst(candidate.gst_percent == null ? "" : String(candidate.gst_percent)); setWeight(candidate.minimum_weight_kg == null ? "" : String(candidate.minimum_weight_kg)); setUseSource(false); setDirty(true);
      setStatus("Draft loaded into the form. Review it before saving. Nothing has been published.");
    } catch { setStatus("Could not load this draft. Check that its courier account matches and every rule is valid."); }
  };

  const save = async () => {
    if (!loaded || !dirty || saving || !versionId || !accounts[scope] || hasDraft) return;
    const good = (value: string) => value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0;
    if (rules.some(rule => !/^[a-z][a-z0-9_]{1,47}$/.test(rule.code.trim()) || !rule.label.trim() || !good(rule.value) || (rule.minimum !== "" && !good(rule.minimum)) || (rule.maximum !== "" && !good(rule.maximum)) || (rule.minimum !== "" && rule.maximum !== "" && Number(rule.minimum) > Number(rule.maximum))) || new Set(rules.map(rule => rule.code.trim())).size !== rules.length) {
      setStatus("Use unique charge codes, labels, and valid non-negative amounts. Check minimums and caps."); return;
    }
    if (gst.trim() && (!good(gst) || Number(gst) > 100)) { setStatus("GST must be between 0 and 100 percent."); return; }
    if (weight.trim() && (!good(weight) || Number(weight) <= 0)) { setStatus("Minimum chargeable weight must be positive."); return; }
    const overrides = rules.map(rule => ({ ...rule, code: rule.code.trim(), label: rule.label.trim(), value: Number(rule.value), minimum: rule.minimum === "" ? null : Number(rule.minimum), maximum: rule.maximum === "" ? null : Number(rule.maximum), condition: rule.code === "minimum_freight" ? null : rule.condition || null }));
    setSaving(true); setStatus("");
    try {
      await pssApi("/v1/pricing/versions/" + encodeURIComponent(versionId) + "/client-charges", { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ client_id: clientId, account_scope: scope, overrides, gst_percent: gst.trim() ? Number(gst) : null, minimum_weight_kg: weight.trim() ? Number(weight) : null, ...(useSource && source ? { source_rate_card: { id: source.id, updated_at: source.updated_at } } : {}) }) });
      setDirty(false); onSaved();
    } catch (error) { setStatus(error instanceof Error ? error.message : "Could not save charges. Refresh before retrying."); }
    finally { setSaving(false); }
  };

  const options = [...new Set([...Object.keys(presets), ...baseline.map(rule => rule.code)])].filter(code => !rules.some(rule => rule.code === code));
  return <section className="space-y-3 rounded-xl border border-border bg-card p-4">
    <header><h2 className="text-sm font-semibold">Courier account pricing</h2><p className="text-xs text-muted-foreground">Set charges for one Delhivery B2B courier account at a time. Changes apply only to future quotes and bookings for that account and client. Lane rates can only be replaced from an uploaded rate card.</p></header>
    {!versionId && <p className="text-xs text-muted-foreground">Select a client with an active pricing version.</p>}
    {hasDraft && <p className="text-xs text-muted-foreground">Publish or resolve this client’s existing pricing draft before saving charge overrides.</p>}
    <label className="block text-xs">Courier account<select className={styles} value={scope} disabled={!loaded || saving} onChange={event => { if (!dirty || window.confirm("Discard unsaved edits to this courier?")) selectScope(event.target.value); }}><option value="">Select a courier account</option>{Object.keys(accounts).map(account => <option key={account} value={account}>{account}</option>)}</select></label>
    {loaded && !Object.keys(accounts).length && <p className="text-xs text-muted-foreground">Publish an account-specific lane card before setting its charges.</p>}
    <fieldset disabled={!loaded || !scope || saving || hasDraft} className="space-y-3 disabled:opacity-70">
      <div className="flex gap-3"><label className="text-xs">GST %<input type="number" min="0" max="100" step="0.01" placeholder={"Default: " + defaultGst} className={styles} value={gst} onChange={event => { setGst(event.target.value); setDirty(true); }} /></label>
      <label className="text-xs">Minimum chargeable kg<input type="number" min="0.01" step="0.01" placeholder={"Default: " + defaultWeight} className={styles} value={weight} onChange={event => { setWeight(event.target.value); setDirty(true); }} /></label></div>
      <details className="rounded border border-border p-2"><summary className="cursor-pointer text-xs font-medium">Paste charge draft for review</summary><label className="mt-2 block text-xs">Charge draft JSON<textarea rows={4} className="w-full rounded border border-input bg-background p-2" value={chargeDraft} onChange={event => setChargeDraft(event.target.value)} /></label><button type="button" className="mt-1 rounded border border-input px-2 py-1 text-xs" disabled={!chargeDraft.trim()} onClick={reviewDraft}>Load draft for review</button></details>
      <div className="flex gap-2"><select aria-label="Charge to override" className={styles} value={selected} onChange={event => setSelected(event.target.value)}><option value="">Choose a charge</option>{options.map(code => <option key={code} value={code}>{presets[code]?.[0] ?? baseline.find(rule => rule.code === code)?.label ?? code}</option>)}<option value="__custom">New custom charge</option></select><button type="button" disabled={!selected} onClick={add} className="shrink-0 rounded border border-input px-3 text-sm">Add override</button></div>
      {rules.map((rule, i) => <div key={i} className="grid gap-2 rounded border border-border p-2 sm:grid-cols-3">
        <label className="text-xs">Code<input className={styles} value={rule.code} onChange={event => update(i, { code: event.target.value })} /></label>
        <label className="text-xs">Label<input className={styles} value={rule.label} onChange={event => update(i, { label: event.target.value })} /></label>
        <label className="text-xs">Type<select value={rule.calculation_type} className={styles} onChange={event => update(i, { calculation_type: event.target.value })}>{[["fixed","Fixed rupees"],["per_kg","Rupees per kg"],["percent","Percentage"],["minimum","Minimum adjustment"],["maximum","Capped charge"]].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="text-xs">Basis<select value={rule.basis} className={styles} onChange={event => update(i, { basis: event.target.value })}>{[["freight","Freight"],["freight_plus_docket","Freight + docket"],["invoice_value","Declared value"],["chargeable_weight","Chargeable weight"],["subtotal","Running subtotal"]].map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        {(rule.code === "minimum_freight" ? (["value"] as const) : (["value","minimum","maximum"] as const)).map(key => <label className="text-xs capitalize" key={key}>{key}<input type="number" min="0" step="any" className={styles} value={rule[key]} onChange={event => update(i, { [key]: event.target.value })} /></label>)}
        <label className="text-xs">When to apply<select disabled={["oda","rto","minimum_freight"].includes(rule.code)} className={styles} value={rule.condition} onChange={event => update(i, { condition: event.target.value })}><option value="">Always</option><option value="oda_or_opa">ODA / OPA</option><option value="rto">Returns</option><option value="cod_or_to_pay">COD / To-pay</option><option value="cod_only">COD only</option><option value="delivery_delhi">Destination Delhi</option><option value="appointment_delivery">Appointment delivery</option><option value="csd_army_mall">CSD / Army / mall delivery</option></select></label>
        <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={rule.enabled} onChange={event => update(i, { enabled: event.target.checked })} />Enabled</label>
        <button type="button" onClick={() => { setRules(current => current.filter((_, index) => i !== index)); setDirty(true); }} className="text-left text-xs underline">Remove override (use default)</button>
      </div>)}
      {source && <label className="flex gap-2 text-xs"><input type="checkbox" checked={useSource} onChange={event => { setUseSource(event.target.checked); setDirty(true); }} /> Publish the lanes from {source.original_filename} together with these charges</label>}
      <button type="button" disabled={!dirty} onClick={() => void save()} className="rounded bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground disabled:opacity-50">{saving ? "Saving…" : "Save pricing for this courier"}</button>
    </fieldset>
    {status && <p role="status" className="text-sm">{status}</p>}
  </section>;
}
