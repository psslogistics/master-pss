"use client";
import { clientOptions } from "@/lib/client-identity";

import { useEffect, useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { useAdmin } from "@/components/admin/admin-provider";
import { pssApi } from "@/lib/pss-api";
import { matrixIsValid, sameRates, canonicalRateAccount, type MatrixRow } from "@/lib/pricing-editor";
import { SourceChargeEvidence, type SourceReview } from "@/components/admin/source-charge-evidence";

type AccountCode = string;
type RateCard = { id: string; client_id: string; account_code: AccountCode; original_filename: string; byte_size: number; updated_at: string; normalization_status?: "normalized" | "manual_review" | "failed"; client_accounts?: { legal_name?: string; client_code?: string } | { legal_name?: string; client_code?: string }[] };
type RateCardPreview = { clientId: string; fileHash: string; reviewFingerprint: string; sourceRevision: string | null; filename: string; accountCode: string; laneCount: number; zeroLanes: string[]; sourceReview?: SourceReview; rows: Array<{ origin_zone: string; destination_zone: string; rate_per_kg: number }> };
type ProviderAccount = { id: string; provider: string; account_name: string; status?: string; enabled?: boolean; policy_exists?: boolean; explicitly_configured?: boolean };

export default function RateCardsPage() {
  const { clients } = useAdmin();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadInProgress = useRef(false);
  const [cards, setCards] = useState<RateCard[]>([]);
  const [clientId, setClientId] = useState("");
  const [accountCode, setAccountCode] = useState<AccountCode>("");
  const [accountsState, setAccountsState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [accountsRetry, setAccountsRetry] = useState(0);
  const [providerAccounts, setProviderAccounts] = useState<ProviderAccount[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<RateCardPreview | null>(null);

  const load = async () => {
    try {
      const response = await fetch("/api/admin/rate-cards");
      const result = await response.json() as { rateCards?: RateCard[]; error?: string };
      if (response.ok) setCards(result.rateCards ?? []);
      else setNotice(result.error ?? "Unable to load rate cards.");
    } catch { setNotice("Unable to load rate cards. Reload the page to try again."); }
  };
  useEffect(() => { void Promise.resolve().then(load); }, []);
  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    void pssApi<{ data: ProviderAccount[] }>(`/v1/provider-account-policies?client_id=${encodeURIComponent(clientId)}`)
      .then((result) => { if (!cancelled) { if (!Array.isArray(result.data)) throw new Error("Courier list missing"); setProviderAccounts(result.data.filter((account) => account.provider === "delhivery")); setAccountsState("ready"); } })
      .catch(() => { if (!cancelled) { setProviderAccounts([]); setAccountsState("error"); } });
    return () => { cancelled = true; };
  }, [clientId, accountsRetry]);

  const upload = async (validateOnly: boolean) => {
    if (!clientId || !accountCode || accountsState !== "ready" || !file || uploadInProgress.current || (!validateOnly && (!preview || preview.zeroLanes.length))) return;
    uploadInProgress.current = true;
    setSaving(true); setNotice("");
    if (validateOnly) setPreview(null);
    try {
      const form = new FormData(); form.set("clientId", clientId); form.set("accountCode", accountCode); form.set("file", file);
      if (validateOnly) form.set("validateOnly", "true");
      else if (preview) { form.set("reviewedFileHash",preview.fileHash); form.set("reviewedSourceRevision",preview.sourceRevision ?? "none"); form.set("reviewedFingerprint",preview.reviewFingerprint); }
      const response = await fetch("/api/admin/rate-cards", { method: "POST", body: form });
      const result = await response.json() as { preview?: RateCardPreview; rateCard?: RateCard & {normalized_matrix_json?: MatrixRow[]}; error?: string };
      if (!response.ok) { setNotice(result.error ?? "Unable to process rate card."); if (!validateOnly) { setPreview(null); await load(); } return; }
      if (validateOnly) {
        if (!result.preview || result.preview.clientId!==clientId || !/^[a-f0-9]{64}$/.test(result.preview.fileHash) || !/^[a-f0-9]{64}$/.test(result.preview.reviewFingerprint) || !(result.preview.sourceRevision===null || (typeof result.preview.sourceRevision==="string" && /^[a-f0-9]{64}$/.test(result.preview.sourceRevision))) || result.preview.accountCode!==canonicalRateAccount(accountCode) || result.preview.filename!==file.name || !matrixIsValid(result.preview.rows) || result.preview.laneCount!==result.preview.rows.length || !Array.isArray(result.preview.zeroLanes) || result.preview.zeroLanes.length!==result.preview.rows.filter(row=>row.rate_per_kg===0).length) { setNotice("No verified matrix preview was returned for this exact file and account."); return; }
        setPreview(result.preview);
        return;
      }
      if (!result.rateCard?.id || result.rateCard.client_id!==clientId || result.rateCard.account_code!==canonicalRateAccount(accountCode) || result.rateCard.original_filename!==file.name || result.rateCard.normalization_status!=="normalized" || !preview || !Array.isArray(result.rateCard.normalized_matrix_json) || !sameRates(preview.rows,result.rateCard.normalized_matrix_json)) { setNotice("The source save was not confirmed against the reviewed client, courier and rates. Verify the saved list and preview again before retrying."); setPreview(null); await load(); return; }
      setFile(null); setPreview(null); if (fileInputRef.current) fileInputRef.current.value = "";
      setNotice("Source card saved for pricing review. Saving does not publish a pricing version.");
      await load();
    } catch {
      if (!validateOnly) setPreview(null);
      setNotice("Unable to process the rate card. Recheck the saved list and preview again before retrying.");
    } finally { uploadInProgress.current = false; setSaving(false); }
  };

  const download = async (cardId: string) => {
    const response = await fetch("/api/admin/rate-cards", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ cardId }) });
    const result = await response.json() as { url?: string; error?: string };
    if (result.url) window.open(result.url, "_blank", "noopener,noreferrer"); else setNotice(result.error ?? "Unable to prepare download.");
  };

  return <div className="master-pricing-workspace min-w-0 space-y-5">
    <div><h1 className="text-2xl font-semibold tracking-tight">Rate cards</h1><p className="mt-1 text-sm text-muted-foreground">Upload one private source card per client and courier account. Lane and surcharge evidence is reviewed separately. Uploads do not publish pricing.</p></div>
    <section className="rounded-xl border border-border bg-card p-4"><div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_180px_minmax(0,1fr)_auto]">
      <select aria-label="Rate card client" value={clientId} disabled={saving} onChange={(event) => { const nextClient = event.target.value; setClientId(nextClient); setAccountCode(""); setAccountsState(nextClient ? "loading" : "idle"); setProviderAccounts([]); setFile(null); if (fileInputRef.current) fileInputRef.current.value = ""; setPreview(null); setNotice(""); }} className="min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm"><option value="">Select client</option>{clientOptions(clients).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
      <select aria-label="Rate card target" value={accountCode} disabled={saving || accountsState !== "ready"} onChange={(event) => { setAccountCode(event.target.value); setPreview(null); setNotice(""); }} className="min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm"><option value="">{accountsState === "loading" ? "Loading courier accounts…" : "Select rate card target"}</option><option value="other">Standard B2B fallback</option>{providerAccounts.map((account) => <option key={account.id} value={account.account_name}>{account.account_name}{account.enabled === false ? " · disabled" : ""}</option>)}</select>
      <div className="flex min-w-0 flex-wrap items-center gap-2"><input ref={fileInputRef} id="rate-card-file" type="file" accept=".csv,.xlsx" disabled={saving} onChange={(event) => { setFile(event.target.files?.[0] ?? null); setPreview(null); setNotice(""); }} className="peer sr-only" /><label htmlFor="rate-card-file" className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-lg border border-input bg-background px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted peer-focus-visible:ring-2 peer-focus-visible:ring-ring"><Upload className="size-4" />Choose file</label><span className="min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]" title={file?.name}>{file?.name ?? "No file chosen"}</span></div>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={!clientId || !accountCode || accountsState !== "ready" || !file || saving} onClick={() => void upload(true)} className="h-10 rounded-lg border border-input px-3 text-sm font-semibold disabled:opacity-50">Preview rates</button>
        <button type="button" disabled={accountsState !== "ready" || !preview || preview.zeroLanes.length > 0 || saving} onClick={() => void upload(false)} className="inline-flex h-10 items-center gap-2 rounded-lg bg-primary px-3 text-sm font-semibold text-primary-foreground disabled:opacity-50"><Upload className="size-4" />Save source card</button>
      </div>
    </div>
    {accountsState === "error" && <div role="alert" className="mt-3 flex flex-wrap items-center gap-2 text-xs text-destructive"><span>Could not load this client’s courier accounts. Rate card preview and save are disabled until they load.</span><button type="button" className="rounded border px-2 py-1" onClick={() => { setAccountsState("loading"); setAccountsRetry((value) => value + 1); }}>Retry</button></div>}
    {saving && <p role="status" className="mt-3 text-xs text-muted-foreground">Processing rate card…</p>}
    {notice && <p role="status" className="mt-3 text-xs text-muted-foreground">{notice}</p>}
    {preview && <div className="mt-4 rounded-lg border border-border p-3 text-sm">
      <p className="font-semibold [overflow-wrap:anywhere]">{preview.filename} · {preview.accountCode === "other" ? "Standard B2B fallback" : preview.accountCode} · {preview.laneCount} lanes</p>
      <p className="mt-1 text-xs text-muted-foreground">Preview only. No rates have been saved or published.</p>
      {preview.zeroLanes.length > 0 && <p role="alert" className="mt-2 text-xs text-destructive">Cannot save: {preview.zeroLanes.length} zero-rate lanes, including {preview.zeroLanes.slice(0, 6).join(", ")}.</p>}
      {preview.sourceReview && <div className="mt-3"><SourceChargeEvidence review={preview.sourceReview} /></div>}
      <details className="mt-3"><summary className="cursor-pointer font-medium">Review all parsed routes and rates</summary><div role="region" aria-label="Parsed rate rows" tabIndex={0} className="mt-2 max-h-64 overflow-auto">
        <table className="w-full text-left text-xs"><caption className="sr-only">Parsed rates before saving</caption><thead><tr><th scope="col">Origin</th><th scope="col">Destination</th><th scope="col">₹ / kg</th></tr></thead><tbody>
          {preview.rows.map(row => <tr key={row.origin_zone + "→" + row.destination_zone}><td>{row.origin_zone}</td><td>{row.destination_zone}</td><td>{row.rate_per_kg}</td></tr>)}
        </tbody></table>
      </div></details>
    </div>}
    </section>
    <section className="overflow-hidden rounded-xl border border-border bg-card"><div className="divide-y divide-border/60">{cards.map((card) => { const client = Array.isArray(card.client_accounts) ? card.client_accounts[0] : card.client_accounts; const normalized = card.normalization_status === "normalized"; const scopeLabel = card.account_code === "other" ? "Standard B2B fallback" : `Delhivery · ${card.account_code}`; return <div key={card.id} className="flex flex-wrap items-center gap-3 p-4 sm:flex-nowrap"><div className="min-w-0 flex-1"><p className="text-sm font-semibold">{client?.legal_name ?? card.client_id}</p><p className="mt-1 text-sm text-muted-foreground [overflow-wrap:anywhere]">{scopeLabel} · {card.original_filename} · {(card.byte_size / 1024 / 1024).toFixed(2)} MB · {new Date(card.updated_at).toLocaleDateString()}</p><p className={`mt-1 text-xs font-semibold ${normalized ? "text-emerald-800 dark:text-emerald-300" : "text-amber-800 dark:text-amber-300"}`}>{normalized ? "Lane matrix normalized. Charge approval is separate." : "Manual matrix review required before publishing"}</p></div><button onClick={() => void download(card.id)} className="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-semibold hover:bg-muted"><Download className="size-3.5" />Download</button></div>; })}{!cards.length && <p className="p-8 text-center text-sm text-muted-foreground">No rate cards uploaded.</p>}</div></section>
  </div>;
}
