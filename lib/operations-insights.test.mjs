import assert from "node:assert/strict";
import test from "node:test";
import { indiaBookingDay, utcMillis, filterInsights, normalizedStatus, scoreShipments, segmentShipments, scoreCurrentWork, readTaskScorecardPages } from "./operations-insights.ts";
import { summarizeNotifications, validJobData, workflowRules } from "./operational-controls.ts";
import { validateDraft, parseDraft, draftPayload, draftTargets } from "./ops-drafts.ts";
import { filterShipmentReportRows } from "./shipment-report.ts";
const rows=[
 {id:"a",client_id:"A",provider:"Delhivery",status:"Delivered",created_at:"2026-12-21 19:00:00",edd:"2026-12-22",delivered_at:"2026-12-21T19:01:00Z",delay_days:0},
 {id:"b",client_id:"A",provider:"Delhivery",status:"delivered",created_at:"2026-12-22",edd:"2026-12-22",delivered_at:"2026-12-23",delay_days:1},
 {id:"c",client_id:"B",provider:"Trackon",status:"delivered",created_at:"2026-12-22",delay_days:0},
 {id:"d",client_id:"B",provider:"Trackon",status:"in transit",created_at:"2026-12-22",delay_days:2},
 {id:"e",client_id:"B",provider:"Trackon",status:"cancelled",created_at:"2026-12-22"},
 {id:"f",client_id:"A",provider:"Delhivery",status:"rto",created_at:"2026-12-22"},
 {id:"g",client_id:"A",status:"unknown",created_at:null},
 {id:"h",client_id:"A",status:"exception",created_at:"2026-12-22",delay_days:3}
];
test("D1 UTC timestamps cross midnight in India consistently in analytics and reports",()=>{
 assert.equal(indiaBookingDay("2026-12-21 18:29:59"),"2026-12-21");
 assert.equal(indiaBookingDay("2026-12-21 18:30:00"),"2026-12-22");
 assert.equal(utcMillis("2026-12-21 18:30:00"),Date.parse("2026-12-21T18:30:00Z"));
 assert.equal(indiaBookingDay(""),"");
 assert.equal(indiaBookingDay("bad"),"");
 const filter={from:"2026-12-22",through:"2026-12-22",client:"A",courier:"delhivery"};
 assert.deepEqual(filterInsights(rows,filter).map(x=>x.id),["a","b","f"]);
 assert.ok(filterShipmentReportRows(rows,{dateFrom:"2026-12-22",dateTo:"2026-12-22"}).some(r=>r.id==="a"));
 assert.deepEqual(filterInsights(rows,{from:"2026-12-23",through:"2026-12-22",client:"",courier:""}),[]);
});
test("performance rates use correct denominators; missing ETA and unknown status are not silently counted",()=>{
 const score=scoreShipments(rows);
 assert.equal(score.delivered,3);
 assert.equal(score.active,2);
 assert.equal(score.cancelled,1);
 assert.equal(score.returned,1);
 assert.equal(score.other,1);
 assert.equal(score.exceptions,1);
 assert.equal(score.deliveredWithEta,2);
 assert.equal(score.onTimeDelivered,1);
 assert.equal(score.onTimeRate,50);
 assert.equal(score.deliveryRate,3/7*100);
 assert.equal(score.pastEta,3);
 assert.equal(scoreShipments([]).deliveryRate,null);
 assert.equal(scoreShipments([rows[4]]).deliveryRate,null);
 const grouped=segmentShipments(rows,r=>normalizedStatus(r.provider));
 assert.equal(grouped.reduce((sum,g)=>sum+g.total,0),rows.length);
 assert.equal(grouped.find(g=>g.key==="unknown").total,2);
});
test("workload reports current ownership, closed, SLA attention and task due time",()=>{
 const work=scoreCurrentWork([
  {id:"1",assigned_to_user_id:"E1",status:"resolved",sla_due_at:"2026-12-20"},
  {id:"2",assigned_to_user_id:"E1",status:"open",sla_due_at:"2026-12-22 11:59:00"},
  {id:"3",assigned_to_user_id:"E1",status:"open",sla_due_at:"2026-12-25"},
  {id:"4",assigned_to_user_id:"",status:"open"},
  {id:"5",status:"closed",escalation_state:"overdue"},
 ],[{id:"t1",assigned_to_user_id:"E1",status:"pending",due_at:"2026-12-20"},{id:"t2",assigned_to_user_id:"E1",status:"completed",due_at:"2026-12-20"},{id:"t3",assigned_to_user_id:"E1",status:"cancelled",due_at:"2026-12-20"},{id:"t4",assigned_to_user_id:"E1",status:"unrecognized",due_at:"2026-12-20"},{id:"t5",assigned_to_user_id:"E1",status:"pending",due_at:"2026-12-22"}],Date.parse("2026-12-22T12:00:00Z"));
 assert.deepEqual(work.get("E1"),{openTickets:2,attentionTickets:1,closedTickets:1,openTasks:2,overdueTasks:1,completedTasks:1,cancelledTasks:1,unknownTasks:1});
 assert.equal(work.get("").attentionTickets,1);
 assert.equal(work.get("").closedTickets,1);
});
test("notifications dedupe and do not assume missing state read/unread",()=>{
 assert.deepEqual(summarizeNotifications([{id:"a",category:"Billing",is_read:0},{id:"a",category:"Other",is_read:1},{id:"b",category:"Billing",is_read:null},{id:"c",category:"Billing",is_read:true}]),[{category:"Billing",total:3,unread:1,unknownRead:1}]);
});
test("actual job telemetry shape permits never-run jobs but rejects invalid counts/status/duplicate groups",()=>{
 const row={key:"support_sla",label:"Support SLA",schedule:"*/5 * * * *",last_started_at:null,last_finished_at:null,last_status:null,run_count:0,success_count:0,failure_count:0};
 assert.ok(validJobData([row]));
 assert.ok(validJobData([{...row,last_status:"failed",run_count:1,failure_count:1,last_started_at:"2026-12-22T12:00:00Z",last_finished_at:"2026-12-22T12:00:03Z"}]));
 assert.equal(validJobData([row,row]),false);
 assert.equal(validJobData([{...row,success_count:1}]),false);
 assert.equal(validJobData([{...row,last_status:"healthy"}]),false);
 assert.equal(validJobData([{...row,last_started_at:"invalid"}]),false);
 assert.ok(workflowRules.every(r=>r.destination.startsWith("/")));
});
test("configuration proposals are disabled, bounded, target validated, and reject secrets",()=>{
 for(const [module,targets] of Object.entries(draftTargets)){
  const input={title:" Proposal ",target:targets[0],proposal:" Set policy after approval "};
  const payload=draftPayload(module,"example-id",input);
  assert.equal(payload.payload.enabled,false);
  assert.equal(payload.status,"draft");
  assert.equal(payload.client_id,null);
  assert.equal(payload.title,"Proposal");
  const stored={...payload,payload_json:JSON.stringify(payload.payload)};
  assert.deepEqual(parseDraft(module,stored),{id:"example-id",title:"Proposal",target:targets[0],proposal:"Set policy after approval",status:"draft"});
  assert.equal(parseDraft(module,{...stored,payload_json:JSON.stringify({...payload.payload,enabled:true})}),null);
  assert.equal(parseDraft(module,{...stored,client_id:"client"}),null);
  assert.equal(parseDraft(module,{...stored,kind:"wrong"}),null);
  assert.equal(parseDraft(module,{...stored,status:"active"}),null);
  assert.equal(draftPayload(module,"example-id",input,"archived").status,"archived");
 }
 assert.throws(()=>validateDraft("channels",{title:"Test",target:"email",proposal:"API key: abc"}),/credentials/);
 assert.throws(()=>validateDraft("channels",{title:"Test",target:"fake",proposal:"x"}),/target/);
 assert.throws(()=>validateDraft("settings",{title:"Test",target:"other-settings",proposal:"x".repeat(501)}),/500/);
});

test("task scorecard paginates greater than 100 rows and exposes bounded partial coverage", async ()=>{
 const rows=Array.from({length:215},(_,i)=>({id:"t"+i,status:"pending"}));
 const page=async offset=>({data:rows.slice(offset,offset+100),pagination:{offset,limit:100,total:rows.length,has_more:offset+100<rows.length}});
 assert.deepEqual(await readTaskScorecardPages(page),{tasks:rows,total:215});
 assert.deepEqual(await readTaskScorecardPages(page,2),{tasks:rows.slice(0,200),total:215});
 await assert.rejects(()=>readTaskScorecardPages(async offset=>({data:rows.slice(0,100),pagination:{offset,limit:100,total:215,has_more:true}})),/overlap/);
 await assert.rejects(()=>readTaskScorecardPages(async offset=>({data:rows.slice(offset,offset+100),pagination:{offset,limit:100,total:offset?216:215,has_more:true}})),/changed/);
 await assert.rejects(()=>readTaskScorecardPages(async()=>({data:rows.slice(0,100)})),/Incomplete task response/);
});

test("external report delivery is email only; retired channel drafts are not editable",()=>{
 assert.deepEqual(draftTargets.channels,["email"]);
 const email=draftPayload("channels","email-draft",{title:"Email",target:"email",proposal:"Approved sender required"});
 assert.equal(email.payload.enabled,false);
 assert.equal(parseDraft("channels",{...email,payload_json:JSON.stringify(email.payload)})?.target,"email");
 for(const target of ["sms","whatsapp"]){
   assert.throws(()=>draftPayload("channels","retired",{title:"Retired",target,proposal:"Prior draft"}),/target/);
   const historical={...email,id:"retired",title:"Retired draft",status:"draft",payload_json:JSON.stringify({...email.payload,target})};
   assert.equal(parseDraft("channels",historical),null);
   assert.equal(parseDraft("channels",{...historical,status:"archived"}),null);
   assert.equal(JSON.parse(historical.payload_json).target,target);
 }
 assert.ok(draftTargets.notifications.includes("shipments"));
 assert.ok(draftTargets.notifications.includes("support"));
});
