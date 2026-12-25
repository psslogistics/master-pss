"use client";

import { useEffect, useState } from "react";
import { pssApi } from "@/lib/pss-api";

type SearchTarget = { type: string; label: string; detail: string; href: string; keywords: string };
type SearchResult = { term: string; results: SearchTarget[]; error: string | null };
const empty: SearchTarget[] = [];

/** Do not show stale matches while debouncing a privileged shipment search. */
export function useShipmentSearch(open: boolean, query: string) {
  const term = query.trim();
  const enabled = open && term.length >= 2;
  const scope = JSON.stringify([enabled, term]);
  const [previousScope, setPreviousScope] = useState(scope);
  const [settled, setSettled] = useState<SearchResult | null>(null);
  // Reset before the changed query is committed, including A → B → A and reopen.
  if (previousScope !== scope) {
    setPreviousScope(scope);
    setSettled(null);
  }
  useEffect(() => {
    const controller = new AbortController();
    if (!enabled) return () => controller.abort();
    const timer = window.setTimeout(() => {
      void pssApi<{ data?: Array<Record<string, unknown>> }>(`/v1/shipments?view=tracking&limit=12&offset=0&search=${encodeURIComponent(term)}`, { cache: "no-store", signal: controller.signal })
        .then(result => {
          if (controller.signal.aborted) return;
          if (!Array.isArray(result.data)) throw new Error("Unverified search response");
          setSettled({ term, error: null, results: result.data.flatMap(row => {
            const id = String(row.id ?? "").trim();
            if (!id) return [];
            const pssReference = String(row.pss_reference ?? id).trim();
            const lr = String(row.lr_number ?? "").trim();
            const awb = String(row.master_awb ?? "").trim();
            const pur = String(row.pickup_reference ?? "").trim();
            const providerReference = lr || awb || pur || String(row.tracking_number ?? "").trim();
            return [{ type: "Shipment", label: pssReference || providerReference || id, detail: `${lr ? `LRN ${lr} · ` : ""}${providerReference ? `${providerReference} · ` : ""}${String(row.origin ?? "Not provided")} → ${String(row.destination ?? "Not provided")} · ${String(row.status ?? "")}`, href: `/operations/shipments?shipment=${encodeURIComponent(id)}`, keywords: [id, pssReference, lr, awb, pur, String(row.tracking_number ?? ""), String(row.provider_reference ?? "")].join(" ") }];
          }) });
        })
        .catch(() => { if (!controller.signal.aborted) setSettled({ term, results: empty, error: "Shipment search is temporarily unavailable. Other matching pages, clients, and employees are still shown." }); });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [enabled, term]);
  const current = enabled && settled?.term === term ? settled : null;
  return { results: current?.results ?? empty, loading: enabled && current === null, error: current?.error ?? null };
}
