"use client";
import ApiAccessReview from "@/components/admin/api-access-review";
import { clientLabelById } from "@/lib/client-identity";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { BarChart3, Check, LifeBuoy, Package, Plus, Search, Settings2, ShieldCheck, Truck, Users, Wallet, X } from "lucide-react";
import { useAdmin } from "@/components/admin/admin-provider";
import { EmptyState, Field, Modal, StatusBadge, inputClass } from "@/components/admin/ui";
import Dropdown from "@/components/ui/dropdown";
import type { AdminNavItem } from "@/lib/admin-navigation";
import { isExplicitTestEmployee } from "@/lib/admin-domain";
import { invoiceRow, financeRequest, financeMoney, financeApprovalAllowed, financeApprovalNotice } from "@/lib/finance-approval";
import { cn } from "@/lib/utils";
import { csvRows } from "@/lib/csv";
import { getTicketSlaState, isTicketSlaAttention } from "@/lib/ticket-sla";
import { selectedVisibleRecord, TicketReplyAttempts } from "@/lib/ticket-thread";
import MasterTicketConversation from "@/components/admin/master-ticket-conversation";
import { pssApi, getPssActor } from "@/lib/pss-api";
import type { MasterShipmentRow } from "@/components/admin/master-shipment-workspace-client-v2";

function WorkspaceChunkLoading() { return <div role="status" aria-label="Loading selected workspace" className="min-h-48 animate-pulse rounded-xl border border-border bg-muted/40 p-4 text-sm text-muted-foreground">Loading selected workspace…</div>; }
const CreditReceiptPanel = dynamic(() => import("@/components/admin/credit-receipt-panel"), { loading: WorkspaceChunkLoading });
const MasterTrackingWorkspace = dynamic(() => import("@/components/admin/master-tracking-workspace"), { loading: WorkspaceChunkLoading });
const MasterBookingWorkspace = dynamic(() => import("@/components/admin/master-booking-workspace"), { loading: WorkspaceChunkLoading });
const MasterPickupForm = dynamic(() => import("@/components/admin/master-pickup-form"), { loading: WorkspaceChunkLoading });
const MarginWorkspace = dynamic(() => import("@/components/admin/margin-workspace"), { loading: WorkspaceChunkLoading });
const MasterShipmentWorkspace = dynamic(() => import("@/components/admin/master-shipment-workspace-client-v2"), { loading: WorkspaceChunkLoading });

type Tone = "neutral" | "positive" | "warning" | "critical" | "navy";
type Props = { module: Omit<AdminNavItem, "icon"> };
type ClientSummary = { id: string; name: string; code?: string; city?: string; assignedToEmployeeId?: string; status?: string; shipmentVolume?: number | null };
type CourierPolicy = {
  id: string;
  provider: string;
  account_name: string;
  account_type?: string;
  client_id?: string | null;
  status: string;
  enabled?: boolean;
  configured?: boolean;
  explicitly_configured?: boolean;
  priority?: number;
  confidence_score?: number;
  rate_card_id?: string | null;
  notes?: string | null;
  policy_updated_at?: string | null;
  policy_exists?: boolean;
  activation_status?: string;
  available_for_clients?: number;
  booking_enabled?: number;
  tracking_enabled?: number;
  quotes_enabled?: number;
  health_status?: string;
  eligible_for_booking?: boolean;
  eligible_for_tracking?: boolean;
  eligible_for_quotes?: boolean;
  blockers?: string[];
};
type CourierAccessRow = CourierPolicy & { clientId: string; clientName: string };

const routeMeta: Record<string, { eyebrow: string; primary: string; description?: string }> = {
  "/alerts-attention": { eyebrow: "Attention queue", primary: "Acknowledge selected" },
  "/operations/shipments": { eyebrow: "Shipment register", primary: "Export shipments" },
  "/operations/bookings": { eyebrow: "Booking desk", primary: "New booking" },
  "/operations/tracking": { eyebrow: "Movement control", primary: "Refresh tracking" },
  "/operations/pickups": { eyebrow: "Pickup control", primary: "Schedule pickup" },
  "/operations/returns": { eyebrow: "RTO desk", primary: "Request return" },
  "/operations/exceptions": { eyebrow: "Exception desk", primary: "Create exception" },
  "/clients": { eyebrow: "Client directory", primary: "Add client" },
  "/clients/onboarding": { eyebrow: "Verification queue", primary: "Start onboarding" },
  "/clients/activity": { eyebrow: "Client timeline", primary: "Export activity" },
  "/departments": { eyebrow: "Organization map", primary: "Create department" },
  "/tasks": { eyebrow: "Work queue", primary: "Create task" },
  "/employee-activity": { eyebrow: "Activity ledger", primary: "Export activity" },
  "/support/tickets": { eyebrow: "Support inbox", primary: "New ticket" },
  "/support/sla-escalations": { eyebrow: "SLA monitor", primary: "Escalate selected" },
  "/finance/wallets": { eyebrow: "Wallet control", primary: "Record adjustment" },
  "/finance/billing-invoices": { eyebrow: "Invoice desk", primary: "Create manual invoice" },
  "/finance/transactions": { eyebrow: "Transaction ledger", primary: "Export ledger" },
  "/finance/weight-reconciliation": { eyebrow: "Weight disputes · read only", primary: "Refresh weights" },
  "/finance/margins": { eyebrow: "Profitability desk", primary: "Refresh margins" },
  "/insights/analytics": { eyebrow: "Analytics studio", primary: "Refresh analysis" },
  "/insights/reports": { eyebrow: "Report catalogue", primary: "Generate report" },
  "/insights/performance": { eyebrow: "Performance center", primary: "Refresh scorecards" },
  "/automation/workflow-rules": { eyebrow: "Workflow builder", primary: "Create rule" },
  "/automation/notification-rules": { eyebrow: "Notification routing", primary: "Create rule" },
  "/automation/scheduled-jobs": { eyebrow: "Job monitor", primary: "Run selected job" },
  "/integrations/couriers": { eyebrow: "Courier health", primary: "Create provider account" },
  "/integrations/channels": { eyebrow: "Channel health", primary: "Check channels" },
  "/integrations/api-webhooks": { eyebrow: "Developer access", primary: "Create credential" },
  "/system/security-sessions": { eyebrow: "Security monitor", primary: "Revoke selected" },
  "/system/notifications": { eyebrow: "Notification center", primary: "Mark all read" },
  "/system/settings": { eyebrow: "Platform controls", primary: "Save settings" },
};

const supportedWorkspaceWrites = new Set([
  "/operations/bookings",
  "/operations/pickups",
  "/operations/returns",
  "/operations/exceptions",
  "/tasks",
  "/departments",
  "/alerts-attention",
  "/support/tickets",
  "/support/sla-escalations",
  "/clients",
  "/clients/onboarding",
  "/finance/wallets",
  "/finance/billing-invoices",
  "/integrations/couriers",
  "/integrations/api-webhooks",
  "/system/notifications",
]);

function hasSupportedWorkspaceWrite(href: string) { return supportedWorkspaceWrites.has(href); }
function hasSupportedRecordAction(href: string) { return href === "/system/security-sessions"; }

function tone(status: string): Tone { return /critical|breached|failed|delayed|escalated|high|hold|disconnected/i.test(status) ? "critical" : /pending|review|warning|assigned|in progress|degraded|stale|due/i.test(status) ? "warning" : /delivered|approved|paid|active|healthy|connected|resolved|settled|ready|collected/i.test(status) ? "positive" : "neutral"; }
function clientName(id: string, clients: { id: string; name: string; code?: string }[]) { return clientLabelById(id,clients); }
function employeeName(id: string, employees: { id: string; name: string }[]) { if (!id.trim()) return "Unassigned"; return employees.find((employee) => employee.id === id)?.name ?? "Owner unavailable"; }
function dataSourceLabel(href: string) {
  if (href === "/clients") return "Supabase client_accounts";
  if (href === "/clients/onboarding") return "Supabase client KYC profile and documents";
  if (href === "/system/security-sessions") return "Supabase Auth session";
  if (href === "/integrations/couriers") return "Cloudflare Worker provider state";
  if (href === "/integrations/api-webhooks") return "Cloudflare D1 integration records";
  if (href === "/clients/activity" || href === "/employee-activity") return "Cloudflare D1 activity records";
  return "Cloudflare D1 production record";
}
export default function MasterModuleWorkspace({ module }: Props) {
  const { clients, employees } = useAdmin();
  const router = useRouter();
  const searchParams = useSearchParams();
  const meta = routeMeta[module.href] ?? { eyebrow: "Master workspace", primary: "Create record" };
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [replyAttempts] = useState(() => new TicketReplyAttempts(() => crypto.randomUUID()));
  const pendingFinance = useRef(new Map<string, string>());
  const [modal, setModal] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [credentialSecret, setCredentialSecret] = useState<{ id: string; secret: string } | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [liveRows, setLiveRows] = useState<Row[]>([]);
  const [liveRowsLoading, setLiveRowsLoading] = useState(true);
  const [liveRowsError, setLiveRowsError] = useState<string | null>(null);
  const [shipmentOffset, setShipmentOffset] = useState(0);
  const [shipmentHasMore, setShipmentHasMore] = useState(false);
  const [shipmentLoadingMore, setShipmentLoadingMore] = useState(false);
  const [shipmentTotal, setShipmentTotal] = useState<number | null>(null);
  const [shipmentStatusCounts, setShipmentStatusCounts] = useState<Record<string, number>>({});
  const [ticketMetrics, setTicketMetrics] = useState<{ total: number | null; open: number | null; attention: number | null }>({ total: null, open: null, attention: null });
  const [ticketOffset, setTicketOffset] = useState(0);
  const [ticketHasMore, setTicketHasMore] = useState(false);
  const [ticketLoadingMore, setTicketLoadingMore] = useState(false);
  const [activityOffset, setActivityOffset] = useState(0);
  const [activityTotal, setActivityTotal] = useState<number | null>(null);
  const [activityHasMore, setActivityHasMore] = useState(false);
  const [activityLoadingMore, setActivityLoadingMore] = useState(false);
  const [financePages, setFinancePages] = useState<FinancePageState>({ wallet: { offset: 0, total: null, hasMore: false }, billing: { offset: 0, total: null, hasMore: false } });
  const [financeLoadingMore, setFinanceLoadingMore] = useState(false);
  const [shipmentEdit, setShipmentEdit] = useState<{ id: string; values: ShipmentEditValues } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const integrationWorkspace = module.href === "/integrations/api-webhooks";
  const [integrationKind, setIntegrationKind] = useState<"keys" | "webhooks" | "requests">("keys");
  const [integrationSearch, setIntegrationSearch] = useState("");
  const [integrationClient, setIntegrationClient] = useState("");
  const [integrationStatus, setIntegrationStatus] = useState("");
  const [integrationCursors, setIntegrationCursors] = useState<(string | null)[]>([null]);
  const [integrationNext, setIntegrationNext] = useState<string | null>(null);
  const integrationCursor = integrationCursors.at(-1) ?? null;
  function resetIntegrationPage() {
    setIntegrationCursors([null]); setIntegrationNext(null); setSelectedId(null); setLiveRows([]);
  }
  function moveIntegrationPage(direction: "next" | "previous") {
    if (liveRowsLoading) return;
    if (direction === "next" && integrationNext) setIntegrationCursors(current => [...current, integrationNext]);
    else if (direction === "previous" && integrationCursors.length > 1) setIntegrationCursors(current => current.slice(0,-1));
    else return;
    setIntegrationNext(null); setSelectedId(null); setLiveRows([]);
  }
  const [actionInFlight, setActionInFlight] = useState(false);
  const [courierSearch, setCourierSearch] = useState("");
  const [courierAccessRows, setCourierAccessRows] = useState<CourierAccessRow[]>([]);
  const [courierAccessLoading, setCourierAccessLoading] = useState(false);
  const [courierAccessError, setCourierAccessError] = useState<string | null>(null);
  const [enabledCourierOptions, setEnabledCourierOptions] = useState<string[]>([]);
  const shipmentQueryId = searchParams.get("shipment")?.trim() ?? "";
  const courierOptions = module.href === "/operations/bookings" || module.href === "/system/settings" ? enabledCourierOptions : [];

  useEffect(() => {
    if (module.href !== "/operations/bookings" && module.href !== "/system/settings") return;
    let active = true;
    void pssApi<{ data: Record<string, { enabled?: boolean }> }>("/v1/provider-capabilities")
      .then((result) => { if (active) setEnabledCourierOptions(Object.entries(result.data ?? {}).filter(([, capability]) => capability.enabled).map(([provider]) => provider)); })
      .catch(() => { if (active) setEnabledCourierOptions([]); });
    return () => { active = false; };
  }, [module.href]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => { if (active) { setLiveRowsLoading(true); setLiveRowsError(null); if (["/finance/wallets", "/finance/billing-invoices", "/finance/transactions"].includes(module.href)) { setFinancePages({ wallet: { offset: 0, total: null, hasMore: false }, billing: { offset: 0, total: null, hasMore: false } }); setFinanceLoadingMore(false); } if (module.href === "/employee-activity" || module.href === "/clients/activity") { setActivityOffset(0); setActivityTotal(null); setActivityHasMore(false); setActivityLoadingMore(false); } if (module.href === "/support/tickets" || module.href === "/support/sla-escalations") { setTicketMetrics({ total: null, open: null, attention: null }); setTicketOffset(0); setTicketHasMore(false); } } });
    const recordRows = (items: Array<Record<string, unknown>>) => items.map((item) => {
      const reference = item.reference ?? item.tracking_number ?? item.provider_reference ?? item.awb ?? item.id;
      const route = [item.origin, item.destination].filter((value) => typeof value === "string" && value.trim()).join(" → ");
      const provider = typeof item.provider === "string" && item.provider.trim() ? item.provider : "";
      const fallbackDetail = [route, provider].filter(Boolean).join(" · ");
      const isTicket = module.href === "/support/tickets" || module.href === "/support/sla-escalations";
      const createdAt = typeof item.created_at === "string" ? Date.parse(item.created_at) : NaN;
      const ticketAge = isTicket && Number.isFinite(createdAt) ? `${Math.floor(Math.max(0, Date.now() - createdAt) / 3_600_000)}h old` : "Age unavailable";
      const assignee = isTicket ? employeeName(String(item.assigned_to_user_id ?? ""), employees) : "";
      const priority = isTicket ? String(item.priority ?? "normal").replaceAll("_", " ") : "";
      const slaState = isTicket ? getTicketSlaState({ status: item.status, slaDueAt: item.sla_due_at, escalationState: item.escalation_state }).replaceAll("_", " ") : "";
      const ticketMeta = isTicket
        ? [item.created_at ? new Date(String(item.created_at)).toLocaleString() : "Created time unavailable", assignee, `${priority} priority`, ticketAge, `SLA ${slaState}`].join(" · ")
        : String(item.meta ?? item.created_at ?? item.updated_at ?? "");
      return {
        id: String(item.id ?? reference),
        title: String(item.title ?? item.name ?? reference ?? "Production record"),
        detail: String(item.detail ?? item.description ?? item.subject ?? fallbackDetail),
        status: isTicket ? String(item.status ?? "open").replaceAll("_", " ") : String(item.status ?? "pending"),
        meta: ticketMeta,
        raw: item,
      };
    });
    const walletRows = (items: Array<Record<string, unknown>>) => items.map((item) => ({ id: String(item.id), title: `${String(item.type ?? "adjustment")} · ₹${Number(item.amount ?? 0).toLocaleString("en-IN")}`, detail: `${String(item.client_id ?? "Client")} · ${String(item.reference ?? "No reference")}`, status: String(item.status ?? "pending"), meta: `Balance after: ₹${Number(item.balance_after ?? 0).toLocaleString("en-IN")} · ${String(item.created_at ?? "")}`, raw: item }));
    if (integrationWorkspace) {
      const params = new URLSearchParams({ kind: integrationKind });
      if (integrationSearch) params.set("search", integrationSearch);
      if (integrationStatus) params.set("status", integrationStatus);
      if (integrationClient && integrationKind !== "webhooks") params.set("client_id", integrationClient);
      if (integrationCursor) params.set("cursor", integrationCursor);
      void Promise.resolve().then(() => { if (active) { setLiveRows([]); setIntegrationNext(null); setSelectedId(null); } });
      void pssApi<{ data: Array<Record<string, unknown>>; pagination?: { limit?: number; has_more?: boolean; next_cursor?: string | null } }>(`/v1/integration-workspace?${params.toString()}`, { cache: "no-store" })
        .then(result => {
          if (!active) return;
          // A Worker without the new route or a malformed response must fail closed, never request the old unbounded feed.
          if (!Array.isArray(result.data) || result.data.length > 50 || result.pagination?.limit !== 50 || typeof result.pagination.has_more !== "boolean" || (result.pagination.has_more && typeof result.pagination.next_cursor !== "string")) throw new Error("Invalid integration workspace page.");
          const nextRows: Row[] = result.data.map(item => {
            const id = String(item.id);
            const status = String(item.status);
            if (integrationKind === "keys") return { id, title: String(item.name), detail: `${item.key_prefix} · ${item.client_id ? clientName(String(item.client_id), clients) : "Client-scoped API key"}`, status, meta: item.last_used_at ? `Last used ${item.last_used_at}` : item.expires_at ? `Expires ${item.expires_at}` : `Created ${item.created_at ?? "recently"}` };
            if (integrationKind === "webhooks") return { id: `webhook-${id}`, title: `${item.provider} webhook`, detail: `${item.event_type} · ${item.event_id}${status === "received" ? " · Awaiting matching PSS shipment" : status === "ignored" ? " · Rejected by transition or replay guard" : ""}`, status, meta: item.processed_at ? `Processed ${item.processed_at}` : `Received ${item.created_at ?? "recently"}` };
            return { id: `integration-${id}`, title: `${item.provider} ${item.operation}`, detail: String(item.error_code ?? "Provider request"), status, meta: String(item.updated_at ?? "Recently updated") };
          });
          setLiveRows(nextRows); setIntegrationNext(result.pagination.has_more ? result.pagination.next_cursor ?? null : null); setLiveRowsLoading(false);
        })
        .catch(error => { if (active) { setLiveRows([]); setIntegrationNext(null); setLiveRowsLoading(false); setLiveRowsError(error instanceof Error ? error.message : "Integration records could not be loaded."); } });
      return () => { active = false; };
    }
    const isShipmentModule = module.href === "/operations/shipments" || module.href === "/operations/tracking";
    if (isShipmentModule) {
      const search = shipmentQueryId ? `&search=${encodeURIComponent(shipmentQueryId)}` : "";
      void pssApi<{ data: Array<Record<string, unknown>>; pagination?: ShipmentPagination }>(`/v1/shipments?view=tracking&limit=50&offset=0${search}`)
        .then((result) => { if (!active) return; const data = result.data ?? []; setLiveRows(recordRows(data)); setShipmentOffset(Number(result.pagination?.next_offset ?? data.length)); setShipmentHasMore(Boolean(result.pagination?.has_more)); setShipmentTotal(typeof result.pagination?.total === "number" && Number.isFinite(result.pagination.total) ? result.pagination.total : null); setShipmentStatusCounts(result.pagination?.status_counts ?? {}); setLiveRowsLoading(false); })
        .catch((error) => { if (active) { setLiveRows([]); setLiveRowsLoading(false); setLiveRowsError(error instanceof Error ? error.message : "Production records could not be loaded."); } });
      return () => { active = false; };
    }
    const isActivityModule = module.href === "/employee-activity" || module.href === "/clients/activity";
    if (isActivityModule) {
      void pssApi<{ data: Array<Record<string, unknown>>; pagination?: ActivityPagination }>("/v1/activity?limit=100&offset=0")
        .then((result) => {
          if (!active) return;
          const data = result.data ?? [];
          setLiveRows(recordRows(data));
          setActivityOffset(Number(result.pagination?.next_offset ?? data.length));
          setActivityTotal(typeof result.pagination?.total === "number" ? result.pagination.total : null);
          setActivityHasMore(Boolean(result.pagination?.has_more));
          setLiveRowsLoading(false);
        })
        .catch((error) => { if (active) { setLiveRows([]); setLiveRowsLoading(false); setLiveRowsError(error instanceof Error ? error.message : "Activity records could not be loaded."); } });
      return () => { active = false; };
    }
    if (module.href === "/finance/weight-reconciliation") {
      void pssApi<{data: Array<Record<string,unknown>>}>("/v1/weight-reconciliation", { cache: "no-store" })
        .then(({data}) => {
          if (!active) return;
          if (!Array.isArray(data)) throw Error("Weight records unavailable.");
          setLiveRows(data.map(item => {
            if (!item?.id || !item.client_id) throw Error("Missing weight record or client identifier.");
            const refs = [...new Set([item.lr_number,item.master_awb,item.tracking_number,item.shipment_pss_reference].filter(Boolean))];
            return {
              id: String(item.id),
              title: [clientName(String(item.client_id), clients), ...refs, !refs.length && item.shipment_id].filter(Boolean).join(" · "),
              detail: [item.status, item.ticket_id, item.ticket_reason, item.shipment_id, item.id].filter(Boolean).join(" · "),
              status: String(item.ticket_status || (item.ticket_id ? "Unknown ticket status" : "No ticket")),
              meta: kg(item.initial_billable_weight_kg) + " → " + kg(item.billable_weight_kg),
              raw: item,
            };
          }));
          setLiveRowsLoading(false);
        })
        .catch(error => {
          if (!active) return;
          setLiveRows([]); setLiveRowsLoading(false);
          setLiveRowsError(error instanceof Error ? error.message : "Unable to load weight records.");
        });
      return () => { active = false; };
    }
    const financeRoute = ["/finance/wallets", "/finance/billing-invoices", "/finance/transactions"].includes(module.href);
    if (financeRoute) {
      const walletRequest = module.href !== "/finance/billing-invoices"
        ? pssApi<FinancePageResponse>("/v1/wallet?limit=100&offset=0")
        : Promise.resolve(null);
      const billingRequest = module.href !== "/finance/wallets"
        ? pssApi<FinancePageResponse>("/v1/billing?limit=100&offset=0")
        : Promise.resolve(null);
      void Promise.allSettled([walletRequest, billingRequest]).then(([walletSettled, billingSettled]) => {
        if (!active) return;
        const walletResult = walletSettled.status === "fulfilled" ? walletSettled.value : null;
        const billingResult = billingSettled.status === "fulfilled" ? billingSettled.value : null;
        const failures = [walletSettled.status === "rejected" ? "Wallet" : "", billingSettled.status === "rejected" ? "Billing" : ""].filter(Boolean);
        const walletItems = walletResult?.data ?? [];
        const billingItems = billingResult?.data ?? [];
        const walletRowsLoaded = walletRows(walletItems);
        const billingRowsLoaded = billingItems.map(item => invoiceRow(item, clientName(String(item.client_id), clients)));
        const nextRows = module.href === "/finance/wallets"
          ? walletRowsLoaded
          : module.href === "/finance/billing-invoices"
            ? billingRowsLoaded
            : [...walletRowsLoaded.map((row) => ({ ...row, title: `Wallet · ${row.title}` })), ...billingRowsLoaded.map((row) => ({ ...row, title: `Billing · ${row.title}` }))].sort((a, b) => Date.parse(String(b.raw?.created_at ?? b.meta)) - Date.parse(String(a.raw?.created_at ?? a.meta)));
        setLiveRows(nextRows);
        setFinancePages({
          wallet: { offset: Number(walletResult?.pagination?.next_offset ?? walletItems.length), total: typeof walletResult?.pagination?.total === "number" ? walletResult.pagination.total : null, hasMore: Boolean(walletResult?.pagination?.has_more) },
          billing: { offset: Number(billingResult?.pagination?.next_offset ?? billingItems.length), total: typeof billingResult?.pagination?.total === "number" ? billingResult.pagination.total : null, hasMore: Boolean(billingResult?.pagination?.has_more) },
        });
        setLiveRowsError(failures.length ? `${failures.join(" and ")} records could not be loaded. Showing data from the available finance source; retry to refresh.` : null);
        setLiveRowsLoading(false);
      }).catch((error) => { if (active) { setLiveRows([]); setLiveRowsLoading(false); setLiveRowsError(error instanceof Error ? error.message : "Finance records could not be loaded."); } });
      return () => { active = false; };
    }
    const source = module.status !== "live"
      ? Promise.resolve([] as Row[])
      : module.href === "/operations/pickups"
        ? pssApi<{ data: Array<Record<string, unknown>> }>("/v1/pickups").then((result) => recordRows(result.data ?? []))
        : module.href === "/operations/returns"
          ? pssApi<{ data: Array<Record<string, unknown>> }>("/v1/returns").then((result) => recordRows(result.data ?? []))
          : module.href === "/operations/exceptions"
            ? pssApi<{ data: Array<Record<string, unknown>> }>("/v1/exceptions").then((result) => recordRows(result.data ?? []))
            : module.href === "/support/tickets" || module.href === "/support/sla-escalations"
              ? pssApi<{ data: Array<Record<string, unknown>>; pagination?: { total?: number; next_offset?: number; has_more?: boolean; status_counts?: Record<string, number> } }>("/v1/tickets?limit=100&offset=0").then((result) => { const counts = result.pagination?.status_counts ?? {}; if (active) { setTicketMetrics({ total: typeof result.pagination?.total === "number" ? result.pagination.total : null, open: typeof counts.open === "number" ? counts.open : null, attention: typeof counts.attention === "number" ? counts.attention : null }); setTicketOffset(Number(result.pagination?.next_offset ?? result.data?.length ?? 0)); setTicketHasMore(Boolean(result.pagination?.has_more)); } return recordRows(result.data ?? []); })
              : module.href === "/integrations/couriers"
      ? Promise.all([
          pssApi<{ data: Record<string, { configured?: boolean; enabled?: boolean; health?: string; last_error_code?: string | null; last_checked_at?: string | null; capabilities?: string[]; activation_blockers?: string[]; connection_test_ready?:boolean; tracking_account?:string|null }> }>("/v1/provider-capabilities"),
        pssApi<{ data: Array<{ id: string; provider: string; account_name: string; account_type: string; client_id?: string | null; status: string; activation_status?: string; available_for_clients?: number; booking_enabled?: number; tracking_enabled?: number; quotes_enabled?: number; health_status?: string }> }>("/v1/provider-accounts"),
      ]).then(([capabilities, accounts]) => [
        ...Object.entries(capabilities.data).map(([provider, value]) => ({ id: provider, raw: { enabled: value.enabled === true, blockers: value.activation_blockers ?? [], testReady:value.connection_test_ready===true, testAccount:value.tracking_account, operations: value.capabilities ?? [] }, title: provider[0].toUpperCase() + provider.slice(1), detail: `${(value.capabilities ?? []).join(" · ") || "No enabled capabilities"}${value.health && value.health !== "unknown" ? ` · ${value.health}` : ""}`, status: value.health === "degraded" ? "Degraded" : value.health === "pending" ? "Checking" : value.enabled ? "Enabled" : value.configured ? "Configured, disabled" : "Disabled", meta: value.last_error_code ? `Recent provider error ${value.last_error_code}` : value.last_checked_at ? `Last checked ${value.last_checked_at}` : value.enabled ? "Ready for provider calls" : (value.activation_blockers ?? ["provider_calls_disabled"]).join(" · ") })),
        ...accounts.data.map((account) => ({ id: `account-${account.id}`, raw: { provider: account.provider }, title: `${account.provider} · ${account.account_name}`, detail: `${account.account_type} · ${account.client_id ?? "Shared account"}`, status: account.activation_status ?? account.status, meta: `Booking ${account.booking_enabled === 1 ? "enabled" : "off"} · Client access ${account.available_for_clients === 1 ? "enabled" : "off"} · Health ${account.health_status ?? "unknown"}` })),
      ])
      : module.href === "/system/security-sessions"
        ? pssApi<{ data: Array<Record<string, unknown>> }>("/v1/security/sessions").then((result) => (result.data ?? []).map((item) => ({ id: String(item.id), title: item.current ? "Current Supabase session" : "Security session", detail: `User ${String(item.user_id ?? "")}`, status: String(item.status ?? "active"), meta: String(item.last_seen_at ?? "") })))
      : module.href === "/clients"
        ? fetch("/api/admin/client-membership").then(async (response) => { if (!response.ok) throw new Error("Unable to load the production client directory."); const result = await response.json() as { clients?: Array<{ id: string; legal_name: string; client_code?: string | null; status?: string | null }> }; return (result.clients ?? []).map((item) => ({ id: item.id, title: item.legal_name, detail: item.client_code ? `Client code ${item.client_code}` : "No client code", status: item.status === "active" ? "Active" : "On hold", meta: "Supabase client_accounts" })); })
      : module.href === "/alerts-attention" || module.href === "/system/notifications"
        ? pssApi<{ data: Array<Record<string, unknown>> }>("/v1/notifications").then((result) => (result.data ?? []).map((item) => ({ id: String(item.id), title: String(item.title ?? item.category ?? "Notification"), detail: String(item.message ?? item.description ?? ""), status: item.is_read ? "Read" : "Unread", meta: String(item.created_at ?? item.category ?? "") })))
      : module.href === "/tasks"
        ? pssApi<{ data: Array<Record<string, unknown>> }>("/v1/tasks").then((result) => recordRows(result.data ?? []))
      : module.href === "/departments"
        ? pssApi<{ data: Array<Record<string, unknown>> }>("/v1/departments").then((result) => (result.data ?? []).map((item) => ({ id: String(item.id), title: String(item.name ?? "Department"), detail: `Manager: ${String(item.manager_user_id ?? "Unassigned")}`, status: String(item.status ?? "active"), meta: `Capacity ${String(item.capacity_percent ?? 100)}%` })))
      : module.href === "/employee-activity" || module.href === "/clients/activity"
        ? pssApi<{ data: Array<Record<string, unknown>> }>("/v1/activity").then((result) => recordRows(result.data ?? []))
      : module.href === "/insights/reports" || module.href === "/insights/analytics" || module.href === "/insights/performance"
        ? pssApi<{ data: Array<Record<string, unknown>> }>("/v1/reports/shipments").then((result) => recordRows(result.data ?? []))
      : Promise.reject(new Error(`${module.label} has no connected production data source.`));
    void Promise.resolve().then(() => { if (active) setLiveRowsError(null); });
    void source
      .then((result) => { if (!active) return; setLiveRows(result as Row[]); setLiveRowsLoading(false); })
      .catch((error) => { if (active) { setLiveRows([]); setLiveRowsLoading(false); setLiveRowsError(error instanceof Error ? error.message : "Production records could not be loaded."); } });
    return () => { active = false; };
  }, [clients, employees, module.href, module.label, module.status, refreshKey, shipmentQueryId, integrationWorkspace, integrationKind, integrationSearch, integrationStatus, integrationClient, integrationCursor]);

  useEffect(() => {
    if (!shipmentQueryId || !liveRows.length || !["/operations/shipments", "/operations/tracking"].includes(module.href)) return;
    const matched = liveRows.find((row) => row.id === shipmentQueryId);
    if (matched) queueMicrotask(() => setSelectedId(matched.id));
  }, [liveRows, module.href, shipmentQueryId]);

  function openShipmentEditor(row: Row) {
    const raw = row.raw ?? {};
    setShipmentEdit({ id: row.id, values: { description: String(raw.description ?? ""), origin: String(raw.origin ?? ""), destination: String(raw.destination ?? ""), consignee: String(raw.consignee ?? ""), declared_value: String(raw.declared_value ?? ""), pieces: String(raw.pieces ?? "") } });
  }

  async function saveShipmentEdit(values: ShipmentEditValues) {
    if (!shipmentEdit) return;
    setActionInFlight(true);
    try {
      const payload = Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim() !== "").map(([key, value]) => [key, ["total_weight_kg", "declared_value", "pieces"].includes(key) ? Number(value) : value]));
      await pssApi(`/v1/shipments/${encodeURIComponent(shipmentEdit.id)}`, { method: "PATCH", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify(payload) });
      setShipmentEdit(null);
      setNotice(`Shipment ${shipmentEdit.id} was updated in production.`);
      setRefreshKey((value) => value + 1);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Unable to update the shipment.");
    } finally {
      setActionInFlight(false);
    }
  }

  function loadMoreRecords() {
    const financeRoute = ["/finance/wallets", "/finance/billing-invoices", "/finance/transactions"].includes(module.href);
    if (financeRoute) {
      if (financeLoadingMore) return;
      const sources = (module.href === "/finance/wallets" ? ["wallet"] : module.href === "/finance/billing-invoices" ? ["billing"] : ["wallet", "billing"]) as Array<keyof FinancePageState>;
      const pendingSources = sources.filter((source) => financePages[source].hasMore);
      if (!pendingSources.length) return;
      setFinanceLoadingMore(true);
      const requests = pendingSources.map(async (source) => {
        const page = financePages[source];
        const endpoint = source === "wallet" ? "/v1/wallet" : "/v1/billing";
        const result = await pssApi<FinancePageResponse>(`${endpoint}?limit=100&offset=${page.offset}`);
        const nextRows = source === "wallet"
          ? result.data.map((item) => ({ id: String(item.id), title: `${String(item.type ?? "adjustment")} · ₹${Number(item.amount ?? 0).toLocaleString("en-IN")}`, detail: `${String(item.client_id ?? "Client")} · ${String(item.reference ?? "No reference")}`, status: String(item.status ?? "pending"), meta: `Balance after: ₹${Number(item.balance_after ?? 0).toLocaleString("en-IN")} · ${String(item.created_at ?? "")}`, raw: item }))
          : result.data.map((item) => { const row = invoiceRow(item, clientName(String(item.client_id), clients)); return module.href === "/finance/transactions" ? { ...row, title: `Billing · ${row.title}` } : row; });
        if (source === "wallet" && module.href === "/finance/transactions") for (const row of nextRows) row.title = `Wallet · ${row.title}`;
        setLiveRows((current) => {
          const combined = [...current, ...nextRows.filter((row) => !current.some((existing) => existing.id === row.id))];
          return module.href === "/finance/transactions" ? combined.sort((a, b) => Date.parse(String(b.raw?.created_at ?? "")) - Date.parse(String(a.raw?.created_at ?? ""))) : combined;
        });
        setFinancePages((current) => ({ ...current, [source]: { offset: Number(result.pagination?.next_offset ?? page.offset + result.data.length), total: typeof result.pagination?.total === "number" ? result.pagination.total : current[source].total, hasMore: Boolean(result.pagination?.has_more) } }));
      });
      void Promise.all(requests).catch((error) => setLiveRowsError(error instanceof Error ? error.message : "More finance records could not be loaded.")).finally(() => setFinanceLoadingMore(false));
      return;
    }
    const isActivityModule = module.href === "/employee-activity" || module.href === "/clients/activity";
    if (isActivityModule) {
      if (!activityHasMore || activityLoadingMore) return;
      setActivityLoadingMore(true);
      void pssApi<{ data: Array<Record<string, unknown>>; pagination?: ActivityPagination }>(`/v1/activity?limit=100&offset=${activityOffset}`)
        .then((result) => {
          const nextRows = recordRowsForList(result.data ?? []);
          setLiveRows((current) => [...current, ...nextRows.filter((row) => !current.some((existing) => existing.id === row.id))]);
          setActivityOffset(Number(result.pagination?.next_offset ?? activityOffset + nextRows.length));
          setActivityTotal(typeof result.pagination?.total === "number" ? result.pagination.total : activityTotal);
          setActivityHasMore(Boolean(result.pagination?.has_more));
        })
        .catch((error) => setLiveRowsError(error instanceof Error ? error.message : "More activity records could not be loaded."))
        .finally(() => setActivityLoadingMore(false));
      return;
    }
    const isTicketModule = module.href === "/support/tickets" || module.href === "/support/sla-escalations";
    if (isTicketModule) {
      if (!ticketHasMore || ticketLoadingMore) return;
      setTicketLoadingMore(true);
      void pssApi<{ data: Array<Record<string, unknown>>; pagination?: { total?: number; next_offset?: number; has_more?: boolean; status_counts?: Record<string, number> } }>(`/v1/tickets?limit=100&offset=${ticketOffset}`)
        .then((result) => {
          const nextRows = recordRowsForList(result.data ?? []);
          setLiveRows((current) => [...current, ...nextRows.filter((row) => !current.some((existing) => existing.id === row.id))]);
          const counts = result.pagination?.status_counts ?? {};
          setTicketMetrics({ total: typeof result.pagination?.total === "number" ? result.pagination.total : null, open: typeof counts.open === "number" ? counts.open : null, attention: typeof counts.attention === "number" ? counts.attention : null });
          setTicketOffset(Number(result.pagination?.next_offset ?? ticketOffset + nextRows.length));
          setTicketHasMore(Boolean(result.pagination?.has_more));
        })
        .catch((error) => setLiveRowsError(error instanceof Error ? error.message : "More tickets could not be loaded."))
        .finally(() => setTicketLoadingMore(false));
      return;
    }
    const isShipmentModule = module.href === "/operations/shipments" || module.href === "/operations/tracking";
    if (!isShipmentModule || !shipmentHasMore || shipmentLoadingMore) return;
    setShipmentLoadingMore(true);
    const search = shipmentQueryId ? `&search=${encodeURIComponent(shipmentQueryId)}` : "";
    void pssApi<{ data: Array<Record<string, unknown>>; pagination?: ShipmentPagination }>(`/v1/shipments?view=tracking&limit=50&offset=${shipmentOffset}${search}`)
      .then((result) => {
        const nextRows = (result.data ?? []).map((item) => {
          const reference = item.reference ?? item.tracking_number ?? item.provider_reference ?? item.awb ?? item.id;
          const route = [item.origin, item.destination].filter((value) => typeof value === "string" && value.trim()).join(" → ");
          const provider = typeof item.provider === "string" && item.provider.trim() ? item.provider : "";
          return { id: String(item.id ?? reference), title: String(item.title ?? item.name ?? reference ?? "Production record"), detail: String(item.detail ?? item.description ?? item.subject ?? [route, provider].filter(Boolean).join(" · ")), status: String(item.status ?? "pending"), meta: String(item.meta ?? item.created_at ?? item.updated_at ?? ""), raw: item };
        });
        setLiveRows((current) => [...current, ...nextRows.filter((row) => !current.some((existing) => existing.id === row.id))]);
        if (result.pagination?.total !== undefined) setShipmentTotal(Number(result.pagination.total));
        if (result.pagination?.status_counts) setShipmentStatusCounts(result.pagination.status_counts);
        setShipmentOffset(Number(result.pagination?.next_offset ?? shipmentOffset + nextRows.length));
        setShipmentHasMore(Boolean(result.pagination?.has_more));
      })
      .catch((error) => setLiveRowsError(error instanceof Error ? error.message : "More shipment records could not be loaded."))
      .finally(() => setShipmentLoadingMore(false));
  }

  useEffect(() => {
    if (module.href !== "/integrations/couriers") {
      queueMicrotask(() => {
        setCourierAccessRows([]);
        setCourierAccessLoading(false);
        setCourierAccessError(null);
      });
      return;
    }
    let active = true;
    void Promise.resolve().then(() => { if (active) { setCourierAccessLoading(true); setCourierAccessError(null); } });
    if (!clients.length) {
      queueMicrotask(() => { if (active) { setCourierAccessRows([]); setCourierAccessLoading(false); } });
      return () => { active = false; };
    }
    // Keep the provider-policy queue bounded as the client list grows.
    const queue = clients.values();
    async function readAssignments() {
      const group: CourierAccessRow[] = [];
      for (const client of queue) {
        if (!active) break;
        const result = await pssApi<{ data: CourierPolicy[] }>(`/v1/provider-account-policies?client_id=${encodeURIComponent(client.id)}`);
        for (const policy of result.data ?? []) {
          group.push({ ...policy, clientId: client.id, clientName: clientName(client.id, clients) });
        }
      }
      return group;
    }
    void Promise.all(Array.from({ length: Math.min(4, clients.length) }, readAssignments))
      .then((groups) => {
        if (!active) return;
        setCourierAccessRows(groups.flat().sort((a, b) => `${a.clientName} ${a.provider} ${a.account_name}`.localeCompare(`${b.clientName} ${b.provider} ${b.account_name}`)));
        setCourierAccessLoading(false);
      })
      .catch((error) => {
        if (!active) return;
        setCourierAccessRows([]);
        setCourierAccessLoading(false);
        setCourierAccessError(error instanceof Error ? error.message : "Courier access could not be loaded.");
      });
    return () => { active = false; };
  }, [clients, module.href, refreshKey]);

  // Production records are the only source rendered by released workspaces.
  // Empty API responses must remain empty; domain fixtures are never a fallback.
  const rows = useMemo(() => liveRows, [liveRows]);
  const scopedRows = module.href === "/support/sla-escalations"
    ? rows.filter((row) => isTicketSlaAttention({ status: row.status, slaDueAt: row.raw?.sla_due_at, escalationState: row.raw?.escalation_state, assignedToUserId: row.raw?.assigned_to_user_id }))
    : rows;
  const filtered = integrationWorkspace ? scopedRows : scopedRows.filter((row) => `${row.title} ${row.detail} ${row.status}`.toLowerCase().includes(query.toLowerCase()) && (filter === "All" || row.status === filter));
  const selected = selectedVisibleRecord(filtered, selectedId);
  const financeRoute = ["/finance/wallets", "/finance/billing-invoices", "/finance/transactions"].includes(module.href);
  const financeTotal = module.href === "/finance/wallets" ? financePages.wallet.total : module.href === "/finance/billing-invoices" ? financePages.billing.total : financePages.wallet.total !== null && financePages.billing.total !== null ? financePages.wallet.total + financePages.billing.total : null;
  const financeHasMore = module.href === "/finance/wallets" ? financePages.wallet.hasMore : module.href === "/finance/billing-invoices" ? financePages.billing.hasMore : financePages.wallet.hasMore || financePages.billing.hasMore;
  const setValue = useCallback((key: string, value: string) => setForm((current) => ({ ...current, [key]: value })), []);

  function primaryAction() {
    if (/export/i.test(meta.primary)) { downloadCsv(module.label, rows); const completeness = module.href === "/employee-activity" || module.href === "/clients/activity" ? `Showing ${rows.length} of ${activityTotal ?? "an unknown total"} events; scroll to load older events before exporting more.` : financeRoute ? `Showing ${rows.length} of ${financeTotal ?? "an unknown total"} financial records; scroll to load more before exporting the rest.` : `${rows.length} currently loaded records.`; setNotice(`${module.label} export downloaded locally. ${completeness}`); return; }
    if (module.href === "/finance/weight-reconciliation") { setRefreshKey(value => value + 1); return; }
    if (/refresh|check/i.test(meta.primary)) { setRefreshKey((value) => value + 1); setNotice(`${module.label} refreshed from production.`); return; }
    if (/mark all read/i.test(meta.primary)) { void Promise.all(liveRows.filter((item) => item.status !== "Read").map((item) => pssApi(`/v1/notifications/${item.id}`, { method: "PATCH", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ is_read: true }) }))).then(() => { setNotice("All notifications were marked as read in production."); setRefreshKey((value) => value + 1); }).catch((error) => setNotice(error instanceof Error ? error.message : "Unable to update notifications.")); return; }
    if (/run selected|revoke selected|acknowledge selected|escalate selected/i.test(meta.primary)) { if (!selected) { setNotice("Select a production record before taking this action."); return; } void performAction(meta.primary, selected.id); return; }
    if (integrationWorkspace && credentialSecret) { setNotice("Copy the one-time credential secret before creating another."); return; }
      if (!hasSupportedWorkspaceWrite(module.href)) { setNotice(`${module.label} is currently read-only. No production write is enabled for this module.`); return; }
    setNotice(null); setForm({}); setModal(meta.primary);
  }

  async function toggleCourierAccess(row: CourierAccessRow) {
    if (actionInFlight) return;
    setActionInFlight(true);
    try {
      await pssApi(`/v1/provider-account-policies/${encodeURIComponent(row.id)}`, {
        method: "PUT",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({
          client_id: row.clientId,
          enabled: row.enabled !== true,
          priority: row.priority ?? 100,
          confidence_score: row.confidence_score ?? 0,
          rate_card_id: row.rate_card_id ?? null,
          notes: row.notes ?? null,
        }),
      });
      setNotice(`${row.enabled ? "Disabled" : "Enabled"} client policy only. Check service readiness for ${row.provider} · ${row.account_name} for ${row.clientName}.`);
      setRefreshKey((value) => value + 1);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Courier access could not be updated.");
    } finally {
      setActionInFlight(false);
    }
  }

  async function performAction(action: string, id: string) {
    if (actionInFlight) return;
    setActionInFlight(true);
    try {
      await performActionUnsafe(action, id);
    } finally {
      setActionInFlight(false);
    }
  }

  async function performActionUnsafe(action: string, id: string) {
    const href = module.href;
    if (href === "/operations/pickups") {
      const assigneeId = action.split(":")[1];
      const pickup = rows.find(row=>row.id===id);
      if (!pickup || ["completed","cancelled","canceled","failed"].includes(String(pickup.raw?.status??pickup.status).toLowerCase()) || !employees.some(e=>e.id===assigneeId&&e.status==="Active"&&!isExplicitTestEmployee(e))) {setNotice("Select an open pickup and active employee.");return;}
      try {
        const {data} = await pssApi<{data?:{id?:string;assigned_to_user_id?:string}}>(`/v1/pickups/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ assigned_to_user_id: assigneeId }) });
        if(data?.id!==id||data.assigned_to_user_id!==assigneeId)throw Error("Pickup ownership change was not confirmed.");
        setNotice("Pickup owner updated; carrier status unchanged.");setRefreshKey(value=>value+1);
      }catch(error){setNotice(error instanceof Error?error.message:"Unable to update the pickup owner.");}
      return;
    }
    if (href === "/operations/exceptions") { try { await pssApi(`/v1/exceptions/${id}`, { method: "PATCH", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ status: "resolved" }) }); setNotice(`${action} persisted in production.`); setRefreshKey((value) => value + 1); } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to update the production exception."); } return; }
    if (href === "/tasks") { try { await pssApi(`/v1/tasks/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ status: "completed" }) }); setNotice("Task marked complete in production."); setRefreshKey((value) => value + 1); } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to update the production task."); } return; }
    if (href === "/alerts-attention" || href === "/system/notifications") { try { await pssApi(`/v1/notifications/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ is_read: true }) }); setNotice("Notification acknowledgement persisted in production."); setRefreshKey((value) => value + 1); } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to acknowledge the production notification."); } return; }
    if (href === "/finance/wallets" || href === "/finance/billing-invoices") {
      const record = rows.find(row => row.id === id);
      if (!financeApprovalAllowed(href, record?.raw)) { setNotice(financeApprovalNotice(href, record?.raw)); return; }
      try {
        const endpoint = href === "/finance/wallets" ? "/v1/wallet" : "/v1/billing";
        const result = await pssApi<{ data?: { id?: string; status?: string } }>(`${endpoint}/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ status: "approved" }) });
        if (result.data?.id !== id || result.data.status !== "approved") throw Error("Finance approval was not confirmed. Refresh before retrying.");
        setNotice(href === "/finance/wallets" ? "Pending wallet adjustment approved; balance recalculated." : "Manual invoice approved, not paid.");
        setRefreshKey(value => value + 1);
      } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to approve the finance record."); }
      return;
    }
    if (href === "/integrations/couriers" && id.startsWith("account-")) { setForm({ accountId: id.slice("account-".length) }); setModal("Manage client access"); return; }
    if (href === "/integrations/api-webhooks") { try { await pssApi(`/v1/api-keys/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ status: "revoked" }) }); setNotice("API credential revoked in production."); setRefreshKey((value) => value + 1); } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to revoke the production API credential."); } return; }
    if (href === "/system/security-sessions") { try { await pssApi(`/v1/security/sessions/${encodeURIComponent(id)}/revoke`, { method: "POST" }); setNotice("Current Supabase session revoked. Returning to sign in…"); window.setTimeout(() => router.push("/login"), 700); } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to revoke the current security session."); } return; }
    if (href === "/support/tickets" || href === "/support/sla-escalations") {
      try {
        if (action.startsWith("Assign ticket:")) {
          const assignedTo = action.slice("Assign ticket:".length);
          if (!assignedTo) { setNotice("Choose an active employee before assigning this ticket."); return; }
          await pssApi(`/v1/tickets/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ assigned_to_user_id: assignedTo }) });
          setNotice("Ticket assignment saved.");
        } else {
          await pssApi(`/v1/tickets/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ status: href === "/support/sla-escalations" ? "escalated" : "resolved" }) });
          setNotice(`${action} persisted in production.`);
        }
        setRefreshKey((value) => value + 1);
      } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to update the production ticket."); }
      return;
    }
    if (!hasSupportedWorkspaceWrite(href)) { setNotice(`${module.label} is currently read-only. No production write is enabled for this module.`); return; }
    setNotice(`${module.label} does not have a supported production action for this record.`);
    return;
  }

  async function submit() {
    if (actionInFlight) return;
    setActionInFlight(true);
    try {
      await submitUnsafe();
    } finally {
      setActionInFlight(false);
    }
  }

  async function submitUnsafe() {
    const href = module.href;
    if (!hasSupportedWorkspaceWrite(href)) { setNotice(`${module.label} is currently read-only. No production write is enabled for this module.`); setModal(null); return; }
    if (href === "/tasks") {
      try {
        const result = await pssApi<{ data: { id: string } }>("/v1/tasks", { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ client_id: form.client || undefined, title: form.title || "Master task", description: form.description || "", priority: (form.priority || "medium").toLowerCase(), due_at: form.dueAt || undefined, assigned_to_user_id: form.assignee || undefined }) });
        setNotice(`Task ${result.data.id} was created in production.`); setRefreshKey((value) => value + 1);
      } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to create the production task."); }
    } else if (href === "/departments") {
      try {
        const result = await pssApi<{ data: { id: string } }>("/v1/departments", {
          method: "POST",
          headers: { "Idempotency-Key": crypto.randomUUID() },
          body: JSON.stringify({
            name: form.name,
            manager_user_id: form.manager || undefined,
            capacity_percent: Number(form.capacity || 100),
            status: "active",
          }),
        });
        setNotice(`Department ${result.data.id} was created in production.`);
        setRefreshKey((value) => value + 1);
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "Unable to create the production department.");
      }
    } else if (href === "/operations/exceptions") {
      if (!form.client || !clients.some(client => client.id === form.client)) { setNotice("Select a valid client before creating the exception."); return; }
      try { const result = await pssApi<{ data: { id: string; status: string } }>("/v1/exceptions", { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ client_id: form.client, shipment_id: form.shipment, category: form.category, title: form.title, severity: form.severity || "medium", details: form.details || undefined, assigned_to_user_id: form.assignee || undefined }) }); setNotice(`Exception ${result.data.id} was created in production.`); } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to create the production exception."); }
    } else if (href === "/support/tickets") {
      if (!form.client || !clients.some((client) => client.id === form.client)) { setNotice("Select a valid client before creating the ticket."); return; }
      if (!form.subject?.trim()) { setNotice("Enter a subject before creating the ticket."); return; }
      if (!form.message?.trim()) { setNotice("Add the initial message so the support team has enough context."); return; }
      try { const result = await pssApi<{ data: { id: string } }>("/v1/tickets", { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ client_id: form.client, shipment_id: form.shipment || undefined, title: form.subject.trim(), description: form.message.trim(), priority: (form.priority || "normal").toLowerCase() }) }); setNotice(`Ticket ${result.data.id} was created in production.`); setRefreshKey((value) => value + 1); } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to create the production ticket."); }
    } else if (href === "/clients" || href === "/clients/onboarding") {
      const response = await fetch("/api/admin/client-membership", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ legalName: form.name, clientCode: form.clientCode || null }) });
      const result = await response.json() as { error?: string; client?: { legal_name?: string; client_code?: string | null } };
      if (!response.ok) { setNotice(result.error ?? "Unable to save client profile."); setModal(null); return; }
      setNotice(`${result.client?.legal_name ?? form.name} saved to Supabase${result.client?.client_code ? ` with code ${result.client.client_code}` : " without a client code"}.`);
      setRefreshKey((value) => value + 1);
    } else if (href === "/finance/wallets" || href === "/finance/billing-invoices") {
      try {
        const payload = financeRequest(href, form);
        if (!clients.some(client => client.id === payload.client_id)) throw Error("Choose a current client.");
        const endpoint = href === "/finance/wallets" ? "/v1/wallet" : "/v1/billing";
        const expectedActor = await getPssActor();
        const body = JSON.stringify(payload);
        const signature = JSON.stringify([expectedActor, endpoint, body]);
        const key = pendingFinance.current.get(signature) ?? crypto.randomUUID();
        pendingFinance.current.set(signature, key);
        const result = await pssApi<{ data: { id: string; client_id: string; amount: number; status: string } }>(endpoint, {
          method: "POST", expectedActor, headers: { "Idempotency-Key": key }, body
        });
        const saved = result.data;
        if (!saved?.id || saved.client_id !== payload.client_id || saved.amount !== payload.amount || saved.status !== "pending")
          throw Error("The API did not confirm this finance record. Check the register before retrying.");
        pendingFinance.current.delete(signature);
        setQuery(""); setFilter("All"); setSelectedId(saved.id);
        setNotice(`${href === "/finance/wallets" ? "Wallet adjustment" : "Manual invoice"} ${saved.id} is pending approval. No payment has been recorded.`);
        setRefreshKey((value) => value + 1);
      } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to persist the finance record."); return; }
    } else if (href === "/operations/returns") {
      if (!form.client || !clients.some((client) => client.id === form.client)) { setNotice("Select a valid client before requesting a return."); return; }
      if (!form.shipment?.trim()) { setNotice("Choose the shipment that needs to be returned."); return; }
      if (!form.reason?.trim()) { setNotice("Enter the reason for the return request."); return; }
      try { const result = await pssApi<{ data: { id: string; status: string } }>("/v1/returns", { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ client_id: form.client, shipment_id: form.shipment.trim(), reason: form.reason.trim() }) }); setNotice(`Return ${result.data.id} persisted in production with status ${result.data.status}.`); setRefreshKey((value) => value + 1); } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to create the production return."); return; }
    } else if (href.includes("api-webhooks")) {
      try { if (!form.client) { setNotice("Choose the client that will own this API key."); return; } const result = await pssApi<{ data: { id: string; secret?: string } }>("/v1/api-keys", { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ client_id: form.client, name: form.name || "Client integration key", environment: form.environment || "live", expires_at: form.expiresAt || undefined, scopes: (form.scope || "shipments.read").split(",").map((value) => value.trim()).filter(Boolean) }) }); setCredentialSecret(result.data.secret ? { id: result.data.id, secret: result.data.secret } : null); resetIntegrationPage(); setIntegrationKind("keys"); setIntegrationClient(form.client); setIntegrationStatus(""); setQuery(form.name || "Client integration key"); setIntegrationSearch(form.name || "Client integration key"); setNotice(`API credential ${result.data.id} created for ${clientName(form.client, clients)}. Copy the secret below now; it will not be shown again.`); setRefreshKey((value) => value + 1); } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to create API credential."); }
    } else if (href === "/integrations/couriers") {
      try {
        if (modal?.startsWith("Manage client")) {
          await pssApi(`/v1/provider-account-policies/${encodeURIComponent(form.accountId)}`, { method: "PUT", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ client_id: form.client, enabled: form.enabled !== "false", priority: Number(form.priority || 100), confidence_score: Number(form.confidence || 0), rate_card_id: form.rateCardId || null, notes: form.notes || null }) });
          setNotice("Courier account policy saved for this client. Client booking and quote selection will respect it.");
        } else {
          const result = await pssApi<{ data: { id: string } }>("/v1/provider-accounts", { method: "POST", headers: { "Idempotency-Key": crypto.randomUUID() }, body: JSON.stringify({ provider: form.provider, account_name: form.accountName, account_type: form.accountType || "production", credential_secret_name: form.secretName, client_id: form.client || undefined, capabilities: (form.capabilities || "tracking").split(",").map((value) => value.trim()).filter(Boolean) }) }); setNotice(`Account binding ${result.data.id} saved. Verification is pending; no live services were enabled.`);
        }
        setRefreshKey((value) => value + 1);
      } catch (error) { setNotice(error instanceof Error ? error.message : "Unable to save the courier configuration."); }
    } else {
      setNotice(`${module.label} does not have a supported production write for this action.`);
    }
    setModal(null);
  }

  const readOnly = module.status !== "live" || (!hasSupportedWorkspaceWrite(module.href) && !hasSupportedRecordAction(module.href) && !/export|refresh|check|mark all read/i.test(meta.primary));
  const isShipmentModule = module.href === "/operations/shipments" || module.href === "/operations/tracking";
  if (module.href === "/operations/bookings") {
    return <MasterBookingWorkspace clients={clients} />;
  }
  if (module.href === "/finance/margins") return <MarginWorkspace module={module} />;
  if (isShipmentModule) {
    if (module.href === "/operations/tracking") {
      return <MasterTrackingWorkspace
        rows={rows}
        clients={clients.map((client) => ({ ...client, assignedToEmployeeName: employeeName(client.assignedToEmployeeId ?? "", employees) }))}
        loading={liveRowsLoading}
        error={liveRowsError}
        total={shipmentTotal}
        onRefresh={() => setRefreshKey((value) => value + 1)}
      />;
    }
    return <MasterShipmentWorkspace
      module={module}
      rows={rows}
      clients={clients.map((client) => ({ ...client, assignedToEmployeeName: employeeName(client.assignedToEmployeeId ?? "", employees) }))}
      loading={liveRowsLoading}
      error={liveRowsError}
      loadingMore={shipmentLoadingMore}
      hasMore={shipmentHasMore}
      onLoadMore={loadMoreRecords}
      onRefresh={() => setRefreshKey((value) => value + 1)}
      total={shipmentTotal}
      statusCounts={shipmentStatusCounts}
    />;
  }
  if (module.href === "/integrations/couriers") {
    return <div className="flex min-h-full w-full flex-col gap-5">
      <header className="flex flex-col gap-4 border-b border-border/70 pb-5 xl:flex-row xl:items-end xl:justify-between"><div className="flex items-start gap-3"><div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><ModuleIcon href={module.href} /></div><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">{meta.eyebrow}</p><h1 className="mt-1 text-2xl font-semibold tracking-[-0.035em]">{module.label}</h1><p className="mt-1 max-w-3xl text-xs leading-5 text-muted-foreground">Manage which courier account each client may use for quotes, bookings, and tracking.</p></div></div><div className="flex flex-wrap items-center gap-2"><StatusBadge tone="positive">Live API workspace</StatusBadge><button onClick={primaryAction} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-xs font-semibold text-foreground shadow-sm hover:bg-muted"><Plus className="size-3.5" />Create provider account</button></div></header>
      {notice && <button onClick={() => setNotice(null)} className="flex w-full items-center justify-between rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-left text-xs text-primary"><span>{notice}</span><X className="size-4" /></button>}
      <CarrierReadiness rows={liveRows} error={liveRowsError} loading={liveRowsLoading} onRetry={() => setRefreshKey((value) => value + 1)} />
      <label className="grid gap-1 text-xs font-semibold">Find a client, courier or account
        <input type="search" value={courierSearch} onChange={(event) => setCourierSearch(event.target.value)} placeholder="e.g. Trackon, D22808 or Rivigo" className={inputClass} />
      </label>
      <CourierAccessTable rows={filterAssignments(courierAccessRows, courierSearch)} loading={courierAccessLoading} error={courierAccessError} actionInFlight={actionInFlight} onToggle={(row) => void toggleCourierAccess(row)} onRetry={() => setRefreshKey((value) => value + 1)} />
      <ActionModal saving={actionInFlight} notice={financeRoute ? notice : null} module={module} open={Boolean(modal)} action={modal} form={form} setValue={setValue} onClose={() => setModal(null)} onSubmit={submit} clients={clients} employees={employees} courierOptions={courierOptions.map((provider) => provider[0].toUpperCase() + provider.slice(1))} />
    </div>;
  }
  if (module.status !== "live") {
    return <div className="flex min-h-full w-full flex-col gap-5">
      <header className="flex flex-col gap-4 border-b border-border/70 pb-5 sm:flex-row sm:items-end sm:justify-between"><div className="flex items-start gap-3"><div className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground"><ModuleIcon href={module.href} /></div><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">{meta.eyebrow}</p><h1 className="mt-1 text-2xl font-semibold tracking-[-0.035em]">{module.label}</h1><p className="mt-1 max-w-3xl text-xs leading-5 text-muted-foreground">{module.description}</p></div></div><StatusBadge tone="warning">{module.status === "planned" ? "Coming soon" : "Read only"}</StatusBadge></header>
      <section className="max-w-3xl rounded-xl border border-border bg-card p-5 shadow-xs"><h2 className="text-sm font-semibold">{module.status === "planned" ? "This module is not enabled yet" : "This module is reference only"}</h2><p className="mt-2 text-xs leading-5 text-muted-foreground">{module.status === "planned" ? "Its production data source and supported actions are not connected. No records or changes are being simulated here." : "Production settings are not connected to an editable settings store. This page will not save changes."}</p></section>
    </div>;
  }
  return <div className="flex min-h-full w-full flex-col gap-5">
    <header className="flex flex-col gap-4 border-b border-border/70 pb-5 xl:flex-row xl:items-end xl:justify-between"><div className="flex items-start gap-3"><div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary"><ModuleIcon href={module.href} /></div><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-primary">{meta.eyebrow}</p><h1 className="mt-1 text-2xl font-semibold tracking-[-0.035em]">{module.label}</h1><p className="mt-1 max-w-3xl text-xs leading-5 text-muted-foreground">{module.description}</p></div></div><div className="flex flex-wrap items-center gap-2"><StatusBadge tone={readOnly ? "warning" : "positive"}>{readOnly ? "Read-only · implementation pending" : "Live API workspace"}</StatusBadge><button onClick={primaryAction} disabled={readOnly} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-card px-3 text-xs font-semibold text-foreground shadow-sm hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"><Plus className="size-3.5" />{readOnly ? "Read-only" : meta.primary}</button></div></header>
    {notice && <button onClick={() => setNotice(null)} className="flex w-full items-center justify-between rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-left text-xs text-primary"><span>{notice}</span><X className="size-4" /></button>}
    {liveRowsError && <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">{liveRowsError}{rows.length > 0 && <span className="ml-1">Previously loaded rows remain visible.</span>}<button type="button" onClick={() => setRefreshKey((value) => value + 1)} className="ml-2 underline">Retry</button></div>}
    {credentialSecret && <section className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm"><p className="font-semibold text-amber-900 dark:text-amber-200">One-time API secret · {credentialSecret.id}</p><code className="mt-2 block break-all rounded-lg border border-amber-500/20 bg-background/70 p-3 font-mono text-xs">{credentialSecret.secret}</code><p className="mt-2 text-xs text-amber-800 dark:text-amber-200">Copy this secret now. It is held only in this page state and will not be retrieved or displayed again.</p><button type="button" onClick={() => setCredentialSecret(null)} className="mt-3 h-8 rounded-lg border border-amber-500/30 px-3 text-xs font-semibold text-amber-900 dark:text-amber-100">I copied the secret</button></section>}
    <section className="grid gap-3 sm:grid-cols-3">{metrics(module.href, clients, rows, ticketMetrics).map((item) => <Metric key={item.label} {...item} />)}</section>
    {(module.href === "/employee-activity" || module.href === "/clients/activity") && <p className="-mt-3 text-xs text-muted-foreground">Showing {rows.length.toLocaleString("en-IN")} of {activityTotal === null ? "an unknown total" : `${activityTotal.toLocaleString("en-IN")} events`}. Scroll to load older events; export includes loaded records only.</p>}
    {financeRoute && financeHasMore && <button type="button" disabled={financeLoadingMore || liveRowsLoading} className="rounded-lg border p-2 text-xs" onClick={loadMoreRecords}>Load more finance records</button>}
    {financeRoute && <p className="-mt-3 text-xs text-muted-foreground">Showing {rows.length.toLocaleString("en-IN")} of {financeTotal === null ? "an unknown total" : `${financeTotal.toLocaleString("en-IN")} records`}{financeHasMore ? ". Search and export include loaded records only." : ". Export includes currently loaded records only."}</p>}
    {integrationWorkspace && <ApiAccessReview clients={clients} />}
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs">{integrationWorkspace ? <div className="shrink-0 space-y-3 border-b border-border/70 p-3">
      <div className="flex flex-wrap items-center gap-2">
        {([["keys","API credentials"],["webhooks","Webhook events"],["requests","Provider requests"]] as const).map(([kind,label]) => <button key={kind} type="button" aria-pressed={integrationKind === kind} onClick={() => { if(kind===integrationKind)return; resetIntegrationPage(); setQuery(""); setIntegrationSearch(""); setIntegrationClient(""); setIntegrationStatus(""); setIntegrationKind(kind); }} className={cn("rounded-md border px-3 py-2 text-xs font-semibold",integrationKind===kind && "bg-primary text-primary-foreground")}>{label}</button>)}
      </div>
      <form className="flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); if(query.trim() === integrationSearch && integrationCursors.length === 1)return; resetIntegrationPage(); setIntegrationSearch(query.trim()); }}>
        <input aria-label="Search integration records" value={query} onChange={event=>setQuery(event.target.value)} maxLength={120} placeholder="Search ID, reference, name or status" className={cn(inputClass,"min-w-48 flex-1")} />
        <button type="submit" className="rounded-md border px-3 text-xs font-semibold">Search</button>
        <button type="button" onClick={()=>{resetIntegrationPage();setQuery("");setIntegrationSearch("");setIntegrationClient("");setIntegrationStatus("");setRefreshKey(v=>v+1);}} className="rounded-md border px-3 text-xs font-semibold">Clear</button>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-xs">Status <select aria-label="Integration status" className={cn(inputClass,"w-auto")} value={integrationStatus} onChange={event=>{resetIntegrationPage();setIntegrationStatus(event.target.value);}}><option value="">All statuses</option>{(integrationKind==="keys"?["active","revoked","expired"]:integrationKind==="webhooks"?["received","processed","failed","ignored"]:["pending","succeeded","failed","retrying"]).map(status=><option key={status} value={status}>{status}</option>)}</select></label>
        {integrationKind!=="webhooks" && <label className="text-xs">Client <select aria-label="Integration client" className={cn(inputClass,"max-w-64")} value={integrationClient} onChange={event=>{resetIntegrationPage();setIntegrationClient(event.target.value);}}><option value="">All clients</option>{clients.map(client=><option key={client.id} value={client.id}>{clientName(client.id,clients)}</option>)}</select></label>}
        <span className="ml-auto text-xs text-muted-foreground">Page {integrationCursors.length} · {rows.length} records{integrationSearch ? ` · Search: ${integrationSearch}` : ""}</span>
        <button type="button" disabled={liveRowsLoading || integrationCursors.length===1} onClick={()=>moveIntegrationPage("previous")} className="rounded-md border px-3 py-2 text-xs disabled:opacity-40">Previous</button>
        <button type="button" disabled={liveRowsLoading || !integrationNext} onClick={()=>moveIntegrationPage("next")} className="rounded-md border px-3 py-2 text-xs disabled:opacity-40">Next</button>
      </div>
      <p className="text-xs text-muted-foreground">Search and filters apply on the server. Up to 50 records per page; no full-history load. New activity may change when records appear; refresh from page 1 for the newest events.</p>
    </div> : <div className="flex shrink-0 flex-col gap-2 border-b border-border/70 p-3 sm:flex-row"><div className="relative min-w-0 flex-1"><Search className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" /><input value={query} onChange={(event) => setQuery(event.target.value)} className={cn(inputClass, "h-9 pl-9 text-xs")} placeholder={`Search ${module.label.toLowerCase()}`} /></div><Dropdown label="Filter records" value={filter === "All" ? "" : filter} onChange={(value) => setFilter(value || "All")} options={[...new Set(rows.map((row) => row.status))]} className="w-full shrink-0 sm:w-48" /></div>}<div className="grid min-h-[420px] min-w-0 flex-1 gap-0 xl:grid-cols-[minmax(0,1fr)_360px]"><div role="region" aria-label="Loaded records" tabIndex={0} className="min-h-0 min-w-0 max-h-[42vh] overflow-y-auto divide-y divide-border/70 xl:max-h-none" onScroll={(event) => { const element = event.currentTarget; if (element.scrollTop + element.clientHeight >= element.scrollHeight - 160) loadMoreRecords(); }}>{selected && <a href="#master-selected-record" className="sticky top-0 z-10 flex min-h-11 items-center justify-center gap-2 border-b border-border bg-card px-3 py-2 text-sm font-semibold text-primary xl:hidden">View selected record details <span aria-hidden="true">↓</span></a>}{filtered.map((row) => <button key={row.id} aria-pressed={selected?.id === row.id} onClick={() => setSelectedId(row.id)} className={cn("grid w-full gap-2 px-4 py-3 text-left transition hover:bg-muted/40 sm:grid-cols-[10px_minmax(0,1fr)_140px_90px] sm:items-center", selected?.id === row.id && "bg-primary/5")}><span className={cn("size-2 rounded-full", row.status && `bg-${tone(row.status) === "critical" ? "destructive" : tone(row.status) === "warning" ? "amber-500" : tone(row.status) === "positive" ? "emerald-500" : "primary"}`)} /><span className="min-w-0"><span className="block text-sm font-semibold [overflow-wrap:anywhere] xl:truncate">{row.title}</span><span className="mt-1 block text-xs text-muted-foreground [overflow-wrap:anywhere] xl:truncate">{row.detail}</span></span><span className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{row.meta}</span><StatusBadge tone={tone(row.status)}>{row.status}</StatusBadge></button>)}{(shipmentLoadingMore || ticketLoadingMore || activityLoadingMore || financeLoadingMore) && <p className="p-3 text-center text-xs text-muted-foreground">{ticketLoadingMore ? "Loading more tickets…" : activityLoadingMore ? "Loading older activity…" : financeLoadingMore ? "Loading more finance records…" : "Loading more shipments…"}</p>}{filtered.length === 0 && <div className="p-4">{liveRowsLoading ? <p className="text-xs text-muted-foreground">Loading production records…</p> : liveRowsError ? <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3"><p className="text-xs font-semibold text-amber-900 dark:text-amber-200">Production data could not be loaded.</p><p className="mt-1 text-xs text-amber-800 dark:text-amber-200">{liveRowsError}</p><button type="button" onClick={() => setRefreshKey((value) => value + 1)} className="mt-2 rounded-md border border-amber-500/40 px-2 py-1 text-xs font-semibold text-amber-900 dark:text-amber-100">Retry</button></div> : <EmptyState {...(integrationWorkspace ? { title: "No matching integration records", description: "Change the search, client or status filter, or return to the newest page." } : emptyStateCopy(module.href, query, filter))} />}</div>}</div><div id="master-selected-record" role="region" aria-label="Selected record details" tabIndex={-1} className="flex min-h-0 min-w-0 flex-col border-t border-border/70 p-4 xl:border-l xl:border-t-0">{selected && <p className="mb-3 text-sm font-medium text-muted-foreground xl:hidden">Details for the selected record</p>}<DetailPanel key={JSON.stringify([module.href, selected?.id, selected?.raw?.client_id, selected?.raw?.shipment_id])} module={module} row={selected} replyAttempts={replyAttempts} onAction={performAction} onEdit={openShipmentEditor} onRefresh={()=>setRefreshKey(v=>v+1)} /></div></div></section>
    {module.href === "/operations/pickups" ? modal && <MasterPickupForm clients={clients} onClose={() => setModal(null)} onSaved={(message) => {setModal(null);setNotice(message);setRefreshKey(v=>v+1)}} /> : <ActionModal saving={actionInFlight} notice={financeRoute ? notice : null} module={module} open={Boolean(modal)} action={modal} form={form} setValue={setValue} onClose={() => setModal(null)} onSubmit={submit} clients={clients} employees={employees} courierOptions={courierOptions.map((provider) => provider[0].toUpperCase() + provider.slice(1))} />}
    {shipmentEdit && <ShipmentEditModal values={shipmentEdit.values} open saving={actionInFlight} onChange={(values) => setShipmentEdit((current) => current ? { ...current, values } : current)} onClose={() => setShipmentEdit(null)} onSubmit={() => void saveShipmentEdit(shipmentEdit.values)} />}
  </div>;
}

type ShipmentPagination = { next_offset?: number; has_more?: boolean; total?: number; status_counts?: Record<string, number> };
type ActivityPagination = { next_offset?: number; has_more?: boolean; total?: number; limit?: number; offset?: number };
type FinancePagination = { next_offset?: number; has_more?: boolean; total?: number; limit?: number; offset?: number };
type FinancePageResponse = { data: Array<Record<string, unknown>>; pagination?: FinancePagination };
type FinancePageState = Record<"wallet" | "billing", { offset: number; total: number | null; hasMore: boolean }>;
type ShipmentEditValues = Record<string, string>;
type Row = MasterShipmentRow;
function kg(value: unknown) {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return "Unavailable";
  return Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) + " kg" : "Unavailable";
}
function weightDeadline(value: unknown) {
  if (typeof value !== "string") return "Not available";
  const iso = value.trim().replace(" ", "T");
  const instant = new Date(/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?$/.test(iso) ? iso + "Z" : iso);
  return Number.isFinite(instant.getTime()) ? instant.toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : "Not available";
}
function recordRowsForList(items: Array<Record<string, unknown>>): Row[] { return items.map((item) => { const reference = item.reference ?? item.tracking_number ?? item.provider_reference ?? item.awb ?? item.id; const route = [item.origin, item.destination].filter((value) => typeof value === "string" && value.trim()).join(" → "); const provider = typeof item.provider === "string" && item.provider.trim() ? item.provider : ""; return { id: String(item.id ?? reference), title: String(item.title ?? item.name ?? reference ?? "Production record"), detail: String(item.detail ?? item.description ?? item.subject ?? [route, provider].filter(Boolean).join(" · ")), status: String(item.status ?? "pending"), meta: String(item.meta ?? item.created_at ?? item.updated_at ?? ""), raw: item }; }); }

function metrics(href: string, clients: ClientSummary[], rows: Row[] = [], ticketMetrics: { total: number | null; open: number | null; attention: number | null }) {
  if (href.includes("support")) return [
    { label: "Total tickets", value: ticketMetrics.total === null ? "Unavailable" : String(ticketMetrics.total), tone: "navy" as Tone },
    { label: "Open tickets", value: ticketMetrics.open === null ? "Unavailable" : String(ticketMetrics.open), tone: "warning" as Tone },
    { label: "Needs attention", value: ticketMetrics.attention === null ? "Unavailable" : String(ticketMetrics.attention), tone: "critical" as Tone },
  ];
  if (href.includes("finance")) return [
    { label: "Client accounts", value: String(clients.length), tone: "navy" as Tone },
    { label: "Records loaded", value: String(rows.length), tone: "positive" as Tone },
    { label: "Pending in loaded records", value: String(rows.filter((item) => /pending|review|warning/i.test(item.status)).length), tone: "warning" as Tone },
  ];
  return [
    { label: "Loaded records", value: String(rows.length), tone: "navy" as Tone },
    { label: "Pending among loaded", value: String(rows.filter((item) => /pending|review|warning/i.test(item.status)).length), tone: "warning" as Tone },
  ];
}

function emptyStateCopy(href: string, query: string, filter: string) {
  if (query.trim() || filter !== "All") return { title: "No matching records", description: "Clear the search or filter to view all production records." };
  if (href === "/integrations/channels") return { title: "No communication provider configured", description: "External report delivery is email-only and requires a configured production email provider and approved sender." };
  if (href.includes("workflow-rules")) return { title: "Workflow rules are unavailable", description: "A production rule engine is not connected, so this workspace cannot create or run rules." };
  if (href.includes("notification-rules")) return { title: "Notification routing is unavailable", description: "Production event subscriptions and notification routing are not connected." };
  if (href.includes("scheduled-jobs")) return { title: "Scheduled job controls are unavailable", description: "The production scheduler registry and run controls are not connected." };
  if (href === "/system/settings") return { title: "Using platform defaults", description: "No workspace overrides have been saved; production defaults remain active." };
  return { title: "No production records yet", description: "This workspace is connected to production. Records will appear after the first authorized action." };
}

function Metric({ label, value, tone: itemTone }: { label: string; value: string; tone: Tone }) { return <div className="rounded-xl border border-border bg-card p-4 shadow-xs"><p className={cn("text-xl font-semibold", itemTone === "critical" && "text-destructive", itemTone === "warning" && "text-amber-800 dark:text-amber-300", itemTone === "positive" && "text-emerald-800 dark:text-emerald-300", itemTone === "navy" && "text-primary")}>{value}</p><p className="mt-1 text-xs text-muted-foreground">{label}</p></div>; }
function ModuleIcon({ href }: { href: string }) { if (href.includes("finance")) return <Wallet className="size-[18px]" />; if (href.includes("support")) return <LifeBuoy className="size-[18px]" />; if (href.includes("client")) return <Users className="size-[18px]" />; if (href.includes("integrations")) return <Truck className="size-[18px]" />; if (href.includes("security")) return <ShieldCheck className="size-[18px]" />; if (href.includes("report") || href.includes("analytics") || href.includes("performance")) return <BarChart3 className="size-[18px]" />; if (href.includes("automation")) return <Settings2 className="size-[18px]" />; return <Package className="size-[18px]" />; }
function downloadCsv(label: string, rows: Row[]) { const csv = csvRows([["Title", "Detail", "Status", "Meta"], ...rows.map(row => [row.title,row.detail,row.status,row.meta])]); const link = document.createElement("a"); link.href = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`; link.download = `${label.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}-export.csv`; link.click(); }

function ShipmentEditModal({ values, open, saving, onChange, onClose, onSubmit }: { values: ShipmentEditValues; open: boolean; saving: boolean; onChange(values: ShipmentEditValues): void; onClose(): void; onSubmit(): void }) {
  const setValue = (key: string, value: string) => onChange({ ...values, [key]: value });
  const fields = [
    ["origin", "Origin"], ["destination", "Destination"], ["consignee", "Consignee"], ["declared_value", "Declared value"], ["pieces", "Pieces"], ["description", "Description"],
  ] as const;
  return <Modal open={open} onClose={onClose} title="Edit shipment details" description="Courier-owned references, status, reconciled weight, and ETA are provider-managed and cannot be edited here." size="lg"><div className="grid gap-4 sm:grid-cols-2">{fields.map(([key, label]) => <Field key={key} label={label}><input value={values[key] ?? ""} onChange={(event) => setValue(key, event.target.value)} className={inputClass} /></Field>)}</div><div className="mt-6 flex justify-end gap-2 border-t border-border/70 pt-4"><button type="button" onClick={onClose} className="h-9 rounded-lg border border-border px-3 text-xs font-semibold">Cancel</button><button type="button" disabled={saving} onClick={onSubmit} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"><Check className="size-3.5" />{saving ? "Saving…" : "Save shipment"}</button></div></Modal>;
}

function DetailPanel({ module, row, replyAttempts, onAction, onEdit,onRefresh }: { module: Props["module"]; row?: Row; replyAttempts: TicketReplyAttempts; onAction(action: string, id: string): void; onEdit?: (row: Row) => void; onRefresh():void }) {
  const { employees, clients } = useAdmin();
  const [renderTime] = useState(() => Date.now());
  const [assigneeId, setAssigneeId] = useState("");
  const isTicket = module.href === "/support/tickets" || module.href === "/support/sla-escalations";
  const ticketId = row?.id;
  const currentAssignee = String(row?.raw?.assigned_to_user_id ?? "");
  useEffect(() => { queueMicrotask(() => setAssigneeId(currentAssignee)); }, [ticketId, currentAssignee]);
  const isShipment = module.href === "/operations/shipments" || module.href === "/operations/bookings" || module.href === "/operations/tracking";
  if (!row) return <div className="grid h-full min-h-52 place-items-center text-center text-xs text-muted-foreground">Select a record to inspect its relationships and next action.</div>;
  const isPickup = module.href === "/operations/pickups";
  const assignedTo = String(row.raw?.assigned_to_user_id ?? "");
  const selectedAssignee = assigneeId || assignedTo;
  const slaState = isTicket ? getTicketSlaState({ status: row.status, slaDueAt: row.raw?.sla_due_at, escalationState: row.raw?.escalation_state }) : null;
  const pickupOpen = isPickup && !["completed","cancelled","canceled","failed"].includes(String(row.raw?.status??row.status).toLowerCase());
  const isFinanceApprovalPage = module.href === "/finance/wallets" || module.href === "/finance/billing-invoices";
  const financeCanApprove = financeApprovalAllowed(module.href, row.raw);
  const canAct = pickupOpen || module.href === "/operations/exceptions" || module.href === "/tasks" || module.href === "/support/tickets" || module.href === "/support/sla-escalations" || financeCanApprove || hasSupportedRecordAction(module.href) || (module.href === "/integrations/api-webhooks" && row.status.toLowerCase() === "active" && !row.id.startsWith("webhook-") && !row.id.startsWith("integration-")) || (module.href === "/integrations/couriers" && row.id.startsWith("account-"));
  const action = isPickup ? `Assign pickup:${assigneeId}` : isTicket && assigneeId && assigneeId !== assignedTo ? `Assign ticket:${assigneeId}` : module.href === "/operations/exceptions" ? "Resolve exception" : module.href === "/tasks" ? "Complete task" : module.href === "/support/tickets" ? "Resolve ticket" : module.href === "/finance/wallets" || module.href === "/finance/billing-invoices" ? "Approve finance record" : module.href === "/integrations/api-webhooks" ? "Revoke credential" : module.href === "/integrations/couriers" ? "Manage client access" : module.href.includes("scheduled") ? "Run job" : module.href.includes("security") ? "Revoke session" : "Escalate ticket";
  const actionLabel = isPickup ? "Assign pickup" : action.startsWith("Assign ticket:") ? "Assign ticket" : action;
  const createdAt = row.raw?.created_at ? Date.parse(String(row.raw.created_at)) : NaN;
  const ticketAge = Number.isFinite(createdAt) ? `${Math.max(0, Math.floor((renderTime - createdAt) / 3_600_000))}h` : "Unavailable";
  const slaLabel = slaState?.replaceAll("_", " ") ?? "Unavailable";
  return <div className="space-y-4"><div><p className="text-xs font-bold uppercase tracking-wider text-primary">Selected record</p><h2 className="mt-1 text-base font-semibold">{row.title}</h2><p className="mt-1 text-xs text-muted-foreground">{row.detail}</p></div>{isShipment && <ShipmentIdentifierGrid raw={row.raw ?? {}} />}
    {module.href.startsWith("/finance/") && typeof row.raw?.client_id==="string" && <Info label="Billing client" value={clientName(row.raw.client_id,clients)}/>}
    {isPickup && <div className="grid grid-cols-2 gap-2"><Info label="Client" value={clientName(String(row.raw?.client_id??""),clients)}/><Info label="Owner" value={employeeName(String(row.raw?.assigned_to_user_id??""),employees)}/><Info label="Carrier reference" value={String(row.raw?.provider_reference??"Not issued")}/><Info label="Carrier status" value={String(row.raw?.provider_status??"Unavailable")}/><Info label="Requested date" value={String(row.raw?.requested_date??"Unavailable")}/><Info label="Requested window" value={String(row.raw?.requested_time_slot??"Unavailable")}/>{Boolean(row.raw?.failure_reason)&&<Info label="Failure reason" value={String(row.raw?.failure_reason)}/>}</div>}
    {isTicket && <div className="grid grid-cols-2 gap-2"><Info label="Client" value={clientName(String(row.raw?.client_id ?? ""), clients)} /><Info label="Assigned to" value={assignedTo ? employeeName(assignedTo, employees) : "Unassigned"} /><Info label="Priority" value={String(row.raw?.priority ?? "Normal")} /><Info label="Ticket age" value={ticketAge} /><Info label="SLA state" value={slaLabel} /><Info label="SLA deadline" value={row.raw?.sla_due_at ? new Date(String(row.raw.sla_due_at)).toLocaleString() : "Unavailable"} /></div>}
    {module.href === "/clients" && <Link href={`/clients/onboarding?client=${encodeURIComponent(row.id)}`} className="inline-flex h-9 w-full items-center justify-center rounded-lg border border-primary/30 bg-primary/5 px-3 text-xs font-semibold text-primary hover:bg-primary/10">Open client onboarding &amp; KYC</Link>}
    <div className="grid gap-2"><Info label="Status" value={row.status} /><Info label="Context" value={row.meta} /><Info label="Data source" value={dataSourceLabel(module.href)} /></div>
    <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs leading-5 text-muted-foreground">Related records, activity, notifications, and audit evidence are updated by supported actions.</div>
    {isTicket && <MasterTicketConversation ticketId={row.id} description={row.raw?.description} attempts={replyAttempts}/>}
    {pickupOpen && <label className="grid gap-1.5 text-xs font-semibold"><span>Assign to active employee</span><select value={assigneeId} onChange={(event) => setAssigneeId(event.target.value)} className={inputClass}><option value="">Choose employee</option>{employees.filter((employee) => employee.status === "Active" && !isExplicitTestEmployee(employee)).map((employee) => <option key={employee.id} value={employee.id}>{employee.name}{employee.identityEnvironment === "unclassified" ? " · Environment unclassified" : ""}</option>)}</select></label>}
    {isTicket && <label className="grid gap-1.5 text-xs font-semibold"><span>Assign ticket to employee</span><select value={selectedAssignee} onChange={(event) => setAssigneeId(event.target.value)} className={inputClass}><option value="">Unassigned</option>{assignedTo && employees.some((employee) => employee.id === assignedTo && isExplicitTestEmployee(employee)) && <option value={assignedTo} disabled>{employeeName(assignedTo, employees)} · Test identity (reassign required)</option>}{employees.filter((employee) => employee.status === "Active" && !isExplicitTestEmployee(employee)).map((employee) => <option key={employee.id} value={employee.id}>{employee.name}{employee.identityEnvironment === "unclassified" ? " · Environment unclassified" : ""}</option>)}</select>{employees.some((employee) => employee.status === "Active" && !isExplicitTestEmployee(employee) && employee.identityEnvironment !== "production") && <span className="font-normal text-amber-700">Unclassified identities are shown for continuity; classify test accounts in Employees before assigning production work.</span>}</label>}
    {module.href === "/finance/billing-invoices" && row.raw && <div className="space-y-2 text-xs">
      <Info label="Invoice number" value={String(row.raw.invoice_number || "Not assigned")} />
      <Info label="Invoice total" value={financeMoney(row.raw.amount, row.raw.currency)} />
      <Info label="Due date" value={String(row.raw.due_date || "Not set")} />
      <Info label="Chargeable weight (kg)" value={String(row.raw.chargeable_weight_kg ?? "Not available")} />
      {Array.isArray(row.raw.line_items) && row.raw.line_items.map((line,i) => line && typeof line === "object" && <Info key={i} label={String(line.label || line.code || "Charge")} value={financeMoney(line.amount,row.raw?.currency)} />)}
      {Array.isArray(row.raw.amendments) && row.raw.amendments.map((am,i) => am && typeof am === "object" && <Info key={i} label={String(am.reason || am.amendment_type || "Amendment")} value={financeMoney(am.previous_amount,row.raw?.currency) + " → " + financeMoney(am.new_amount,row.raw?.currency)} />)}
    </div>}
    {module.href === "/finance/weight-reconciliation" && row.raw && <div className="space-y-2">
      <Info label="Shipment" value={String(row.raw.shipment_id || "Unavailable")} />
      <Info label="Declared actual" value={kg(row.raw.declared_weight_kg)} />
      <Info label="Declared volumetric" value={kg(row.raw.declared_volumetric_weight_kg)} />
      <Info label="Booked billable" value={kg(row.raw.initial_billable_weight_kg)} />
      <Info label="Measured" value={kg(row.raw.measured_weight_kg)} />
      <Info label="Courier billed" value={kg(row.raw.courier_billed_weight_kg)} />
      <Info label="Current billable" value={kg(row.raw.billable_weight_kg)} />
      <Info label="Reconciliation" value={String(row.raw.status || "Unknown")} />
      <Info label="Dispute deadline (IST)" value={weightDeadline(row.raw.client_dispute_deadline_at ?? row.raw.ticket_deadline_at)} />
      <Info label="Ticket" value={String(row.raw.ticket_id || "No ticket")} />
      <Info label="Ticket status" value={row.status} />
      <Info label="Reason" value={String(row.raw.ticket_reason || "Not provided")} />
    </div>}
    {isFinanceApprovalPage && <p className="text-xs text-muted-foreground">{financeApprovalNotice(module.href, row.raw)}</p>}
    {module.href==="/finance/billing-invoices"&&typeof row.raw?.shipment_id==="string"&&row.raw.shipment_id&&typeof row.raw.client_id==="string"&&row.raw.client_id&&<CreditReceiptPanel key={row.id} invoiceId={row.id} clientId={row.raw.client_id} clientLabel={clientName(row.raw.client_id,clients)} shipmentId={row.raw.shipment_id} onSettled={onRefresh}/>}
    {isShipment && onEdit ? <button onClick={() => onEdit(row)} className="h-9 w-full rounded-lg bg-primary text-xs font-semibold text-primary-foreground">Edit shipment details</button> : canAct ? <button disabled={(isPickup && !assigneeId) || (isTicket && action.startsWith("Assign ticket:") === false && ["resolved", "closed"].includes(row.status.toLowerCase()))} onClick={() => onAction(action, row.id)} className="h-9 w-full rounded-lg bg-primary text-xs font-semibold text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50">{actionLabel}</button> : <p className="text-xs text-muted-foreground">{module.capabilities.slice(0, 2).join(" · ")}</p>}</div>;
}

function Info({ label, value }: { label: string; value: string }) { return <div className="min-w-0 rounded-lg bg-muted/40 p-3"><p className="text-xs font-semibold text-muted-foreground">{label}</p><p className="mt-1 text-sm font-medium [overflow-wrap:anywhere]">{value}</p></div>; }
function ShipmentIdentifierGrid({ raw }: { raw: Record<string, unknown> }) { const value = (key: string) => { const result = String(raw[key] ?? "").trim(); return result || "Not available"; }; const awb = value("master_awb") !== "Not available" ? value("master_awb") : value("tracking_number") !== "Not available" ? value("tracking_number") : value("provider_reference"); return <div className="grid grid-cols-2 gap-2 sm:grid-cols-3"><Info label="Shipment record" value={value("id")} /><Info label="LR / LRN" value={value("lr_number")} /><Info label="AWB / waybill" value={awb} /><Info label="Invoice number" value={value("invoice_number")} /><Info label="Pickup reference" value={value("pickup_reference")} /><Info label="Provider booking ID" value={value("provider_booking_id")} /></div>; }

function filterAssignments(rows: CourierAccessRow[], search: string) {
  const terms = search.toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(row => {
    const key = [row.provider, row.account_name, row.clientName, row.clientId, row.id].join(" ").toLowerCase();
    return terms.every(term => key.includes(term));
  });
}

function TrackonConnectionTest({account}:{account:string}) {
  const [state,setState]=useState<"idle"|"waiting"|"matched"|"failed">("idle");
  const run=async()=>{
    if(state==="waiting")return;
    setState("waiting");
    try{
      const result=await pssApi<{data:{account:string;matched:boolean}}>("/v1/trackon/connection-test",{method:"POST"});
      setState(result?.data?.account===account && result.data.matched===true ? "matched":"failed");
    }catch{setState("failed");}
  };
  return <div className="mt-3 space-y-2 border-t border-border pt-3">
    <p>Check the preapproved waybill for {account}. This contacts Trackon without booking or changing a shipment.</p>
    <button type="button" className="rounded-lg border border-border px-3 py-2 font-semibold disabled:opacity-50" disabled={state==="waiting"} onClick={run}>
      {state==="waiting"?"Checking…":"Test tracking connection"}
    </button>
    <p role="status">{state==="matched"?"Waybill matched. This test does not enable tracking or booking.":state==="failed"?"Could not verify the waybill. Check the account setup before retrying. Limit: once per minute.":""}</p>
  </div>;
}

function CarrierReadiness({rows, loading, error, onRetry}: {rows: Row[]; loading: boolean; error: string | null; onRetry(): void}) {
  if (loading) return <p role="status">Checking carrier connections…</p>;
  if (error) return <div role="alert">Could not verify carrier connections. <button type="button" className="underline" onClick={onRetry}>Retry</button></div>;
  const carriers = [
    ["trackon","Trackon","Confirm the approved waybill and scan time zone before enabling tracking."],
    ["rivigo","Rivigo","Verify the sandbox app, IP allowlisting and carrier approval before enabling serviceability."],
    ["xpressbees","XpressBees","Check the franchise account and assigned waybill. B2C rates do not apply to B2B."],
    ["ekart","Ekart","Check the PSS merchant account and staging access before testing forward shipments."],
    ["delhivery","Delhivery","Check individual account and client permissions below."]
  ] as const;
  return <section aria-label="Carrier connections" className="grid gap-3 sm:grid-cols-2">
    <p className="sm:col-span-2 text-xs text-muted-foreground">Connections show configuration, not carrier test results. Check each client’s permissions below before booking.</p>
    {carriers.map(([provider,label,hint]) => {
      const state = rows.find(row => row.id === provider);
      const accounts = rows.filter(row => row.id.startsWith("account-") && row.raw?.provider === provider);
      const enabled = state?.raw?.enabled === true;
      const blockers = Array.isArray(state?.raw?.blockers) ? state.raw.blockers : [];
      const operations = enabled && Array.isArray(state?.raw?.operations) ? state.raw.operations : [];
      const title = !state ? "Status unavailable" : !enabled ? "Disabled" : state.status==="Enabled" ? "Configured" : state.status;
      return <article key={provider} className="min-w-0 rounded-xl border border-border bg-card p-4 text-xs">
        <h2 className="text-sm font-semibold">{label} · {title}</h2>
        <p className="mt-2 [overflow-wrap:anywhere]">{accounts.length ? accounts.map(row => row.title).join(", ") : "No account in loaded records"}</p>
        <p className="mt-1">{operations.length ? "Provider operations: " + operations.join(", ").replaceAll("_", " ") : "No provider operations confirmed"}</p>
        {!enabled && state && <p className="mt-2 text-muted-foreground">{hint}</p>}
        {provider==="trackon" && state?.raw?.testReady===true && typeof state.raw.testAccount==="string" && state.raw.testAccount && <TrackonConnectionTest key={state.raw.testAccount} account={state.raw.testAccount}/>}
        {blockers.length > 0 && <details className="mt-2"><summary className="cursor-pointer">Activation checks</summary><ul className="list-disc space-y-1 pl-5">{blockers.map((blocker:string) => <li key={blocker}>{blocker.replaceAll("_"," ")}</li>)}</ul></details>}
      </article>;
    })}
  </section>;
}

function CourierAccessTable({ rows, loading, error, actionInFlight, onToggle, onRetry }: { rows: CourierAccessRow[]; loading: boolean; error: string | null; actionInFlight: boolean; onToggle(row: CourierAccessRow): void; onRetry(): void }) {
  return <section className="overflow-hidden rounded-xl border border-border bg-card shadow-xs">
    <div className="border-b border-border/70 p-4"><h2 className="text-sm font-semibold">Client courier access</h2><p className="mt-1 text-xs text-muted-foreground">An ON policy assigns the account. It does not enable live carrier services. Check each operation separately.</p></div>
    {loading ? <div className="p-6 text-xs text-muted-foreground">Loading provider-account assignments and readiness…</div> : error ? <div className="m-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4"><p className="text-xs font-semibold text-amber-900 dark:text-amber-200">Courier access could not be loaded.</p><p className="mt-1 text-xs text-amber-800 dark:text-amber-200">{error}</p><button type="button" onClick={onRetry} className="mt-3 rounded-md border border-amber-500/40 px-2 py-1 text-xs font-semibold text-amber-900 dark:text-amber-100">Retry</button></div> : rows.length === 0 ? <div className="p-6 text-xs text-muted-foreground">No matching courier assignments. Check the search or the linked accounts.</div> : <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-xs"><thead className="border-b border-border/70 bg-muted/30 text-xs font-bold uppercase tracking-wider text-muted-foreground"><tr><th className="px-4 py-3">Client name</th><th className="px-4 py-3">Courier account</th><th className="px-4 py-3">Policy</th><th className="px-4 py-3">Service readiness</th><th className="px-4 py-3 text-right">Action</th></tr></thead><tbody className="divide-y divide-border/70">{rows.map((row) => <tr key={`${row.clientId}-${row.id}`} className="hover:bg-muted/20"><td className="px-4 py-3 font-semibold">{row.clientName}<p className="mt-1 text-xs font-normal text-muted-foreground" title={row.clientId}>Client ref: {row.clientId.slice(-8)}</p></td><td className="px-4 py-3"><p className="font-semibold">{row.provider[0]?.toUpperCase() + row.provider.slice(1)}</p><p className="mt-1 text-xs text-muted-foreground">{row.account_name}</p><p className="mt-1 text-xs text-muted-foreground" title={row.id}>Account ref: {row.id.slice(-8)}</p></td><td className="px-4 py-3"><StatusBadge tone={row.enabled ? "positive" : "critical"}>{row.enabled ? "ON" : "OFF"}</StatusBadge><p className="mt-1 text-xs text-muted-foreground">{row.policy_exists ? "Explicit assignment" : "Not assigned"}</p></td><td className="px-4 py-3"><StatusBadge tone={row.eligible_for_booking ? "positive" : "warning"}>{row.eligible_for_booking === true ? "Booking ready" : "Booking blocked"}</StatusBadge>
        <p className="mt-1">Tracking: {row.eligible_for_tracking === true ? "Available" : "Unavailable"}</p>
        <p>Quotes: {row.eligible_for_quotes === true ? "Available" : "Unavailable"}</p>
        {row.blockers?.length ? <p className="mt-1 max-w-56 text-xs text-muted-foreground">{row.blockers.map(reason => reason.replaceAll("_", " ")).join(" · ")}</p> : null}</td><td className="px-4 py-3 text-right"><button type="button" disabled={actionInFlight} onClick={() => onToggle(row)} className={cn("inline-flex h-8 min-w-20 items-center justify-center rounded-lg border px-3 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50", row.enabled ? "border-destructive/30 text-destructive hover:bg-destructive/10" : "border-emerald-500/30 text-emerald-700 hover:bg-emerald-500/10 dark:text-emerald-300")}>{row.enabled ? "Turn off" : "Turn on"}</button></td></tr>)}</tbody></table></div>}
  </section>;
}

function ActionModal({ notice, saving, module, open, action, form, setValue, onClose, onSubmit, clients, employees, courierOptions }: { notice?: string | null; saving?: boolean; module: Props["module"]; open: boolean; action: string | null; form: Record<string, string>; setValue(key: string, value: string): void; onClose(): void; onSubmit(): void; clients: { id: string; name: string; code?: string }[]; employees: { id: string; name: string }[]; courierOptions: string[] }) {
  const href = module.href;
  useEffect(() => {
    if (!open || href !== "/integrations/couriers" || !action?.startsWith("Manage client") || !form.accountId || !form.client) return;
    void pssApi<{ data: Array<{ id: string; enabled?: boolean; priority?: number; confidence_score?: number; rate_card_id?: string | null; notes?: string | null }> }>(`/v1/provider-account-policies?client_id=${encodeURIComponent(form.client)}`)
      .then((result) => {
        const policy = result.data.find((item) => item.id === form.accountId);
        if (!policy) return;
        setValue("enabled", policy.enabled === false ? "false" : "true");
        setValue("priority", String(policy.priority ?? 100));
        setValue("confidence", String(policy.confidence_score ?? 0));
        setValue("rateCardId", policy.rate_card_id ?? "");
        setValue("notes", policy.notes ?? "");
      })
      .catch(() => undefined);
  }, [action, form.accountId, form.client, href, open, setValue]);
  if (href === "/integrations/couriers") {
    if (action?.startsWith("Manage client")) {
      const policyFields = [
        { key: "client", label: "Client", options: clients.map((item) => item.id) },
        { key: "enabled", label: "Account available to this client", options: ["true", "false"] },
        { key: "priority", label: "Routing priority (lower wins)" },
        { key: "confidence", label: "Confidence score (0–100)" },
        { key: "rateCardId", label: "Rate card reference (optional)" },
        { key: "notes", label: "Notes (optional)" },
      ];
      return <Modal open={open} onClose={onClose} title="Manage courier account for client" description="This policy is enforced server-side for booking, tracking, and quote selection." size="lg"><div className="grid gap-4 sm:grid-cols-2">{policyFields.map((field) => <Field key={field.key} label={field.label}>{field.options ? <Dropdown label={field.label} value={form[field.key] ?? ""} onChange={(value) => setValue(field.key, value)} options={field.options.map((option) => ({ value: option, label: field.key === "client" ? clientName(option, clients) : option === "true" ? "Enabled" : option === "false" ? "Disabled" : option }))} /> : <input type="text" value={form[field.key] ?? ""} onChange={(event) => setValue(field.key, event.target.value)} className={inputClass} placeholder={field.label} />}</Field>)}</div><div className="mt-6 flex justify-end gap-2 border-t border-border/70 pt-4"><button onClick={onClose} className="h-9 rounded-lg border border-border px-3 text-xs font-semibold">Cancel</button><button onClick={onSubmit} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground"><Check className="size-3.5" />Save policy</button></div></Modal>;
    }
    const providerFields = [
      { key: "provider", label: "Provider", options: ["delhivery", "ekart", "trackon", "xpressbees", "rivigo"] },
      { key: "accountName", label: "Account name" },
      { key: "accountType", label: "Account type", options: ["production", "staging"] },
      { key: "secretName", label: "Worker binding name only (never enter a key or password)" },
      { key: "client", label: "Client binding (optional)", options: clients.map((item) => item.id) },
      { key: "capabilities", label: "Capabilities" },
    ];
    return <Modal open={open} onClose={onClose} title={action ?? "Courier account"} description="This action is persisted through the authenticated production API." size="lg"><div className="grid gap-4 sm:grid-cols-2">{providerFields.map((field) => <Field key={field.key} label={field.label}>{field.options ? <Dropdown label={field.label} value={form[field.key] ?? ""} onChange={(value) => setValue(field.key, value)} options={field.options.map((option) => ({ value: option, label: field.key === "client" ? clientName(option, clients) : option }))} /> : <input type="text" value={form[field.key] ?? ""} onChange={(event) => setValue(field.key, event.target.value)} className={inputClass} placeholder={field.label} />}</Field>)}</div><div className="mt-6 flex justify-end gap-2 border-t border-border/70 pt-4"><button disabled={saving} onClick={onClose} className="h-9 rounded-lg border border-border px-3 text-xs font-semibold">Cancel</button><button disabled={saving} onClick={onSubmit} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground"><Check className="size-3.5" />Save to production</button></div></Modal>;
  }
  const availableCouriers = courierOptions.length ? courierOptions : ["Dispatch pending"];
  if (href === "/operations/pickups") {
    return null;
  }
  const fields: { key: string; label: string; type?: "text" | "date"; options?: string[] }[] = href === "/tasks" ? [{ key: "client", label: "Client", options: clients.map((item) => item.id) }, { key: "title", label: "Task title" }, { key: "description", label: "Description" }, { key: "priority", label: "Priority", options: ["Low", "Medium", "High", "Urgent"] }, { key: "dueAt", label: "Due date", type: "date" }, { key: "assignee", label: "Assignee", options: employees.map((item) => item.id) }] : href === "/operations/exceptions" ? [{ key: "client", label: "Client", options: clients.map((item) => item.id) }, { key: "shipment", label: "Shipment reference" }, { key: "category", label: "Category" }, { key: "title", label: "Exception title" }, { key: "severity", label: "Severity", options: ["low", "medium", "high", "critical"] }, { key: "assignee", label: "Assignee", options: employees.map((item) => item.id) }, { key: "details", label: "Details" }] : href === "/operations/pickups" ? [{ key: "client", label: "Client", options: clients.map((item) => item.id) }, { key: "shipment", label: "Shipment reference" }, { key: "date", label: "Pickup date", type: "date" }, { key: "window", label: "Pickup window" }, { key: "location", label: "Pickup location" }, { key: "notes", label: "Notes" }] : href === "/operations/returns" ? [{ key: "client", label: "Client", options: clients.map((item) => item.id) }, { key: "shipment", label: "Shipment reference" }, { key: "reason", label: "Return reason" }] : href === "/operations/bookings" ? [{ key: "client", label: "Client", options: clients.map((item) => item.id) }, { key: "consignor", label: "Consignor name" }, { key: "consignorAddress", label: "Consignor complete address" }, { key: "consignorCity", label: "Consignor city" }, { key: "consignorState", label: "Consignor state" }, { key: "consignorPincode", label: "Consignor pincode" }, { key: "consignorPhone", label: "Consignor phone" }, { key: "consignee", label: "Consignee name" }, { key: "consigneeAddress", label: "Consignee complete address" }, { key: "consigneeCity", label: "Consignee city" }, { key: "consigneeState", label: "Consignee state" }, { key: "consigneePincode", label: "Consignee pincode" }, { key: "consigneePhone", label: "Consignee phone" }, { key: "origin", label: "Origin city" }, { key: "destination", label: "Destination city" }, { key: "weight", label: "Weight (kg)" }, { key: "pieces", label: "Pieces" }, { key: "courier", label: "Courier", options: availableCouriers }, { key: "paymentMode", label: "Payment mode", options: ["Prepaid", "COD"] }, { key: "codAmount", label: "COD amount" }] : href === "/support/tickets" ? [{ key: "client", label: "Client", options: clients.map((item) => item.id) }, { key: "shipment", label: "Shipment reference (optional)" }, { key: "subject", label: "Subject" }, { key: "priority", label: "Priority", options: ["Urgent", "High", "Normal"] }, { key: "message", label: "Initial message" }] : href === "/clients" || href === "/clients/onboarding" ? [{ key: "name", label: "Client name" }, { key: "clientCode", label: "Client code (optional)" }, { key: "city", label: "City" }, { key: "assignee", label: "Responsible employee", options: employees.map((item) => item.id) }] : href === "/departments" ? [{ key: "name", label: "Department name" }, { key: "manager", label: "Manager", options: employees.map((item) => item.id) }, { key: "capacity", label: "Capacity %" }] : href === "/finance/billing-invoices" ? [{ key: "client", label: "Client", options: clients.map(item => item.id) }, { key: "invoiceNumber", label: "Invoice number" }, { key: "amount", label: "Total amount (INR)" }, { key: "dueDate", label: "Due date (optional)", type: "date" }] : href.includes("finance") ? [{ key: "client", label: "Client", options: clients.map((item) => item.id) }, { key: "amount", label: "Amount" }, { key: "direction", label: "Direction", options: ["Debit", "Credit"] }, { key: "reason", label: "Reason" }] : href === "/insights/reports" ? [{ key: "name", label: "Report name" }, { key: "dateFrom", label: "From", type: "date" }, { key: "dateTo", label: "To", type: "date" }] : href === "/system/settings" ? [{ key: "timezone", label: "Timezone", options: ["Asia/Kolkata", "UTC", "Asia/Dubai"] }, { key: "retention", label: "Shipment retention", options: ["30 days", "90 days", "365 days"] }, { key: "courier", label: "Default courier", options: availableCouriers }, { key: "walletApproval", label: "Wallet approval", options: ["true", "false"] }, { key: "alerts", label: "Operational alerts", options: ["true", "false"] }] : href.includes("workflow-rules") || href.includes("notification-rules") ? [{ key: "name", label: "Rule name" }, { key: "trigger", label: "Trigger" }, { key: "condition", label: "Condition" }, { key: "action", label: "Action" }] : href.includes("api-webhooks") ? [{ key: "client", label: "Client", options: clients.map((item) => item.id) }, { key: "name", label: "Credential name" }, { key: "environment", label: "Environment", options: ["live", "test"] }, { key: "expiresAt", label: "Expiry (optional)", type: "date" }, { key: "scope", label: "Scopes (comma-separated)" }] : [{ key: "name", label: `${action ?? "Record"} name` }, { key: "notes", label: "Notes" }];
  return <Modal open={open} onClose={() => { if (!saving) onClose(); }} title={action ?? "Workspace action"} description={href === "/finance/billing-invoices" ? "Creates a pending manual invoice. This does not debit a wallet or record payment." : "This action is persisted through the authenticated production API."} size="lg">{notice && <p role="alert" className="mb-3 text-sm text-destructive">{notice}</p>}<div className="grid gap-4 sm:grid-cols-2">{fields.map((field) => <Field key={field.key} label={field.label}>{field.options ? <Dropdown label={field.label} value={form[field.key] ?? ""} onChange={(value) => setValue(field.key, value)} options={field.options.map((option) => ({ value: option, label: field.key === "client" ? clientName(option, clients) : field.key === "assignee" ? employeeName(option, employees) : option }))} /> : <input type={field.type ?? "text"} value={form[field.key] ?? ""} onChange={(event) => setValue(field.key, event.target.value)} className={inputClass} placeholder={field.label} />}</Field>)}</div><div className="mt-6 flex justify-end gap-2 border-t border-border/70 pt-4"><button disabled={saving} onClick={onClose} className="h-9 rounded-lg border border-border px-3 text-xs font-semibold">Cancel</button><button disabled={saving} onClick={onSubmit} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground"><Check className="size-3.5" />Save to production</button></div></Modal>;
}
