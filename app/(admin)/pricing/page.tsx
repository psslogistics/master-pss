"use client";
import { clientOptions } from "@/lib/client-identity";

import { useEffect, useMemo, useRef, useState } from "react";
import { pssApi } from "@/lib/pss-api";
import { exactWarehouses, type Account, type Warehouse } from "@/lib/master-operations";
import { ClientChargeSettings } from "@/components/admin/client-charge-settings";
import { SourceChargeEvidence, type SourceReview } from "@/components/admin/source-charge-evidence";
import { useAdmin } from "@/components/admin/admin-provider";
import { blankPricingValues, readPricingSnapshot, buildSharedPricing, requireVersionAck, verifyCurrentPricingHistory, isApprovedFallback, sourceMatches, type SourceStamp, type MatrixRow, type PricingVersion, type SourceCard, type StoredRule, type CustomChargeRule } from "@/lib/pricing-editor";

type MarginRow = { shipment_id?: string; invoice_number?: string; pss_amount?: number; provider_amount?: number | null; margin?: number | null; provider_status?: string };
type PreviewQuote = { client_id?: string; quote_id?: string|null; lane?: string; chargeableWeightKg?: number; total?: number; lines?: Array<{ code: string; label: string; amount: number; marker?: "*" }> };
const money = (value: number | null | undefined) => `₹${Number(value ?? 0).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;
const previewAccountScope=(name:string)=>{const normalized=name.trim().toUpperCase().replace(/\s+/g," ");return /(^|\D)04(\D|$)/.test(normalized)?"04":/(^|\D)08(\D|$)/.test(normalized)?"08":normalized||"OTHER";};
const emptyCustomRule: CustomChargeRule = { code: "", label: "", calculation_type: "fixed", basis: "freight", value: "", minimum: "", maximum: "", condition: "", marker: false, enabled: true };

export default function PricingPage() {
  const { clients } = useAdmin();
  const [clientId, setClientId] = useState("");
  return <div className="master-pricing-workspace min-w-0 space-y-5"><div><h1 className="text-2xl font-semibold tracking-tight">Client pricing</h1><p className="mt-1 text-sm text-muted-foreground">Publish client-facing Delhivery B2B rules from private source cards. The shared editor only publishes an approved Standard B2B fallback. Review exact courier workbooks in Courier account pricing.</p></div>
    <section className="rounded-xl border border-border bg-card p-4"><label className="space-y-1.5"><span className="text-xs font-medium">Client</span><select aria-label="Client" className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm" value={clientId} onChange={event => setClientId(event.target.value)}><option value="">Select client</option>{clientOptions(clients).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label></section>
    {clientId ? <PricingEditor key={clientId} clientId={clientId} /> : <p className="text-sm text-muted-foreground">Select a client to load its pricing workspace.</p>}
  </div>;
}

// One mounted editor per exact client; pending reads, previews and drafts
// cannot populate a different client's form after the selection changes.
function PricingEditor({clientId}: {clientId: string}) {
  const [chargeRevision, setChargeRevision] = useState(0);
  const [loadState, setLoadState] = useState<{revision: number; error: string} | null>(null);
  const [cards, setCards] = useState<SourceCard[]>([]);
  const [cardsError, setCardsError] = useState("");
  const [cardsReady, setCardsReady] = useState(false);
  const [sourceStamp, setSourceStamp] = useState<SourceStamp | null>(null);
  const [newSourceReview,setNewSourceReview] = useState<{stamp:string;review:SourceReview}|null>(null);
  const [newSourceApproved,setNewSourceApproved] = useState("");
  const [rateMatrices, setRateMatrices] = useState<Record<string, MatrixRow[]>>({});
  const [storedRules, setStoredRules] = useState<StoredRule[]>([]);
  const [marginError, setMarginError] = useState("");
  const operation = useRef(false);
  const mounted = useRef(false);
  useEffect(()=>{ mounted.current=true; return ()=>{mounted.current=false;}; },[]);
  const [values, setValues] = useState(blankPricingValues);
  const [odaMinimumOverride, setOdaMinimumOverride] = useState("");
  const [loadedOdaVersionId, setLoadedOdaVersionId] = useState("");
  const [customRules, setCustomRules] = useState<CustomChargeRule[]>([]);
  const [margins, setMargins] = useState<MarginRow[]>([]);
  const [versions, setVersions] = useState<PricingVersion[]>([]);
  const [override, setOverride] = useState({ shipmentId: "", component: "freight", amount: "", reason: "" });
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<PreviewQuote | null>(null);
  const [previewForm, setPreviewForm] = useState({ account_code: "04", origin_pincode: "", destination_pincode: "", origin_city: "Delhi", origin_state: "Delhi", destination_city: "Bengaluru", destination_state: "Karnataka", actual_weight_kg: "20", volumetric_weight_kg: "0", invoice_value: "10000" });
  const [pickupChoices,setPickupChoices]=useState<Array<{warehouse:Warehouse;account:Account}>>([]);
  const [pickupWarehouseId,setPickupWarehouseId]=useState("");
  const [pickupError,setPickupError]=useState("");
  useEffect(()=>{
    let active=true;
    Promise.all([
      pssApi<{data:Account[]}>("/v1/provider-account-policies?client_id="+encodeURIComponent(clientId),{cache:"no-store"}),
      pssApi<{data:Warehouse[]}>("/v1/warehouses?client_id="+encodeURIComponent(clientId)+"&limit=200",{cache:"no-store"})
    ]).then(([accounts,warehouses])=>{
      if(!active)return;
      if(!Array.isArray(accounts.data)||!Array.isArray(warehouses.data))throw Error("Warehouse lookup unavailable.");
      setPickupChoices(accounts.data.filter(account=>account.provider==="delhivery"&&account.eligible_for_booking===true).flatMap(account=>exactWarehouses(warehouses.data,clientId,account.id).map(warehouse=>({warehouse,account}))));
    }).catch(()=>{if(active){setPickupChoices([]);setPickupError("Saved pickup locations could not be loaded. The rate preview remains available with manually entered details.");}});
    return()=>{active=false;};
  },[clientId]);
  const eligiblePickupChoices=pickupChoices.filter(({warehouse,account})=>
    warehouse.pincode?.trim()===previewForm.origin_pincode.trim()&&previewAccountScope(account.account_name)===previewAccountScope(previewForm.account_code));
  const pickupChoice=eligiblePickupChoices.find(({warehouse})=>warehouse.id===pickupWarehouseId);
  const update = (key: keyof typeof values, value: string) => {setNewSourceApproved("");setValues((current) => ({ ...current, [key]: value }));};

  useEffect(() => {
    let cancelled = false;
    let request = 0;
    const loadCards = async () => {
      const current = ++request;
      try {
        const response = await fetch("/api/admin/rate-cards", { cache: "no-store" });
        const result = await response.json() as { rateCards?: SourceCard[] };
        if (!response.ok || !Array.isArray(result.rateCards)) throw new Error("Rate card list could not be verified.");
        if (!cancelled && current === request) {
          setCards(result.rateCards);
          setCardsReady(true);
          setCardsError("");
        }
      } catch {
        if (!cancelled && current === request) {
          setCards([]);
          setCardsReady(false);
          setCardsError("Could not load source rate cards. Reload this workspace before publishing.");
        }
      }
    };
    void loadCards();
    window.addEventListener("focus", loadCards);
    return () => { cancelled = true; window.removeEventListener("focus", loadCards); };
  }, [chargeRevision]);
  const clientCards = useMemo(() => cards.filter(card => card.client_id === clientId), [cards, clientId]);
  const fallbackCards = clientCards.filter(card => isApprovedFallback(card, clientId));
  const selectedSource = fallbackCards.find(card => sourceMatches(card, sourceStamp));
  const effectiveSourceRateCardId = selectedSource?.id ?? "";
  const ready = loadState?.revision === chargeRevision && !loadState.error;
  const newClient = ready && !versions.length;
  const reviewStamp = selectedSource ? JSON.stringify([clientId,selectedSource.id,selectedSource.updated_at]) : "";
  const sourceReview = newSourceReview?.stamp===reviewStamp ? newSourceReview.review : null;
  const explicitBaseline=[values.docket,values.fuel,values.fov,values.fovMin,values.oda,values.odaMin,values.rto,values.fm,values.minFreight,values.gst,values.minimumWeight,values.divisor].every(v=>v.trim()!==""&&Number.isFinite(Number(v))&&Number(v)>=0) && Number(values.minimumWeight)>0 && Number(values.divisor)>0 && Number(values.gst)<=100;
  const canPublish = Boolean(ready && cardsReady && selectedSource && rateMatrices.other?.length && (!newClient || (sourceReview && newSourceApproved===reviewStamp && explicitBaseline)));
  const loadNewSourceReview = async () => {
    if (!selectedSource || !newClient || operation.current) return;
    const stamp=reviewStamp; setNewSourceApproved(""); setNewSourceReview(null); operation.current=true; setSaving(true);
    try {
      const query=new URLSearchParams({reviewCardId:selectedSource.id,clientId,account:"other"});
      const response=await fetch("/api/admin/rate-cards?"+query,{cache:"no-store"});
      const result=await response.json() as {review?:SourceReview;updated_at?:string;laneCount?:number};
      if (!response.ok || !result.review || !Array.isArray(result.review.terms) || !Array.isArray(result.review.missing) || !Array.isArray(result.review.warnings) || result.updated_at!==selectedSource.updated_at || result.laneCount!==256) throw new Error("Source review could not be verified. Reload and select the correct tariff.");
      if (mounted.current) setNewSourceReview({stamp,review:result.review});
    } catch(error) { if (mounted.current) setNotice(error instanceof Error?error.message:"Source review failed."); }
    finally { operation.current=false;setSaving(false); }
  };
  const fillNewBaselineScalars=()=>{
    if (!sourceReview) return;
    const scalar=(key:string,unit:string,allowZero=false)=>{
      if(sourceReview.missing.includes(key))return null;
      const terms=sourceReview.terms.filter(t=>t.key===key);
      if(!terms.length||terms.some(t=>!t.extracted||t.extracted.unit!==unit||t.extracted.minimum!==undefined||!Number.isFinite(t.extracted.amount)||(allowZero?t.extracted.amount<0:t.extracted.amount<=0)))return null;
      const items=[...new Set(terms.map(t=>t.extracted!.amount))];return items.length===1?items[0]:null;
    };
    const weight=scalar("minimum_weight","kg"), divisor=scalar("divisor","divisor"), tax=scalar("gst","percent",true), docket=scalar("docket","per LR",true);
    setValues(current=>({...current,...(weight!==null?{minimumWeight:String(weight)}:{}),...(divisor!==null?{divisor:String(divisor)}:{}),...(tax!==null&&tax<=100?{gst:String(tax)}:{}),...(docket!==null?{docket:String(docket)}:{})}));
    setNewSourceApproved("");setNotice("Copied only unambiguous source scalars as draft inputs. Enter the remaining approved rates and their applicability explicitly.");
  };
  const selectSource = (id: string) => {
    setNewSourceApproved(""); setNewSourceReview(null);
    const card = fallbackCards.find(item => item.id === id);
    if (!card || !card.normalized_matrix_json) { setSourceStamp(null); return; }
    setSourceStamp({id: card.id, updatedAt: card.updated_at});
    setRateMatrices(current => ({...current, other: card.normalized_matrix_json!.map(row => ({...row}))}));
    setNotice("Selected source matrix copied for review, not published.");
  };
  useEffect(() => {
    let cancelled = false;
    void readPricingSnapshot(pssApi, clientId).then(snapshot => {
      if (cancelled) return;
      setVersions(snapshot.versions);
      setRateMatrices(snapshot.matrices);
      setStoredRules(snapshot.rules);
      setValues(snapshot.values);
      setOdaMinimumOverride(snapshot.override);
      setLoadedOdaVersionId(snapshot.version?.id ?? "");
      setCustomRules(snapshot.customRules);
      setSourceStamp(snapshot.source);
      setPreview(null);
      setLoadState({revision: chargeRevision,error:""});
    }).catch(error => {
      if (!cancelled) setLoadState({revision:chargeRevision,error:error instanceof Error ? error.message : "Unable to verify saved pricing."});
    });
    void pssApi<{data: MarginRow[]}>("/v1/pricing/internal/margins?client_id="+encodeURIComponent(clientId),{cache:"no-store"}).then(result => {
      if (cancelled) return;
      if (!Array.isArray(result.data)) throw new Error("Invalid margins response.");
      setMargins(result.data); setMarginError("");
    }).catch(() => { if (!cancelled) { setMargins([]); setMarginError("Unable to load this client's margin data. Reload to retry."); } });
    return () => { cancelled = true; };
  }, [clientId, chargeRevision]);
  const reload = () => { setNewSourceApproved("");setNewSourceReview(null);setChargeRevision(revision => revision + 1); setNotice(""); setPreview(null); };
  const updateMatrixRate = (account: string, origin: string, destination: string, value: string) => {setNewSourceApproved("");setRateMatrices(current => ({...current,[account]:current[account].map(row => row.origin_zone===origin && row.destination_zone===destination ? {...row,rate_per_kg:value.trim()===""?NaN:Number(value)} : row)}));};
  const applyOverride = async () => {
    if (!ready || operation.current || !override.shipmentId.trim() || !override.component.trim() || !override.amount.trim() || !Number.isFinite(Number(override.amount)) || Number(override.amount)<0 || !override.reason.trim()) { setNotice("Shipment, component, non-negative amount, and reason are required for an override."); return; }
    operation.current = true; setSaving(true); setNotice("");
    try {
      const shipmentId = override.shipmentId.trim();
      const shipment = await pssApi<{data: {id?: string; client_id?: string}}>("/v1/shipments/" + encodeURIComponent(shipmentId),{cache:"no-store"});
      if (shipment.data?.id !== shipmentId || shipment.data?.client_id !== clientId) throw new Error("Enter the exact shipment ID belonging to the selected client.");
      if (!mounted.current) return;
      if (!window.confirm("Apply this component adjustment to the selected client's verified shipment? The eligible invoice and any related wallet adjustment can change. Review with Finance first.")) return;
      const result = await pssApi<{ok?: boolean;data?: {shipment_id?: string; component_code?: string;amount?:number}}>("/v1/pricing/overrides",{method:"POST",body:JSON.stringify({shipment_id:shipmentId,component_code:override.component.trim(),new_amount:Number(override.amount),reason:override.reason.trim()})});
      if (result.ok!==true || result.data?.shipment_id!==shipmentId || result.data?.component_code!==override.component.trim() || Math.abs(Number(result.data?.amount)-Number(override.amount))>=0.01 || !Number.isFinite(result.data?.amount)) throw new Error("Adjustment not confirmed. Check invoice and ledger before retrying.");
      setNotice("Pricing component override applied and recorded."); setOverride(current => ({...current,amount:"",reason:""}));
    } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to apply pricing override. Verify the invoice before retrying."); }
    finally { operation.current=false; setSaving(false); }
  };
  const previewQuote = async () => {
    if (!ready || operation.current) return;
    setPreviewing(true); operation.current=true; setNotice(""); setPreview(null);
    try {
      const result = await pssApi<{data: PreviewQuote}>("/v1/pricing/quotes",{method:"POST",body:JSON.stringify({client_id:clientId,preview_only:true,...previewForm,...(pickupChoice?{provider_account_id:pickupChoice.account.id,warehouse_id:pickupChoice.warehouse.id}:{}),actual_weight_kg:Number(previewForm.actual_weight_kg),volumetric_weight_kg:Number(previewForm.volumetric_weight_kg),invoice_value:Number(previewForm.invoice_value)})});
      if (!result.data || result.data.client_id!==clientId || result.data.quote_id!==null || !Number.isFinite(result.data.total)) throw new Error("The quote calculation was not confirmed.");
      setPreview(result.data);
    } catch(error){ setNotice(error instanceof Error?error.message:"Unable to preview the client PSS rate."); }
    finally { operation.current=false; setPreviewing(false); }
  };
  const updateCustomRule = (index: number, key: keyof CustomChargeRule, value: string | boolean) => {setNewSourceApproved("");setCustomRules((current) => current.map((rule, ruleIndex) => ruleIndex === index ? { ...rule, [key]: value } : rule));};
  const addCustomRule = () => {setNewSourceApproved("");setCustomRules((current) => [...current, { ...emptyCustomRule }]);};
  const removeCustomRule = (index: number) => {setNewSourceApproved("");setCustomRules((current) => current.filter((_, ruleIndex) => ruleIndex !== index));};

  const publish = async (status: "draft" | "active" = "active") => {
    if (!canPublish || !selectedSource || operation.current) { setNotice("Load this client's saved pricing and explicitly select its approved Standard B2B source before publishing."); return; }
    operation.current=true; setSaving(true); setNotice("");
    try {
      const payload = buildSharedPricing(values, customRules, storedRules, odaMinimumOverride, rateMatrices);
      // Recheck the active/draft history and the exact reviewed upload immediately
      // before submitting; any changed source or intervening version needs review.
      await verifyCurrentPricingHistory(pssApi,clientId,versions);
      const response = await fetch("/api/admin/rate-cards",{cache:"no-store"});
      const resultCards = await response.json() as {rateCards?:SourceCard[]};
      const fresh = response.ok && Array.isArray(resultCards.rateCards) && resultCards.rateCards.find(card=>isApprovedFallback(card,clientId)&&sourceMatches(card,sourceStamp));
      if (!fresh) throw new Error("The selected source changed or is unavailable. Reload and review before publishing.");
      if (!mounted.current) return;
      const result = await pssApi<unknown>("/v1/pricing/versions",{method:"POST",body:JSON.stringify({client_id:clientId,source_rate_card_id:selectedSource.id,source_rate_card_ids:{other:selectedSource.id},status,expected_active_version_id:versions.find(version=>version.status==="active")?.id??null,expected_source_rate_card_updated_at:selectedSource.updated_at,...payload})});
      requireVersionAck(result,clientId,status);
      setChargeRevision(revision=>revision+1);
      setNotice(status==="draft"?"Shared pricing draft saved. It is not active for bookings.":"Shared baseline published. Review exact courier workbooks separately below.");
    } catch(error){ setNotice(error instanceof Error?error.message:"Unable to publish pricing version."); }
    finally { operation.current=false; setSaving(false); }
  };
  const publishExistingVersion = async (versionId: string) => {
    if (!ready || operation.current || !versions.some(version=>version.id===versionId && version.client_id===clientId && version.status==="draft")) return;
    operation.current=true; setSaving(true); setNotice("");
    try {
      await verifyCurrentPricingHistory(pssApi,clientId,versions);
      if (!mounted.current) return;
      const result = await pssApi<unknown>(`/v1/pricing/versions/${encodeURIComponent(versionId)}/publish`,{method:"POST",body:JSON.stringify({expected_active_version_id:versions.find(version=>version.status==="active")?.id??null})});
      requireVersionAck(result,clientId,"active",versionId);
      setChargeRevision(revision=>revision+1); setNotice("Draft pricing version published.");
    } catch(error){ setNotice(error instanceof Error?error.message:"Unable to publish pricing draft."); }
    finally { operation.current=false; setSaving(false); }
  };
  const saveOdaMinimumOnly = async () => {
    const activeVersion = versions.find(version=>version.status==="active" && version.client_id===clientId && version.id===loadedOdaVersionId);
    if (!ready || operation.current || !activeVersion || versions.some(version=>version.status==="draft")) { setNotice("Select a client with a verified active pricing version before saving an ODA-only change."); return; }
    const text = odaMinimumOverride.trim(), value = text===""?null:Number(text);
    if (value!==null && (!Number.isFinite(value) || value<0 || !/^\d+(?:\.\d{1,2})?$/.test(text))) { setNotice("ODA minimum override must be non-negative with up to two decimal places, or blank for the account default."); return; }
    operation.current=true; setSaving(true); setNotice("");
    try {
      const result = await pssApi<unknown>(`/v1/pricing/versions/${encodeURIComponent(activeVersion.id)}/oda-minimum`,{method:"POST",headers:{"Idempotency-Key":crypto.randomUUID()},body:JSON.stringify({oda_minimum_override:value})});
      requireVersionAck(result,clientId,"active");
      setChargeRevision(revision=>revision+1);
      setNotice("ODA minimum updated for future quotes only. Existing invoices were not changed.");
    } catch(error){ setNotice(error instanceof Error?error.message:"Unable to save the ODA minimum."); }
    finally { operation.current=false; setSaving(false); }
  };
  const field = (key: keyof typeof values, label: string) => key === "odaMin" && !newClient ? odaOverrideField : <label className="space-y-1.5"><span className="text-xs font-medium">{label}</span><input type="number" step="0.01" className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm" value={values[key]} onChange={(event) => update(key, event.target.value)} /></label>;
  const odaOverrideField = <label className="space-y-1.5"><span className="text-xs font-medium">ODA minimum override ₹ (optional)</span><input type="number" min="0" step="0.01" inputMode="decimal" placeholder="Blank = account default" className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm" value={odaMinimumOverride} onChange={(event) => {setNewSourceApproved("");setOdaMinimumOverride(event.target.value);}} /><span className="block text-xs text-muted-foreground">Blank uses account defaults: ₹750 standard ODA or ₹500 BooksCFT10 B2BC. A number overrides this client’s pricing version.</span><button type="button" disabled={!clientId || !versions.some((version) => version.status === "active" && version.client_id === clientId && version.id === loadedOdaVersionId) || versions.some((version) => version.status === "draft") || saving} onClick={() => void saveOdaMinimumOnly()} className="h-9 rounded-lg border border-input px-3 text-xs font-semibold disabled:opacity-50">Save ODA minimum only</button><span className="block text-xs text-muted-foreground">{versions.some((version) => version.status === "draft") ? "Disabled while a draft is displayed; publish or remove the draft before changing the active version." : "Updates the current active version for future quotes only; invoices remain unchanged."}</span></label>;
  const previewField = (key: keyof typeof previewForm, label: string, type = "text") => <label className="space-y-1.5"><span className="text-xs font-medium">{label}</span><input type={type} step={type === "number" ? "0.01" : undefined} className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm" value={previewForm[key]} disabled={previewing} onChange={(event) => { setPreview(null); if(key==="account_code"||key==="origin_pincode")setPickupWarehouseId(""); setPreviewForm((current) => ({ ...current, [key]: event.target.value })); }} /></label>;
  const customRuleEditor = <section className="rounded-xl border border-border bg-card p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-sm font-semibold">Additional client charges</h2><p className="mt-1 text-xs text-muted-foreground">Add any non-rate-card component such as handling, labour, packing, insurance, or another client-specific surcharge. These rules are shared across the client’s Delhivery B2B accounts.</p></div><button type="button" onClick={addCustomRule} className="h-9 rounded-lg border border-input px-3 text-xs font-semibold">Add charge rule</button></div>{customRules.length ? <div className="mt-4 space-y-3">{customRules.map((rule, index) => <div key={index} className="grid gap-2 rounded-lg border border-border/70 bg-muted/20 p-3 md:grid-cols-6"><input aria-label="Charge code" className="h-9 rounded border border-input bg-background px-2 text-xs" placeholder="handling_fee" value={rule.code} onChange={(event) => updateCustomRule(index, "code", event.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_"))} /><input aria-label="Charge label" className="h-9 rounded border border-input bg-background px-2 text-xs md:col-span-2" placeholder="Handling / labour" value={rule.label} onChange={(event) => updateCustomRule(index, "label", event.target.value)} /><select aria-label="Charge calculation type" className="h-9 rounded border border-input bg-background px-2 text-xs" value={rule.calculation_type} onChange={(event) => updateCustomRule(index, "calculation_type", event.target.value as CustomChargeRule["calculation_type"])}><option value="fixed">Fixed ₹</option><option value="percent">Percentage</option><option value="per_kg">Per kg</option><option value="minimum">Minimum</option><option value="maximum">Maximum cap</option></select><select aria-label="Charge basis" className="h-9 rounded border border-input bg-background px-2 text-xs" value={rule.basis} onChange={(event) => updateCustomRule(index, "basis", event.target.value as CustomChargeRule["basis"])}><option value="freight">Freight</option><option value="freight_plus_docket">Freight + LR</option><option value="invoice_value">Invoice value</option><option value="chargeable_weight">Chargeable weight</option><option value="subtotal">Subtotal</option></select><input aria-label="Charge value" type="number" step="0.01" className="h-9 rounded border border-input bg-background px-2 text-xs" placeholder="Value" value={rule.value} onChange={(event) => updateCustomRule(index, "value", event.target.value)} /><input aria-label="Charge minimum" type="number" step="0.01" className="h-9 rounded border border-input bg-background px-2 text-xs" placeholder="Minimum (optional)" value={rule.minimum} onChange={(event) => updateCustomRule(index, "minimum", event.target.value)} /><input aria-label="Charge maximum" type="number" step="0.01" className="h-9 rounded border border-input bg-background px-2 text-xs" placeholder="Maximum (optional)" value={rule.maximum} onChange={(event) => updateCustomRule(index, "maximum", event.target.value)} /><select aria-label="Charge condition" className="h-9 rounded border border-input bg-background px-2 text-xs" value={rule.condition} onChange={(event) => updateCustomRule(index, "condition", event.target.value as CustomChargeRule["condition"])}><option value="">Always</option><option value="oda_or_opa">ODA / OPA</option><option value="rto">RTO</option>{rule.condition && !["oda_or_opa","rto"].includes(rule.condition)&&<option value={rule.condition}>{rule.condition} (saved; shared publish unavailable)</option>}</select><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={rule.marker} onChange={(event) => updateCustomRule(index, "marker", event.target.checked)} /> Mark *</label><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={rule.enabled} onChange={(event) => updateCustomRule(index, "enabled", event.target.checked)} /> Enabled</label><button type="button" onClick={() => removeCustomRule(index)} className="h-9 rounded border border-destructive/30 px-2 text-xs font-semibold text-destructive">Remove</button></div>)}</div> : <p className="mt-4 text-xs text-muted-foreground">No additional custom charges configured.</p>}</section>;
  const matrixAccounts = Object.keys(rateMatrices);
  const activeChargesVersion = versions.find(version => version.client_id === clientId && version.status === "active")?.id ?? "";
  if (!ready) return <section className="rounded-xl border border-border bg-card p-4 text-sm">
    {loadState?.revision===chargeRevision && loadState.error ? <><p role="alert" className="text-destructive">{loadState.error} Pricing controls are disabled.</p><button type="button" onClick={reload} className="mt-2 rounded border px-3 py-2">Retry pricing load</button></> : <p role="status">Loading and verifying this client&apos;s current pricing…</p>}
  </section>;
  return <div className="space-y-5"><section className="rounded-xl border border-border bg-card p-4"><div className="flex flex-wrap items-center gap-3 mb-3"><button type="button" onClick={reload} disabled={saving||previewing} className="rounded border px-3 py-2 text-xs">Reload pricing</button>{cardsError&&<p role="alert" className="text-destructive text-xs">{cardsError}</p>}</div>{newClient && <section className="mb-4 space-y-2 rounded border p-3 text-xs"><p>New client: upload a Standard B2B fallback only if approved for this client. Existing carrier-specific rates must not be copied into the fallback without approval. Enter all billing values explicitly (0 means not applicable).</p>{selectedSource && <><button type="button" disabled={saving||previewing} className="underline" onClick={()=>void loadNewSourceReview()}>Review selected baseline workbook</button>{sourceReview && <><SourceChargeEvidence review={sourceReview}/><button type="button" className="underline" onClick={fillNewBaselineScalars}>Copy unambiguous baseline values as draft</button><label className="flex gap-2"><input type="checkbox" checked={newSourceApproved===reviewStamp} onChange={e=>setNewSourceApproved(e.target.checked?reviewStamp:"")}/>I reviewed the exact source and confirmed the client-facing charges, including any unclear or excluded terms.</label></>}</>}</section>}<fieldset disabled={saving||previewing}><div className="grid gap-3 md:grid-cols-2"><label className="space-y-1.5"><span className="text-xs font-medium">Source rate card</span><select className="h-10 w-full rounded-lg border border-input bg-background px-3 text-sm" value={effectiveSourceRateCardId} onChange={(event) => selectSource(event.target.value)} disabled={!cardsReady}><option value="">{clientId ? "Select uploaded rate card" : "Select client first"}</option>{fallbackCards.map((card) => <option key={card.id} value={card.id}>{card.account_code === "other" ? "Standard fallback" : card.account_code} · {card.original_filename}</option>)}</select></label>{field("gst", "GST %")}{field("minimumWeight","Minimum chargeable weight kg")}{field("divisor","Volumetric divisor")}{field("docket", "Docket / LR ₹")}{field("fuel", "Fuel %")}{field("fm", "FM ₹ per kg")}{field("oda", "ODA / OPA ₹ per kg")}{field("odaMin", "ODA / OPA minimum ₹")}{field("fov", "FOV %")}{field("fovMin", "FOV minimum ₹")}{field("rto", "RTO ₹ per kg")}{field("minFreight", "Minimum freight ₹")}</div>{cardsReady && !fallbackCards.length && <p className="mt-3 rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">No normalized positive Standard B2B source is uploaded for this client. Upload it from Rate Cards before publishing.</p>}{cardsReady && fallbackCards.length>0 && !selectedSource&&<p role="alert" className="mt-3 text-xs text-muted-foreground">Select the approved Standard B2B workbook explicitly. A replacement upload never silently replaces saved rates.</p>}<div className="mt-4 flex flex-wrap items-center gap-3"><button type="button" disabled={!canPublish || saving || previewing} onClick={() => void publish("draft")} className="h-10 rounded-lg border border-input px-4 text-sm font-semibold disabled:opacity-50">Save draft</button><button type="button" disabled={!canPublish || saving || previewing} onClick={() => void publish("active")} className="h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? "Publishing…" : "Publish pricing version"}</button>{notice && <p role="status" className="text-xs text-muted-foreground">{notice}</p>}</div></fieldset></section>{cardsReady && <ClientChargeSettings key={clientId + ":" + activeChargesVersion + ":" + chargeRevision} clientId={clientId} versionId={activeChargesVersion} sourceCards={clientCards} history={versions} hasDraft={versions.some(version => version.status === "draft")} onSaved={() => { setChargeRevision(revision => revision + 1); setNotice("Courier pricing saved. Other courier accounts and existing invoices were not changed."); }} />}{customRuleEditor}<section className="rounded-xl border border-border bg-card p-4"><h2 className="text-sm font-semibold">Per-client rate matrices</h2><p className="mt-1 text-xs text-muted-foreground">Exact courier matrices are listed separately. The Standard fallback remains available for every account without a dedicated card.</p><div className="mt-4 space-y-4">{matrixAccounts.map((account) => { const rows = rateMatrices[account] ?? []; const origins = [...new Set(rows.map((row) => row.origin_zone))]; const destinations = [...new Set(rows.map((row) => row.destination_zone))]; return <details key={account} open className="rounded-lg border border-border"><summary className="cursor-pointer px-3 py-2 text-sm font-semibold">{account === "other" ? "Standard B2B fallback" : `Delhivery · ${account}`} <span className="ml-2 text-xs font-normal text-muted-foreground">({rows.length} lanes)</span></summary><div role="region" tabIndex={0} aria-label={`Rate matrix for ${account === "other" ? "Standard B2B fallback" : account}`} className="overflow-x-auto p-3"><table className="min-w-[760px] text-xs"><thead><tr><th className="px-2 py-1 text-left">From \ To</th>{destinations.map((destination) => <th key={destination} className="px-1 py-1 text-left">{destination}</th>)}</tr></thead><tbody>{origins.map((origin) => <tr key={origin}><th className="px-2 py-1 text-left">{origin}</th>{destinations.map((destination) => { const row = rows.find((item) => item.origin_zone === origin && item.destination_zone === destination); return <td key={destination} className="p-1"><input aria-label={`${account} ${origin} to ${destination} rate per kg`} type="number" min="0" step="0.01" readOnly={account !== "other"} disabled={saving||previewing} value={Number.isFinite(row?.rate_per_kg) ? row?.rate_per_kg : ""} onChange={(event) => updateMatrixRate(account, origin, destination, event.target.value)} className="h-8 w-20 rounded border border-input bg-background px-2 text-right" /></td>; })}</tr>)}</tbody></table></div></details>; })}</div></section><section className="rounded-xl border border-border bg-card p-4"><h2 className="text-sm font-semibold">Pricing preview</h2><p className="mt-1 text-xs text-muted-foreground">Calculate this client’s active published tariff. Unsaved shared changes and drafts are not included; use reviewed courier comparison for proposed tariff changes.</p><div className="mt-3 grid gap-3 md:grid-cols-4">{previewField("account_code", "Account")} {previewField("origin_pincode", "Origin pincode")} {previewField("destination_pincode", "Destination pincode")} {previewField("origin_city", "Origin city")} {previewField("origin_state", "Origin state")} {previewField("destination_city", "Destination city")} {previewField("destination_state", "Destination state")} {previewField("actual_weight_kg", "Actual kg", "number")} {previewField("volumetric_weight_kg", "Volumetric kg", "number")} {previewField("invoice_value", "Invoice value", "number")}
    <label className="space-y-1.5"><span className="text-xs font-medium">Saved pickup warehouse (optional)</span><select aria-label="Saved pickup warehouse" disabled={previewing||!eligiblePickupChoices.length} className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm" value={pickupChoice?.warehouse.id??""} onChange={event=>{setPickupWarehouseId(event.target.value);setPreview(null);}}><option value="">Use entered origin details</option>{eligiblePickupChoices.map(({warehouse})=><option key={warehouse.id} value={warehouse.id}>{warehouse.name??warehouse.id} · {warehouse.pincode}</option>)}</select></label>
    </div><p className="text-xs text-muted-foreground">Saved locations must match the client, account and origin PIN. Applicable first-mile charges are determined by the saved pricing policy. {pickupError}</p><div className="mt-3 flex flex-wrap items-center gap-3"><button type="button" disabled={saving || previewing} onClick={() => void previewQuote()} className="h-9 rounded-lg bg-primary px-4 text-xs font-semibold text-primary-foreground disabled:opacity-50">{previewing ? "Calculating…" : "Preview PSS charge"}</button>{preview && <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs"><strong>{preview.lane ?? "PSS lane"} · {preview.chargeableWeightKg ?? "—"} kg</strong><span className="ml-3">{money(preview.total)}</span>{preview.lines?.map((line) => <span key={line.code} className="ml-3">{line.label}{line.marker ?? ""}: {money(line.amount)}</span>)}</div>}</div></section><section className="rounded-xl border border-border bg-card p-4"><h2 className="text-sm font-semibold">Per-shipment component override</h2><p className="mt-1 text-xs text-muted-foreground">Adjust only the selected client-facing component on a shipment belonging to this client. Review invoice and wallet implications with Finance; a reason is mandatory.</p><div className="mt-3 grid gap-3 md:grid-cols-4"><input className="h-10 rounded-lg border border-input bg-background px-3 text-sm" placeholder="Shipment ID" value={override.shipmentId} onChange={(event) => setOverride((current) => ({ ...current, shipmentId: event.target.value }))} /><input className="h-10 rounded-lg border border-input bg-background px-3 text-sm" placeholder="Component code, e.g. freight" value={override.component} onChange={(event) => setOverride((current) => ({ ...current, component: event.target.value }))} /><input className="h-10 rounded-lg border border-input bg-background px-3 text-sm" type="number" min="0" step="0.01" placeholder="New amount ₹" value={override.amount} onChange={(event) => setOverride((current) => ({ ...current, amount: event.target.value }))} /><input className="h-10 rounded-lg border border-input bg-background px-3 text-sm" placeholder="Reason required" value={override.reason} onChange={(event) => setOverride((current) => ({ ...current, reason: event.target.value }))} /></div><button type="button" disabled={saving||previewing} onClick={() => void applyOverride()} className="mt-3 h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground disabled:opacity-50">{saving ? "Applying…" : "Apply override"}</button></section><section className="rounded-xl border border-border bg-card p-4"><h2 className="text-sm font-semibold">Pricing version history</h2>{versions.length ? <div role="region" aria-label="Pricing version history table" tabIndex={0} className="mt-3 overflow-x-auto"><table className="w-full min-w-[760px] text-left text-xs"><thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground"><tr>{["Status", "Effective", "Source file", "Source uploaded", "Version created", "Action"].map((label) => <th key={label} className="px-4 py-3">{label}</th>)}</tr></thead><tbody className="divide-y divide-border/70">{versions.map((version) => <tr key={version.id}><td className="px-4 py-3 font-semibold">{version.status}</td><td className="px-4 py-3">{new Date(version.effective_at).toLocaleString("en-IN")}</td><td className="px-4 py-3">{version.source_rate_card_filename ?? "—"}</td><td className="px-4 py-3">{version.source_rate_card_uploaded_at ? new Date(version.source_rate_card_uploaded_at).toLocaleString("en-IN") : "—"}</td><td className="px-4 py-3">{new Date(version.created_at).toLocaleString("en-IN")}</td><td className="px-4 py-3">{version.status === "draft" ? <button type="button" disabled={saving||previewing} onClick={() => void publishExistingVersion(version.id)} className="rounded border border-input px-2 py-1 text-xs font-semibold disabled:opacity-50">Publish</button> : "—"}</td></tr>)}</tbody></table></div> : <p className="mt-3 text-sm text-muted-foreground">No pricing versions published for this client.</p>}</section><section className="rounded-xl border border-border bg-card"><div className="border-b border-border p-4"><h2 className="text-sm font-semibold">Internal provider cost and margin</h2><p className="mt-1 text-xs text-muted-foreground">Super Admin only. These figures are never returned to client users.</p></div>{marginError ? <p role="alert" className="p-4 text-sm text-destructive">{marginError}</p> : margins.length ? <div role="region" aria-label="Provider cost and margin table" tabIndex={0} className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-xs"><thead className="bg-muted/40 text-xs uppercase tracking-wider text-muted-foreground"><tr>{["Shipment", "Invoice", "PSS billed", "Provider cost", "Margin", "Provider status"].map((label) => <th key={label} className="px-4 py-3">{label}</th>)}</tr></thead><tbody className="divide-y divide-border/70">{margins.map((row) => <tr key={row.shipment_id ?? row.invoice_number}><td className="px-4 py-3">{row.shipment_id ?? "—"}</td><td className="px-4 py-3">{row.invoice_number ?? "—"}</td><td className="px-4 py-3 font-semibold">{money(row.pss_amount)}</td><td className="px-4 py-3">{row.provider_amount === null || row.provider_amount === undefined ? "Pending" : money(row.provider_amount)}</td><td className="px-4 py-3">{row.margin === null || row.margin === undefined ? "Pending" : money(row.margin)}</td><td className="px-4 py-3">{row.provider_status ?? "—"}</td></tr>)}</tbody></table></div> : <p className="p-6 text-sm text-muted-foreground">Select a client with booked shipments to view internal margin data.</p>}</section></div>;
}
