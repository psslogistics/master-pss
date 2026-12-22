export const workflowRules = [
  { key:"ticket-sla", label:"Support SLA overdue", trigger:"5-minute scheduler", condition:"Open ticket; deadline passed; normal escalation state", action:"Mark overdue, up to 100 tickets per sweep", destination:"/support/sla-escalations", destinationLabel:"Open escalation desk" },
  { key:"booking-retry", label:"Pending Delhivery booking", trigger:"5-minute scheduler; per-record eligibility", condition:"Pending provider booking; eligible retry", action:"Retry existing booking with reconciliation safeguards", destination:"/operations/bookings", destinationLabel:"Open booking desk" },
  { key:"provider-references", label:"Provider reference reconciliation", trigger:"5-minute scheduler; per-record eligibility", condition:"Accepted shipment with incomplete provider references", action:"Fetch missing provider references without new manual booking", destination:"/operations/tracking", destinationLabel:"Open tracking" },
  { key:"billing-deferred", label:"Deferred shipment billing", trigger:"5-minute scheduler; per-record eligibility", condition:"Carrier-confirmed booking with deferred billing and saved pricing snapshot", action:"Retry atomic settlement; preserve idempotency", destination:"/finance/billing-invoices", destinationLabel:"Open billing" },
  { key:"provider-weight", label:"Provider weight reconciliation", trigger:"5-minute scheduler; per-record eligibility", condition:"Eligible Delhivery weight reconciliation", action:"Read provider-measured / chargeable weight; retain known weights", destination:"/operations/shipments", destinationLabel:"Open shipment register" },
  { key:"tracking-refresh", label:"Shipment status refresh", trigger:"5-minute scheduler; state-specific cadence", condition:"Eligible active Delhivery shipment", action:"Refresh tracking and normalize provider milestones", destination:"/operations/tracking", destinationLabel:"Open tracking" },
  { key:"pickup-refresh", label:"Pickup status refresh", trigger:"5-minute scheduler; eligible supported pickup", condition:"Supported Delhivery pickup; B2B status derives from linked shipments", action:"Refresh provider status or reconcile linked shipment movement", destination:"/operations/pickups", destinationLabel:"Open pickups" },
] as const;

export const notificationPreferences = [
  { key:"shipments", label:"Shipments", preference:"Shipment notifications" },
  { key:"operations", label:"Operations", preference:"Operations notifications" },
  { key:"finance", label:"Billing", preference:"Finance notifications" },
  { key:"support", label:"Support", preference:"Support notifications" },
] as const;

export type NotificationRow = { id: string; category?: string | null; created_at?: string | null; is_read?: boolean | number | null };
export function summarizeNotifications(rows: NotificationRow[]) {
  const categories = new Map<string,{total:number;unread:number;unknownRead:number}>();
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.id || seen.has(row.id)) continue;
    seen.add(row.id);
    const category = String(row.category??"").trim() || "Uncategorized";
    const item = categories.get(category) ?? {total:0,unread:0,unknownRead:0};
    item.total++;
    if (row.is_read===0 || row.is_read===false) item.unread++;
    else if (row.is_read!==1 && row.is_read!==true) item.unknownRead++;
    categories.set(category,item);
  }
  return [...categories.entries()].map(([category,counts])=>({category,...counts})).sort((a,b)=>b.total-a.total||a.category.localeCompare(b.category));
}
export type JobStatus = { key:string;label:string;schedule:string;last_started_at:string|null;last_finished_at:string|null;last_status:"running"|"succeeded"|"failed"|null;run_count:number;success_count:number;failure_count:number };
export function validJobData(value: unknown): value is JobStatus[] {
  if (!Array.isArray(value)) return false;
  const seen = new Set<string>();
  return value.every(row => {
    if (!row || typeof row.key!=="string" || !row.key || seen.has(row.key)) return false;
    seen.add(row.key);
    if (typeof row.label!=="string" || typeof row.schedule!=="string" || ![null,"running","succeeded","failed"].includes(row.last_status)) return false;
    if (![row.run_count,row.success_count,row.failure_count].every(n=>Number.isSafeInteger(n)&&n>=0) || row.success_count+row.failure_count>row.run_count) return false;
    return [row.last_started_at,row.last_finished_at].every(v=>v===null||(typeof v==="string"&&Number.isFinite(Date.parse(v))));
  });
}
