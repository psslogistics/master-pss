"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { useAdmin } from "@/components/admin/admin-provider";
import { pssApi } from "@/lib/pss-api";
import { inputClass, EmptyState } from "@/components/admin/ui";
import { filterInsights, indiaBookingDay, normalizedStatus, scoreCurrentWork, scoreShipments, segmentShipments, type WorkTask, type WorkTicket, type Score } from "@/lib/operations-insights";
import type { ShipmentReportRow } from "@/lib/shipment-report";

type Report = { data?: { status: string; shipments: number }[]; details?: ShipmentReportRow[] };
type TicketPage = { data?: WorkTicket[]; pagination?: { total: number; next_offset: number; has_more: boolean } };
type TaskPage = { data?: WorkTask[]; pagination?: { offset: number; limit: number; total: number; has_more: boolean } };
const fmt = (n: number) => n.toLocaleString("en-IN");
const pct = (n: number | null) => n === null ? "—" : n.toFixed(1) + "%";
const tableClass = "w-full min-w-[730px] text-left text-xs";
const card = "rounded-xl border border-border bg-card p-4 shadow-xs";

function ScoreTable({ title, label, rows, name }: { title: string; label: string; rows: Array<Score & {key:string}>; name(key: string): string }) {
  return <section className={card}><h2 className="mb-3 font-semibold">{title}</h2><div className="overflow-x-auto"><table className={tableClass}><thead className="bg-muted text-muted-foreground"><tr>{[label,"Total","Delivered","Active","Returned","Cancelled","Other","Past ETA","Delivery rate","On-time delivered","ETA coverage"].map(x => <th className="px-3 py-2 whitespace-nowrap" key={x}>{x}</th>)}</tr></thead><tbody className="divide-y divide-border">{rows.map(row => <tr key={row.key}><th scope="row" className="px-3 py-2 font-medium">{name(row.key)}</th>{[fmt(row.total),fmt(row.delivered),fmt(row.active),fmt(row.returned),fmt(row.cancelled),fmt(row.other),fmt(row.pastEta),pct(row.deliveryRate),pct(row.onTimeRate),`${row.deliveredWithEta}/${row.delivered}`].map((x,i) => <td className="px-3 py-2" key={i}>{x}</td>)}</tr>)}</tbody></table></div>{rows.length === 0 && <p className="py-5 text-center text-sm text-muted-foreground">No matching records.</p>}</section>;
}

export default function OperationsInsightsWorkspace({ performance = false }: { performance?: boolean }) {
  const { clients, employees, employeesLoading, employeeLoadError } = useAdmin();
  const [rows, setRows] = useState<ShipmentReportRow[] | null>(null);
  const [work, setWork] = useState<{tickets:WorkTicket[];tasks:WorkTask[];ticketTotal:number;taskTotal:number} | null>(null);
  const [error, setError] = useState("");
  const [workError,setWorkError] = useState("");
  const [loading,setLoading] = useState(true);
  const [updated,setUpdated] = useState("");
  const [from,setFrom] = useState("");
  const [through,setThrough] = useState("");
  const [client,setClient] = useState("");
  const [courier,setCourier] = useState("");
  const [page,setPage] = useState(0);
  const load = useCallback(async () => {
    setLoading(true); setError(""); setWorkError(""); setRows(null); setWork(null); setUpdated("");
    try {
      const report = await pssApi<Report>("/v1/reports/shipments", {cache:"no-store"});
      if (!Array.isArray(report.data) || !Array.isArray(report.details)) throw new Error("Incomplete report response.");
      const total = report.data.reduce((sum, row) => sum + Number(row.shipments), 0);
      if (!Number.isSafeInteger(total) || total !== report.details.length || new Set(report.details.map(r=>r.id)).size !== total) throw new Error("Report totals changed or records are incomplete. Please refresh.");
      setRows(report.details); setUpdated(new Date().toISOString());
    } catch (e) { setError(e instanceof Error ? e.message : "Shipment data unavailable."); }
    if (performance) {
      try {
        const tasks: WorkTask[] = []; const seenTasks = new Set<string>();
        let taskOffset=0, taskTotal=0;
        for (let i=0;i<20;i++) {
          const page = await pssApi<TaskPage>(`/v1/tasks?limit=100&offset=${taskOffset}`,{cache:"no-store"});
          if (!Array.isArray(page.data) || !page.pagination || !Number.isSafeInteger(page.pagination.total) || page.pagination.offset!==taskOffset) throw new Error("Incomplete task response; the paginated task service may not be deployed.");
          if (i===0) taskTotal=page.pagination.total;
          if (taskTotal!==page.pagination.total) throw new Error("Tasks changed during refresh. Please refresh.");
          for (const task of page.data) {
            if (seenTasks.has(task.id)) throw new Error("Task pages overlap. Please refresh.");
            seenTasks.add(task.id); tasks.push(task);
          }
          if (!page.pagination.has_more) {if (tasks.length!==taskTotal) throw new Error("Incomplete task pages."); break;}
          if (!page.data.length) throw new Error("Invalid task offset.");
          taskOffset+=page.data.length;
        }
        let offset=0, total=0; const tickets:WorkTicket[] = []; const seen = new Set<string>();
        // Bounded paging protects the Worker; explicitly disclose partial coverage.
        for (let i=0;i<20;i++) {
          const res = await pssApi<TicketPage>(`/v1/tickets?limit=100&offset=${offset}`,{cache:"no-store"});
          if (!Array.isArray(res.data) || !res.pagination || !Number.isSafeInteger(res.pagination.total)) throw new Error("Incomplete ticket response.");
          if (i===0) total=res.pagination.total;
          if (total!==res.pagination.total) throw new Error("Tickets changed during refresh. Please refresh.");
          for (const ticket of res.data) { if (seen.has(ticket.id)) throw new Error("Ticket pages overlap. Please refresh."); seen.add(ticket.id); tickets.push(ticket); }
          if (!res.pagination.has_more) { if (tickets.length!==total) throw new Error("Incomplete ticket pages."); break; }
          if (res.pagination.next_offset<=offset) throw new Error("Invalid ticket offset.");
          offset=res.pagination.next_offset;
        }
        setWork({tickets,tasks,ticketTotal:total,taskTotal});
      } catch(e) {setWorkError(e instanceof Error ? e.message:"Workload data unavailable.");}
    }
    setLoading(false);
  }, [performance]);
  useEffect(() => {const timer=window.setTimeout(()=>{void load()},0);return ()=>window.clearTimeout(timer);},[load]);
  const list = rows ?? [];
  const couriers = useMemo(()=>[...new Set((rows??[]).map(r=>normalizedStatus(r.provider)))].sort(),[rows]);
  const filtered = useMemo(()=>filterInsights(rows??[],{from,through,client,courier}),[rows,from,through,client,courier]);
  const score = scoreShipments(filtered);
  const daily = segmentShipments(filtered,r=>indiaBookingDay(r.created_at)||"Unknown date").sort((a,b)=>b.key.localeCompare(a.key));
  const scoreClients = segmentShipments(filtered,r=>r.client_id);
  const scoreCouriers = segmentShipments(filtered,r=>normalizedStatus(r.provider));
  const scoreStatuses = segmentShipments(filtered,r=>normalizedStatus(r.status));
  const employeeWork = work ? scoreCurrentWork(work.tickets,work.tasks,Date.now()) : new Map();
  const employeeIds = [...new Set([...employees.map(e=>e.id),...employeeWork.keys()])];
  const workRows = employeeIds.map(id=>({id,name:id ? employees.find(e=>e.id===id)?.name??"Unknown employee "+id:"Unassigned",assignedClients:id?clients.filter(c=>c.assignedToEmployeeId===id).length:clients.filter(c=>!c.assignedToEmployeeId).length,...(employeeWork.get(id)??{openTickets:0,attentionTickets:0,closedTickets:0,openTasks:0,overdueTasks:0,completedTasks:0,cancelledTasks:0,unknownTasks:0})})).sort((a,b)=>b.attentionTickets-a.attentionTickets||a.name.localeCompare(b.name));
  const sourceReady = rows !== null;
  return <main className="flex flex-col gap-5">
    <header className="flex flex-wrap justify-between items-end gap-4 border-b border-border pb-5"><div><p className="text-xs uppercase font-bold tracking-widest text-primary">Source-backed insights</p><h1 className="text-2xl font-semibold">{performance?"Performance Center":"Analytics"}</h1><p className="text-sm text-muted-foreground">Authenticated shipment report {performance?"and current work assignments": "with booking trends and operational distribution"}.</p></div><div className="flex gap-2"><Link className="rounded-lg border px-3 py-2 text-xs font-semibold" href="/insights/reports">Open shipment report</Link><button disabled={loading} onClick={()=>void load()} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50"><RefreshCw size={14}/>Refresh</button></div></header>
    {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
    {loading && <p role="status" className="text-sm text-muted-foreground">Loading source records…</p>}
    {sourceReady && <>
      <section className={card}><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[["Booked from",from,setFrom],["Booked through",through,setThrough]].map(([label,value,set])=><label key={String(label)} className="text-xs font-semibold">{String(label)}<input type="date" className={inputClass+" mt-1"} value={String(value)} onChange={e=>{(set as (s:string)=>void)(e.target.value);setPage(0)}}/></label>)}<label className="text-xs font-semibold">Client<select className={inputClass+" mt-1"} value={client} onChange={e=>{setClient(e.target.value);setPage(0)}}><option value="">All clients</option>{[...new Set(list.map(r=>r.client_id))].sort().map(id=><option key={id} value={id}>{clients.find(c=>c.id===id)?.name??id}</option>)}</select></label><label className="text-xs font-semibold">Courier<select className={inputClass+" mt-1"} value={courier} onChange={e=>{setCourier(e.target.value);setPage(0)}}><option value="">All couriers</option>{couriers.map(c=><option key={c} value={c}>{c}</option>)}</select></label></div><p className="mt-3 text-xs text-muted-foreground">Booking dates in Asia/Kolkata; {fmt(filtered.length)} of {fmt(list.length)} records · Retrieved {new Date(updated).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})} IST.</p>{from&&through&&from>through&&<p role="alert" className="text-sm text-destructive">End date precedes start date.</p>}</section>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">{[["Shipments",fmt(score.total)],["Delivered",fmt(score.delivered)],["Active",fmt(score.active)],["Past ETA",fmt(score.pastEta)],["Exceptions",fmt(score.exceptions)],["Delivery rate",pct(score.deliveryRate)],["On-time delivered",pct(score.onTimeRate)],["Known ETA + delivery",fmt(score.deliveredWithEta)]].map(([label,value])=><article key={label} className={card}><p className="text-xl font-semibold">{value}</p><p className="text-xs text-muted-foreground">{label}</p></article>)}</div>
      <p className="text-xs text-muted-foreground">Delivery rate = delivered / all non-cancelled shipments. On-time rate = delivered on or before ETA in IST / delivered with both ETA and delivery timestamps. Past ETA uses the Worker delay value, including open late shipments. Unknown statuses are not assumed active or delivered.</p>
      {!performance?<><ScoreTable title="Status distribution" label="Status" rows={scoreStatuses} name={key=>key.replaceAll("_"," ")}/><ScoreTable title="Daily booking cohorts (IST)" label="Booked day" rows={daily.slice(page*30,page*30+30)} name={x=>x}/><div className="flex justify-end gap-2"><button disabled={page===0} onClick={()=>setPage(p=>p-1)} className="border rounded px-3 py-2 text-xs disabled:opacity-40">Previous</button><span className="text-xs self-center">Page {page+1} of {Math.max(1,Math.ceil(daily.length/30))}</span><button disabled={(page+1)*30>=daily.length} onClick={()=>setPage(p=>p+1)} className="border rounded px-3 py-2 text-xs disabled:opacity-40">Next</button></div></>:null}
      <ScoreTable title="Client shipment scorecard" label="Client" rows={scoreClients} name={id=>clients.find(c=>c.id===id)?.name??id}/><ScoreTable title="Courier shipment scorecard" label="Provider" rows={scoreCouriers} name={x=>x}/>
    </>}
    {!loading&&!sourceReady&&!error&&<EmptyState title="Report unavailable" description="Refresh to request the authenticated Worker report."/>}
    {performance&&<section className={card}><h2 className="font-semibold mb-2">Employee workload scorecard</h2><p className="text-xs text-muted-foreground mb-3">Current ticket and task ownership, not attribution of historical productivity. Independent of shipment filters.</p>{workError&&<p role="alert" className="text-destructive text-sm">{workError}</p>}{employeeLoadError&&<p role="alert" className="text-destructive text-sm">Employee directory unavailable: {employeeLoadError}</p>}{work&&<><p className="text-xs text-muted-foreground mb-3">{work.tickets.length}/{work.ticketTotal} tickets loaded; {work.tasks.length}/{work.taskTotal} tasks loaded{work.tasks.length<work.taskTotal?" (task counts are lower bounds)":""}. {employeesLoading?"Employee directory loading.":""}{work.tickets.length<work.ticketTotal?" Ticket counts are lower bounds.":""}</p><div className="overflow-x-auto"><table className={tableClass}><thead className="bg-muted text-muted-foreground"><tr>{["Employee","Current assigned clients","Open tickets","Attention","Closed tickets","Open tasks","Overdue tasks","Completed tasks","Cancelled tasks","Unknown tasks"].map(x=><th className="px-3 py-2" key={x}>{x}</th>)}</tr></thead><tbody className="divide-y divide-border">{workRows.map(r=><tr key={r.id}><th className="px-3 py-2 font-medium" scope="row">{r.name}</th>{[employeesLoading||employeeLoadError?"—":r.assignedClients,r.openTickets,r.attentionTickets,r.closedTickets,r.openTasks,r.overdueTasks,r.completedTasks,r.cancelledTasks,r.unknownTasks].map((x,i)=><td className="px-3 py-2" key={i}>{x}</td>)}</tr>)}</tbody></table></div><div className="mt-3 flex gap-3 text-sm"><Link className="text-primary underline" href="/support/tickets">Ticket desk</Link><Link className="text-primary underline" href="/tasks">Task oversight</Link><Link className="text-primary underline" href="/client-assignments">Client assignments</Link></div></>}</section>}
  </main>;
}
