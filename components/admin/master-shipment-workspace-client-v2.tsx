"use client";

import { ArrowDown, ArrowUp, PackageSearch, RefreshCw, Search, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { AdminNavItem } from "@/lib/admin-navigation";
import { shipmentStatusTabCounts, type ShipmentStatusTab } from "@/lib/shipment-status";
import { cn } from "@/lib/utils";
import { shipmentWeightLabel } from "@/lib/master-operations";
import { masterFilterUndoEnabled } from "@/lib/ui-feature-flags";

export type MasterShipmentRow = { id: string; title: string; detail: string; status: string; meta: string; raw?: Record<string, unknown> };
type ClientContext = { id: string; name: string; assignedToEmployeeId?: string; assignedToEmployeeName?: string };
type Props = { module: Omit<AdminNavItem, "icon">; rows: MasterShipmentRow[]; clients: ClientContext[]; loading: boolean; error: string | null; loadingMore: boolean; hasMore: boolean; total: number | null; statusCounts: Record<string, number>; onLoadMore(): void; onRefresh(): void };
type Tab = ShipmentStatusTab;
type SortKey = "reference" | "booked" | "client" | "consignor" | "consignee" | "pieces" | "weight" | "courier" | "eta" | "status";
const tabs: Tab[] = ["All", "Active", "Booked", "In Transit", "Out for Delivery", "Delivered", "Delayed", "Exception", "Returned", "Cancelled"];
const columns: Array<{ key: SortKey; label: string }> = [{ key: "reference", label: "Courier reference" }, { key: "booked", label: "Booking date" }, { key: "client", label: "Client / owner" }, { key: "consignor", label: "Consignor" }, { key: "consignee", label: "Consignee" }, { key: "pieces", label: "No. of box" }, { key: "weight", label: "Recorded weight" }, { key: "courier", label: "Courier" }, { key: "eta", label: "ETA" }, { key: "status", label: "Status" }];
function text(row: MasterShipmentRow, ...keys: string[]) { for (const key of keys) { const value = row.raw?.[key]; if (value !== undefined && value !== null && String(value).trim()) return String(value).trim(); } return "Not provided"; }
function addressText(row: MasterShipmentRow, ...keys: string[]) {
  for (const key of keys) {
    const raw = row.raw?.[key];
    if (raw === undefined || raw === null || raw === "") continue;
    let value: unknown = raw;
    if (typeof value === "string") {
      try { value = JSON.parse(value) as unknown; } catch { return String(raw).trim(); }
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const address = value as Record<string, unknown>;
      const parts = [address.line, address.address, address.address_line, address.street, address.landmark, address.city, address.state, address.pincode, address.postal_code]
        .filter((part): part is string | number => typeof part === "string" || typeof part === "number")
        .map((part) => String(part).trim()).filter(Boolean);
      if (parts.length) return [...new Set(parts)].join(", ");
    }
    return String(value).trim();
  }
  return "Not provided";
}
function dateText(raw: unknown) { const value = String(raw ?? "").trim(); if (!value) return "Not provided"; const date = new Date(value); return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-GB").replaceAll("/", "-"); }
function normalizedStatus(value: string) { return value.toLowerCase().replaceAll("_", " ").trim(); }
function displayStatus(value: string) { return normalizedStatus(value) === "picked up" ? "In Transit" : value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()); }
function matchesStatus(row: MasterShipmentRow, tab: Tab) { const status = normalizedStatus(row.status); if (tab === "All") return true; if (tab === "Active") return !["delivered", "cancelled", "canceled", "returned", "rto"].includes(status); if (tab === "In Transit") return status === "picked up" || status === "in transit"; if (tab === "Returned") return status === "returned" || status === "rto"; return status === normalizedStatus(tab); }
function reference(row: MasterShipmentRow) { return text(row, "lr_number", "master_awb", "pickup_reference", "tracking_number", "provider_reference", "reference", "id"); }

export default function MasterShipmentWorkspaceClient({ module, rows, clients, loading, error, loadingMore, hasMore, total, statusCounts, onLoadMore, onRefresh }: Props) {
  const router = useRouter();
  const [query, setQuery] = useState(""); const [tab, setTab] = useState<Tab>("All"); const [sort, setSort] = useState<{ key: SortKey; direction: "asc" | "desc" }>({ key: "booked", direction: "desc" }); const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [clearedQuery, setClearedQuery] = useState<string | null>(null);
  const isTracking = module.href === "/operations/tracking";
  const clientById = useMemo(() => new Map(clients.map(client => [client.id, client])), [clients]);
  const counts = useMemo(() => { const loaded = Object.fromEntries(tabs.map((item) => [item, rows.filter((row) => matchesStatus(row, item)).length])) as Record<Tab, number>; return shipmentStatusTabCounts(total, statusCounts, loaded); }, [rows, statusCounts, total]);
  const filtered = useMemo(() => { const needle = query.trim().toLowerCase(); const clientFor = (row: MasterShipmentRow) => clientById.get(String(row.raw?.client_id ?? "")); const result = rows.filter((row) => { const client = clientFor(row); return `${row.title} ${row.detail} ${row.status} ${reference(row)} ${text(row, "consignor", "consignee", "origin", "destination", "provider")} ${client?.name ?? ""} ${client?.assignedToEmployeeName ?? ""} ${addressText(row, "origin_address", "origin_address_json")} ${addressText(row, "destination_address", "destination_address_json")}`.toLowerCase().includes(needle) && matchesStatus(row, tab); }); const value = (row: MasterShipmentRow) => { if (sort.key === "reference") return reference(row); if (sort.key === "booked") return new Date(text(row, "created_at", "booking_date", "booked_at")).getTime() || 0; if (sort.key === "eta") return new Date(text(row, "edd", "eta")).getTime() || 0; if (sort.key === "client") { const client = clientFor(row); return `${client?.name ?? "Unknown client"} ${client?.assignedToEmployeeName ?? ""}`.toLowerCase(); } if (sort.key === "pieces" || sort.key === "weight") return Number(text(row, sort.key === "pieces" ? "pieces" : "weight_override_kg", sort.key === "pieces" ? "box_count" : "total_weight_kg")) || 0; return text(row, sort.key === "consignor" ? "consignor" : sort.key === "consignee" ? "consignee" : sort.key).toLowerCase(); }; return result.sort((left, right) => { const a = value(left); const b = value(right); const comparison = typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" }); return sort.direction === "asc" ? comparison : -comparison; }); }, [clientById, query, rows, sort, tab]);
  const sortBy = (key: SortKey) => setSort((current) => current.key === key ? { key, direction: current.direction === "asc" ? "desc" : "asc" } : { key, direction: "asc" });
  const allVisibleSelected = filtered.length > 0 && filtered.every((row) => selectedIds.has(row.id)); const toggleAll = () => setSelectedIds((current) => { const next = new Set(current); if (allVisibleSelected) filtered.forEach((row) => next.delete(row.id)); else filtered.forEach((row) => next.add(row.id)); return next; });
  const statusClass = (status: string) => { const name = displayStatus(status); return name === "Exception" ? "bg-destructive/10 text-destructive" : name === "In Transit" ? "bg-sky-500/10 text-sky-700 dark:text-sky-300" : name === "Delivered" ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-blue-500/10 text-blue-700 dark:text-blue-300"; };
  const openTracking = (row: MasterShipmentRow) => router.push(`/operations/tracking?shipment=${encodeURIComponent(reference(row))}`);
  const toggleShipment = (id: string) => setSelectedIds((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  return <div className="flex min-h-0 min-w-0 w-full flex-col gap-3 lg:h-[calc(100dvh-6.5rem)] lg:overflow-hidden">
    <div className="relative flex min-w-0 items-center rounded-lg border border-input bg-background focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/10">
      <Search className="ml-3 size-4 shrink-0 text-muted-foreground" />
      <input aria-label={isTracking ? "Search tracking" : "Search all shipments"} value={query} onChange={(event) => { setClearedQuery(null); setQuery(event.target.value); }} placeholder="Search shipments, references, clients, or cities…" className="h-11 min-w-0 flex-1 bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground" />
      {query && <button type="button" aria-label="Clear search" onClick={() => { setClearedQuery(masterFilterUndoEnabled() ? query : null); setQuery(""); }} className="mr-1 grid size-11 shrink-0 place-items-center rounded text-muted-foreground hover:bg-accent"><X className="size-4" /></button>}
      {masterFilterUndoEnabled() && clearedQuery !== null && !query && <button type="button" onClick={() => { setQuery(clearedQuery); setClearedQuery(null); }} className="mr-1 min-h-11 shrink-0 rounded px-2 text-sm font-semibold text-primary hover:bg-accent">Undo clear</button>}
    </div>
    <div className="grid grid-cols-2 gap-2 lg:hidden">
      <label className="min-w-0 text-sm font-semibold">Status
        <select aria-label="Status" value={tab} onChange={(event) => setTab(event.target.value as Tab)} className="mt-1 min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-sm">
          {tabs.map(item => <option key={item} value={item}>{item} ({counts[item] ?? 0})</option>)}
        </select>
      </label>
      <label className="min-w-0 text-sm font-semibold">Sort by
        <select aria-label="Sort by" value={sort.key} onChange={(event) => setSort(current => ({...current, key:event.target.value as SortKey}))} className="mt-1 min-h-11 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-sm">
          {columns.map(column => <option key={column.key} value={column.key}>{column.label}</option>)}
        </select>
      </label>
      <button type="button" onClick={() => setSort(current => ({...current, direction:current.direction === "asc" ? "desc" : "asc"}))} className="col-span-2 min-h-11 rounded-lg border border-input px-3 text-sm font-semibold hover:bg-muted">Sort: {sort.direction === "asc" ? "Ascending" : "Descending"}</button>
    </div>
    <div className="hidden shrink-0 overflow-x-auto rounded-xl border border-border bg-muted/40 p-1 lg:flex" role="tablist" aria-label="Shipment status filters">
      {tabs.map((item) => <button key={item} type="button" role="tab" aria-selected={tab === item} onClick={() => setTab(item)} className={cn("inline-flex min-h-10 shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold transition", tab === item ? "bg-background text-foreground shadow-xs ring-1 ring-border" : "text-muted-foreground hover:bg-background/70 hover:text-foreground")}><span>{item}</span><span className={cn("text-xs tabular-nums", tab === item ? "text-primary" : "text-muted-foreground")}>{counts[item] ?? 0}</span></button>)}
    </div>
    <p className="px-1 text-xs text-muted-foreground">Active overlaps with other open statuses; use All for the mutually exclusive total. {hasMore && "Search and filters apply to loaded shipments only; load more or use control center search to find other records."}</p>
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3 text-sm text-muted-foreground">
        <span>{selectedIds.size ? `${selectedIds.size} selected` : `Organization-wide shipment register · Showing ${filtered.length} of ${total ?? rows.length}${hasMore ? "+" : ""}`}</span>
        <div className="flex flex-wrap items-center gap-2">{isTracking && <button type="button" onClick={onRefresh} className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-primary/30 px-2 font-semibold text-primary hover:bg-primary/10"><RefreshCw className="size-3.5" />Refresh tracking</button>}{error && <span role="alert" className="text-destructive break-words">{error}</span>}</div>
      </div>
      {loading ? <div className="grid min-h-48 place-items-center text-sm text-muted-foreground">Loading production shipments…</div> : <div className="min-h-0 flex-1 lg:overflow-auto">
        <div className="lg:hidden">
          {filtered.length > 0 && <label className="flex min-h-11 items-center gap-3 border-b border-border px-4 py-2 text-sm font-semibold"><input type="checkbox" aria-label="Select all loaded visible shipments" checked={allVisibleSelected} onChange={toggleAll} className="size-5 shrink-0" />Select all visible shipments</label>}
          <ul aria-label="Shipment cards" className="divide-y divide-border/70">
            {filtered.map(row => {
              const client = clientById.get(String(row.raw?.client_id ?? ""));
              return <li key={row.id} className="min-w-0 space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button type="button" onClick={() => openTracking(row)} className="inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 text-left text-sm font-semibold text-primary hover:underline" aria-label={`Open tracking for shipment ${reference(row)}`}><span className="[overflow-wrap:anywhere]">{reference(row)}</span><PackageSearch className="size-4 shrink-0" /></button>
                  <span className={cn("rounded-full px-2 py-1 text-xs font-semibold", statusClass(row.status))}>{displayStatus(row.status)}</span>
                </div>
                <p className="text-sm font-semibold [overflow-wrap:anywhere]">{client?.name ?? "Client unavailable"}<span className="mt-0.5 block font-normal text-muted-foreground">{client?.assignedToEmployeeName && client.assignedToEmployeeName !== "Unassigned" ? `Owner ${client.assignedToEmployeeName}` : "Unassigned"}</span></p>
                <dl className="grid grid-cols-2 gap-3 text-sm">
                  <MobileShipmentFact label="Consignor" value={text(row,"consignor","origin")} />
                  <MobileShipmentFact label="Consignee" value={text(row,"consignee","destination")} />
                  <MobileShipmentFact label="No. of box" value={text(row,"pieces","box_count")} />
                  <MobileShipmentFact label="Recorded weight" value={shipmentWeightLabel(row.raw??{})} />
                  <MobileShipmentFact label="Booking date" value={dateText(text(row,"created_at","booking_date","booked_at"))} />
                  <MobileShipmentFact label="ETA" value={dateText(text(row,"edd","eta"))} />
                  <MobileShipmentFact label="Courier" value={text(row,"provider")} />
                </dl>
                <details className="rounded-lg border border-border">
                  <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-semibold">Shipment addresses</summary>
                  <dl className="space-y-3 border-t border-border p-3 text-sm">
                    <MobileShipmentFact label="Origin address" value={addressText(row,"origin_address","origin_address_json")} />
                    <MobileShipmentFact label="Destination address" value={addressText(row,"destination_address","destination_address_json")} />
                  </dl>
                </details>
                <label className="flex min-h-11 items-center gap-3 text-sm font-medium"><input type="checkbox" aria-label={`Select shipment card ${reference(row)}`} checked={selectedIds.has(row.id)} onChange={() => toggleShipment(row.id)} className="size-5 shrink-0" />Select shipment</label>
              </li>;
            })}
          </ul>
        </div>
        <table className="hidden w-full min-w-[1420px] text-left text-xs lg:table"><thead className="sticky top-0 z-10 bg-muted/95 text-xs uppercase tracking-wider text-muted-foreground backdrop-blur"><tr><th className="w-10 px-4 py-3"><input type="checkbox" aria-label="Select all visible shipments" checked={allVisibleSelected} onChange={toggleAll} /></th>{columns.map((column) => <th key={column.key} aria-sort={sort.key === column.key ? (sort.direction === "asc" ? "ascending" : "descending") : "none"} className="px-4 py-3 font-semibold"><button type="button" onClick={() => sortBy(column.key)} className="inline-flex items-center gap-1 hover:text-foreground">{column.label}{sort.key === column.key ? (sort.direction === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />) : <span aria-hidden="true">↕</span>}</button></th>)}</tr></thead>
          <tbody className="divide-y divide-border/70">{filtered.map((row) => { const origin = text(row, "consignor", "origin"); const destination = text(row, "consignee", "destination"); const originAddress = addressText(row, "origin_address", "origin_address_json"); const destinationAddress = addressText(row, "destination_address", "destination_address_json"); const client = clientById.get(String(row.raw?.client_id ?? "")); return <tr key={row.id} onClick={() => openTracking(row)} className="cursor-pointer transition hover:bg-accent/30 focus-within:bg-accent/30"><td className="px-4 py-3" onClick={(event) => event.stopPropagation()}><input type="checkbox" aria-label={`Select shipment ${reference(row)}`} checked={selectedIds.has(row.id)} onChange={() => toggleShipment(row.id)} /></td><td className="px-4 py-3 font-mono font-semibold"><button type="button" onClick={(event) => { event.stopPropagation(); openTracking(row); }} className="inline-flex items-center gap-1.5 text-primary hover:underline" aria-label={`Open tracking for shipment ${reference(row)}`}>{reference(row)}<PackageSearch className="size-3.5" /></button></td><td className="whitespace-nowrap px-4 py-3 text-muted-foreground">{dateText(text(row, "created_at", "booking_date", "booked_at"))}</td><td className="max-w-[170px] px-4 py-3 font-medium" title={client?.name ?? "Client unavailable"}><span className="block truncate">{client?.name ?? "Client unavailable"}</span><span className="mt-1 block truncate text-xs font-normal text-muted-foreground" title={client?.assignedToEmployeeName ?? "No employee assigned"}>{client?.assignedToEmployeeName && client.assignedToEmployeeName !== "Unassigned" ? `Owner ${client.assignedToEmployeeName}` : "Unassigned"}</span></td><td className="max-w-[190px] px-4 py-3 font-medium" title={origin}><span className="block truncate">{origin}</span><span className="mt-1 block truncate text-xs font-normal text-muted-foreground">{originAddress}</span></td><td className="max-w-[190px] px-4 py-3 font-medium" title={destination}><span className="block truncate">{destination}</span><span className="mt-1 block truncate text-xs font-normal text-muted-foreground">{destinationAddress}</span></td><td className="px-4 py-3">{text(row, "pieces", "box_count")}</td><td className="px-4 py-3">{shipmentWeightLabel(row.raw??{})}</td><td className="px-4 py-3 uppercase">{text(row, "provider")}</td><td className="whitespace-nowrap px-4 py-3">{dateText(text(row, "edd", "eta"))}</td><td className="px-4 py-3"><span className={cn("rounded-full px-2 py-1 text-xs font-semibold", statusClass(row.status))}>{displayStatus(row.status)}</span></td></tr>; })}</tbody></table>
        {loadingMore && <p className="p-3 text-center text-sm text-muted-foreground">Loading more shipments…</p>}
        {!filtered.length && !loading && <div className="grid min-h-48 place-items-center p-6 text-center text-sm text-muted-foreground">{hasMore ? "No matching shipments on the loaded pages. Load more or use control center search." : "No matching production shipments."}</div>}
        {hasMore && !loadingMore && <button type="button" onClick={onLoadMore} className="m-3 min-h-11 rounded-lg border border-border px-3 text-sm font-semibold hover:bg-muted">Load more shipments</button>}
      </div>}
    </section>
  </div>;
}

function MobileShipmentFact({label,value}:{label:string;value:string}) {
  return <div className="min-w-0"><dt className="text-xs font-medium text-muted-foreground">{label}</dt><dd className="mt-0.5 font-medium [overflow-wrap:anywhere]">{value}</dd></div>;
}
