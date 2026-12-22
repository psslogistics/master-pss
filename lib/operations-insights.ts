import type { ShipmentReportRow } from "./shipment-report";

export function utcMillis(value: unknown): number | null {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  // D1 CURRENT_TIMESTAMP is UTC, not browser-local time.
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(raw) ? raw.replace(" ", "T") + "Z" : raw;
  const millis = Date.parse(normalized);
  return Number.isFinite(millis) ? millis : null;
}
export function indiaBookingDay(value: unknown): string {
  const millis = utcMillis(value);
  if (millis === null) return "";
  return new Date(millis + 330 * 60_000).toISOString().slice(0, 10);
}
export type Score = { total: number; delivered: number; active: number; cancelled: number; returned: number; other: number; exceptions: number; pastEta: number; deliveredWithEta: number; onTimeDelivered: number; deliveryRate: number | null; onTimeRate: number | null };
const activeStatuses = new Set(["created", "booked", "provider_pending", "manifested", "picked_up", "in_transit", "out_for_delivery", "delayed", "exception", "pending", "processing"]);
export function normalizedStatus(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_") || "unknown";
}
export function scoreShipments(rows: ShipmentReportRow[]): Score {
  const score: Score = { total: rows.length, delivered: 0, active: 0, cancelled: 0, returned: 0, other: 0, exceptions: 0, pastEta: 0, deliveredWithEta: 0, onTimeDelivered: 0, deliveryRate: null, onTimeRate: null };
  for (const row of rows) {
    const status = normalizedStatus(row.status);
    if (status === "delivered") {
      score.delivered++;
      const delivered = indiaBookingDay(row.delivered_at), eta = indiaBookingDay(row.edd);
      if (delivered && eta) {
        score.deliveredWithEta++;
        if (delivered <= eta) score.onTimeDelivered++;
      }
    } else if (["cancelled", "canceled"].includes(status)) score.cancelled++;
    else if (["returned", "rto"].includes(status)) score.returned++;
    else if (activeStatuses.has(status)) score.active++;
    else score.other++;
    if (status === "exception") score.exceptions++;
    if (Number(row.delay_days) > 0) score.pastEta++;
  }
  const denominator = score.total - score.cancelled;
  score.deliveryRate = denominator > 0 ? score.delivered / denominator * 100 : null;
  score.onTimeRate = score.deliveredWithEta > 0 ? score.onTimeDelivered / score.deliveredWithEta * 100 : null;
  return score;
}
export function segmentShipments(rows: ShipmentReportRow[], group: (row: ShipmentReportRow) => string) {
  const groups = new Map<string, ShipmentReportRow[]>();
  for (const row of rows) {
    const key = group(row).trim() || "Unknown";
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  return [...groups].map(([key, items]) => ({ key, ...scoreShipments(items) })).sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
}
export function filterInsights(rows: ShipmentReportRow[], filters: { from: string; through: string; client: string; courier: string }) {
  return rows.filter(row => {
    const day = indiaBookingDay(row.created_at);
    return (!filters.from || (day !== "" && day >= filters.from)) && (!filters.through || (day !== "" && day <= filters.through)) && (!filters.client || row.client_id === filters.client) && (!filters.courier || normalizedStatus(row.provider) === filters.courier);
  });
}
export type WorkTicket = { id: string; assigned_to_user_id?: string | null; status?: string | null; sla_due_at?: string | null; escalation_state?: string | null };
export type WorkTask = { id: string; assigned_to_user_id?: string | null; status?: string | null; due_at?: string | null };
export function scoreCurrentWork(tickets: WorkTicket[], tasks: WorkTask[], now: number) {
  const counts = new Map<string, { openTickets: number; attentionTickets: number; closedTickets: number; openTasks: number; overdueTasks: number; completedTasks: number; cancelledTasks: number; unknownTasks: number }>();
  function row(owner: unknown) {
    const key = String(owner ?? "").trim() || "";
    const count = counts.get(key) ?? { openTickets: 0, attentionTickets: 0, closedTickets: 0, openTasks: 0, overdueTasks: 0, completedTasks: 0, cancelledTasks: 0, unknownTasks: 0 };
    counts.set(key, count);
    return count;
  }
  for (const ticket of tickets) {
    const count = row(ticket.assigned_to_user_id);
    const status = normalizedStatus(ticket.status), escalation = normalizedStatus(ticket.escalation_state), deadline = utcMillis(ticket.sla_due_at);
    if (status === "closed" || status === "resolved") count.closedTickets++;
    else {
      count.openTickets++;
      if (!String(ticket.assigned_to_user_id ?? "").trim() || status === "escalated" || ["escalated", "overdue"].includes(escalation) || (deadline !== null && deadline <= now + 24 * 3600_000)) count.attentionTickets++;
    }
  }
  for (const task of tasks) {
    const count = row(task.assigned_to_user_id);
    const status = normalizedStatus(task.status);
    if (status === "completed") count.completedTasks++;
    else if (status === "cancelled" || status === "canceled") count.cancelledTasks++;
    else if (["pending", "in_progress", "todo"].includes(status)) {
      count.openTasks++;
      // Calendar-only due dates expire at the end of the selected IST day.
      const due = String(task.due_at ?? "").trim();
      const deadline = /^\d{4}-\d{2}-\d{2}$/.test(due) ? utcMillis(due+"T23:59:59.999+05:30") : utcMillis(due);
      if (deadline !== null && deadline < now) count.overdueTasks++;
    } else count.unknownTasks++;
  }
  return counts;
}

export async function readTaskScorecardPages(readPage: (offset:number)=>Promise<{data?:WorkTask[];pagination?:{offset:number;limit:number;total:number;has_more:boolean}}>, maxPages=20) {
  const tasks: WorkTask[] = []; const seen = new Set<string>();
  let offset=0, total=0;
  for(let i=0;i<maxPages;i++) {
    const page=await readPage(offset);
    const meta=page.pagination;
    if(!Array.isArray(page.data)||!meta||!Number.isSafeInteger(meta.total)||meta.total<0||meta.offset!==offset||typeof meta.has_more!=="boolean"||!Number.isSafeInteger(meta.limit)||meta.limit<1||page.data.length>meta.limit)throw new Error("Incomplete task response; the paginated task service may not be deployed.");
    if(i===0)total=meta.total;
    if(total!==meta.total)throw new Error("Tasks changed during refresh. Please refresh.");
    for(const task of page.data) {
      if(typeof task.id!=="string"||!task.id||seen.has(task.id))throw new Error("Task pages overlap or contain invalid records. Please refresh.");
      seen.add(task.id);tasks.push(task);
    }
    if(tasks.length>total)throw new Error("Incomplete task pages.");
    if(!meta.has_more) {
      if(tasks.length!==total)throw new Error("Incomplete task pages.");
      break;
    }
    if(!page.data.length||tasks.length>=total)throw new Error("Invalid task offset.");
    offset+=page.data.length;
  }
  return {tasks,total};
}
