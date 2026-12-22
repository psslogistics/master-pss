"use client";

import Link from "next/link";
import { useCallback,useEffect,useState } from "react";
import { RefreshCw } from "lucide-react";
import { pssApi } from "@/lib/pss-api";
import { StatusBadge } from "@/components/admin/ui";
import { OpsDraftWorkspace } from "@/components/admin/ops-draft-workspace";
import { notificationPreferences, summarizeNotifications, validJobData, workflowRules, type JobStatus, type NotificationRow } from "@/lib/operational-controls";
type Module="workflow"|"notifications"|"channels"|"jobs"|"settings";
type LiveData={notifications:NotificationRow[]|null;jobs:JobStatus[]|null;error:string;checkedAt:string};
const titles:Record<Module,[string,string]>={
  workflow:["Workflow Rules","Inspect the existing deployed rule implementation and the operational modules where its results are managed."],
  notifications:["Notification Rules","Inspect in-app routing preferences and recent notification evidence."],
  channels:["Communication Channels","Review email-only external delivery readiness and in-app notification records without exposing sender credentials."],
  jobs:["Scheduled Jobs","Inspect scheduled Worker processes and the most recently recorded execution state."],
  settings:["Platform Settings","Review actual configuration ownership and manage supported controls in their owning module."],
};
const panel="rounded-xl border border-border bg-card p-4 shadow-xs";
const moment=(value:string|null)=>value?new Date(value).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})+" IST":"Not recorded";
const links = [
  ["Authorization and identity","Supabase-backed role and employee permissions.","/roles-permissions","Roles & Permissions"],
  ["Client pricing","Versioned per-client and per-courier lane rates, surcharges and minimums.","/pricing","Client Pricing"],
  ["Carrier eligibility","Configured courier account policies and capability gates.","/integrations/couriers","Courier Integrations"],
  ["Import and source data","Versioned operational dataset publication.","/data-imports","Data Imports"],
  ["Storage and database usage","D1 quota and billing monitor.","/development-bills","Development Bills"],
  ["Scheduled maintenance","Five-minute Worker scheduler; cadence is deployment-owned.","/automation/scheduled-jobs","Scheduled Jobs"],
  ["API credentials","Manage explicitly scoped credentials; no secrets displayed in settings.","/integrations/api-webhooks","API Keys & Webhooks"],
] as const;
export default function OperationalControlsWorkspace({ module }: {module:Module}) {
  const [data,setData]=useState<LiveData>({notifications:null,jobs:null,error:"",checkedAt:""});
  const [loading,setLoading]=useState(module==="jobs"||module==="channels"||module==="notifications");
  const live=module==="jobs"||module==="channels"||module==="notifications";
  const load=useCallback(async()=>{
    if (!live) return;
    setLoading(true);setData({notifications:null,jobs:null,error:"",checkedAt:""});
    try {
      if(module==="jobs"){
        const result=await pssApi<{data?:{jobs?:unknown}}>("/v1/ops/scheduled-jobs",{cache:"no-store"});
        if(!validJobData(result.data?.jobs)) throw new Error("Scheduled-job telemetry returned an invalid response.");
        setData({jobs:result.data.jobs,notifications:null,error:"",checkedAt:new Date().toISOString()});
      }else{
        const result=await pssApi<{data?:NotificationRow[]}>("/v1/notifications",{cache:"no-store"});
        if(!Array.isArray(result.data)) throw new Error("In-app notification service returned an invalid response.");
        setData({jobs:null,notifications:result.data,error:"",checkedAt:new Date().toISOString()});
      }
    }catch(e){setData({jobs:null,notifications:null,error:e instanceof Error?e.message:"Source unavailable.",checkedAt:""});}
    finally{setLoading(false);}
  },[module,live]);
  useEffect(()=>{const timer=window.setTimeout(()=>void load(),0);return()=>window.clearTimeout(timer);},[load]);
  const [title,description]=titles[module];
  const counts=summarizeNotifications(data.notifications??[]);
  return <main className="flex flex-col gap-5">
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5"><div><p className="text-xs uppercase font-bold tracking-widest text-primary">Operational controls</p><h1 className="text-2xl font-semibold">{title}</h1><p className="text-sm text-muted-foreground">{description}</p></div>{live&&<button disabled={loading} onClick={()=>void load()} className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50"><RefreshCw size={14}/>Refresh</button>}</header>
    {loading&&<p role="status" className="text-sm text-muted-foreground">Checking authenticated source…</p>}
    {data.error&&<p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{module==="jobs"?"Job telemetry unavailable; this does not mean scheduled processes have stopped. ":"Notification evidence unavailable. "}{data.error}</p>}
    {data.checkedAt&&<p className="text-xs text-muted-foreground">Checked {moment(data.checkedAt)}</p>}
    {module==="workflow"&&<><p className="text-sm text-muted-foreground">These are code-defined workflows, not user-editable custom rules. The registry describes their implementation; live execution evidence is available in <Link href="/automation/scheduled-jobs" className="underline text-primary">Scheduled Jobs</Link>. Changing triggers or actions requires a reviewed Worker release.</p><section className={panel}><div className="overflow-x-auto"><table className="text-xs text-left w-full min-w-[800px]"><thead className="bg-muted text-muted-foreground"><tr>{["Rule","Trigger","Condition","Action","Control"].map(x=><th className="px-3 py-2" key={x}>{x}</th>)}</tr></thead><tbody className="divide-y divide-border">{workflowRules.map(rule=><tr key={rule.key}><th scope="row" className="font-medium px-3 py-3">{rule.label}</th><td className="px-3 py-3">{rule.trigger}</td><td className="px-3 py-3">{rule.condition}</td><td className="px-3 py-3">{rule.action}</td><td className="px-3 py-3"><Link className="text-primary underline" href={rule.destination}>{rule.destinationLabel}</Link></td></tr>)}</tbody></table></div></section></>}
    {module==="channels"&&<section className="grid gap-3 sm:grid-cols-2"><article className={panel}><div className="flex items-center justify-between"><h2 className="font-semibold">In-app notifications</h2><StatusBadge tone={data.notifications!==null?"positive":"neutral"}>{data.notifications!==null?"Source reachable":"Not verified"}</StatusBadge></div><p className="text-sm mt-2 text-muted-foreground">Authenticated Worker notification records. {data.notifications!==null?`${data.notifications.length} recent records returned; this is not external delivery success.`:""}</p><Link className="inline-block mt-3 text-sm underline text-primary" href="/system/notifications">Open notification center</Link></article>{[["Email","Email is the only supported external report delivery channel. A verified sender/domain, delivery provider, credentials, and approved templates are required. Supabase authentication email is a separate service."]].map(([label,reason])=><article className={panel} key={label}><div className="flex justify-between items-center"><h2 className="font-semibold">{label}</h2><StatusBadge tone="warning">Operational delivery not configured</StatusBadge></div><p className="mt-2 text-sm text-muted-foreground">{reason}</p><p className="mt-2 text-xs">No send or test-send action is enabled.</p></article>)}</section>}
    {module==="notifications"&&<>
      <section className={panel}><h2 className="font-semibold">In-app preference routing</h2><p className="text-sm text-muted-foreground mb-3">The Worker applies confirmed client preference flags to in-app reads. This cannot be used to infer external delivery or configure a new notification trigger.</p><table className="w-full text-xs text-left"><thead className="bg-muted"><tr><th className="p-2">Category</th><th className="p-2">Preference</th><th className="p-2">Behavior</th></tr></thead><tbody className="divide-y divide-border">{notificationPreferences.map(p=><tr key={p.key}><th scope="row" className="p-2">{p.label}</th><td className="p-2">{p.preference}</td><td className="p-2">Explicitly disabled flag suppresses category for client reads</td></tr>)}</tbody></table></section>
      {data.notifications!==null&&<section className={panel}><h2 className="font-semibold">Recent notification evidence</h2><p className="text-xs text-muted-foreground mb-3">Most recent {data.notifications.length} of up to 100 records; not lifetime totals.</p><table className="w-full text-xs text-left"><thead className="bg-muted"><tr>{["Category","Records","Unread","Unknown read state"].map(x=><th className="p-2" key={x}>{x}</th>)}</tr></thead><tbody className="divide-y divide-border">{counts.map(r=><tr key={r.category}><th scope="row" className="p-2">{r.category}</th><td className="p-2">{r.total}</td><td className="p-2">{r.unread}</td><td className="p-2">{r.unknownRead}</td></tr>)}</tbody></table>{counts.length===0&&<p className="text-sm text-muted-foreground p-4">No recent records.</p>}</section>}
      <div className="flex gap-3"><Link className="text-primary underline text-sm" href="/system/notifications">Manage read/acknowledgement states</Link><Link className="text-primary underline text-sm" href="/integrations/channels">View channels</Link></div>
    </>}
    {module==="jobs"&&<>
      <p className="text-xs text-muted-foreground">Three independently recorded job groups run from the Worker cron. Counts cover recorded runs since telemetry activation, not historical execution. Maintenance contains sequential stages; a failed group does not identify individual-stage success. Report email sweep success is not proof of any email send or delivery.</p>
      {data.jobs!==null&&<section className={panel}><div className="overflow-auto"><table className="w-full min-w-[760px] text-xs text-left"><thead className="bg-muted text-muted-foreground"><tr>{["Job","Schedule (UTC)","Latest state","Started","Finished","Recorded runs","Succeeded","Failed"].map(x=><th key={x} className="p-2">{x}</th>)}</tr></thead><tbody className="divide-y divide-border">{data.jobs.map(j=><tr key={j.key}><th scope="row" className="p-2">{j.label}</th><td className="p-2 font-mono">{j.schedule}</td><td className="p-2"><StatusBadge tone={j.last_status==="succeeded"?"positive":j.last_status==="failed"?"critical":j.last_status==="running"?"warning":"neutral"}>{j.last_status??"No run recorded"}</StatusBadge></td><td className="p-2">{moment(j.last_started_at)}</td><td className="p-2">{moment(j.last_finished_at)}</td><td className="p-2">{j.run_count}</td><td className="p-2">{j.success_count}</td><td className="p-2">{j.failure_count}</td></tr>)}</tbody></table></div>{!data.jobs.length&&<p className="text-sm mt-2 text-muted-foreground">No job telemetry available yet.</p>}</section>}
      <section className={panel}><h2 className="font-semibold">Configured job registry</h2><p className="text-sm text-muted-foreground mt-2">Every five minutes (UTC): support SLA sweep, shipment maintenance, and report email sweep. Shipment maintenance checks required schema, pending bookings, provider references, deferred billing, weights, shipment tracking and pickup status. The report sweep observes authorized schedules and their configured delivery gates; its success does not confirm a message was sent or delivered. Cadence, manual execution and retries are deployment-controlled, not editable here.</p><Link className="inline-block mt-3 text-primary underline text-sm" href="/automation/workflow-rules">Review workflow rules</Link></section>
    </>}
    {module==="settings"&&<section className={panel}><h2 className="font-semibold">Configuration ownership</h2><p className="text-sm text-muted-foreground mb-4">Manage operational settings in their authoritative modules. No duplicate global settings or unconnected save controls are shown. Personal profile settings are separate.</p><div className="divide-y divide-border">{links.map(([label,description,href,action])=><article className="py-3 flex flex-wrap justify-between gap-3" key={href}><div><h3 className="font-medium">{label}</h3><p className="text-sm text-muted-foreground">{description}</p></div><Link href={href} className="text-sm text-primary underline self-center">{action}</Link></article>)}</div></section>}
    {module!=="jobs"&&<OpsDraftWorkspace module={module}/> }
  </main>;
}
