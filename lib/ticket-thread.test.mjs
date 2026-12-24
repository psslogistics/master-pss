import assert from "node:assert/strict";
import test from "node:test";
import { getTicketThreadView } from "./ticket-thread.ts";

test("legacy tickets keep their original request visible when no reply rows exist", () => {
  assert.deepEqual(getTicketThreadView("Please arrange urgent delivery", []), {
    initialRequest: "Please arrange urgent delivery",
    replies: [],
  });
});

test("new ticket initial message is not duplicated as a reply", () => {
  const initial = { id: "initial", message: "Please arrange urgent delivery" };
  const reply = { id: "reply", message: "We are checking with the courier" };
  assert.deepEqual(getTicketThreadView(initial.message, [initial, reply]), {
    initialRequest: initial.message,
    replies: [reply],
  });
});

test("reply history remains intact when the initial message is absent from the thread", () => {
  const reply = { id: "reply", message: "We are checking with the courier" };
  assert.deepEqual(getTicketThreadView("Original request", [reply]), {
    initialRequest: "Original request",
    replies: [reply],
  });
});

test("blank descriptions do not hide the first actual reply", () => {
  const reply = { id: "reply", message: "We are checking with the courier" };
  assert.deepEqual(getTicketThreadView("  ", [reply]), {
    initialRequest: "",
    replies: [reply],
  });
});

import { mergeTicketMessagePage, selectedVisibleRecord, TicketReplyAttempts, confirmedTicketReply } from "./ticket-thread.ts";
const msg=(id,ticket_id="a",message=id)=>({id,ticket_id,message});
const page=(data,offset,total)=>({data,pagination:{limit:100,offset,total,next_offset:offset+data.length,has_more:offset+data.length<total}});
test("newest 100 of 550 then older pages retain honest coverage, scoped exact IDs",()=>{
 const newest=Array.from({length:100},(_,i)=>msg("m"+(550-i)));
 let result=mergeTicketMessagePage(null,page(newest,0,550),"a");
 assert.equal(result.messages[0].id,"m550");assert.equal(result.total,550);assert.equal(result.hasMore,true);
 const older=Array.from({length:100},(_,i)=>msg("m"+(450-i)));
 result=mergeTicketMessagePage(result,page(older,100,550),"a");
 assert.equal(result.messages[199].id,"m351");assert.equal(result.nextOffset,200);
});
test("cross-ticket reply, repeated ID, count drift, incorrect offset and missing pagination fail closed",()=>{
 const first=mergeTicketMessagePage(null,page([msg("m1")],0,2),"a");
 assert.throws(()=>mergeTicketMessagePage(first,page([msg("other","b")],1,2),"a"),/different ticket/);
 assert.throws(()=>mergeTicketMessagePage(first,page([msg("m1")],1,2),"a"),/different ticket/);
 assert.throws(()=>mergeTicketMessagePage(first,page([msg("m2")],1,3),"a"),/changed/);
 assert.throws(()=>mergeTicketMessagePage(first,page([msg("m2")],0,2),"a"),/changed/);
 assert.throws(()=>mergeTicketMessagePage(null,{data:[msg("m1")]},"a"),/changed/);
});
test("a partial thread does not hide an older reply just because it repeats the request text",()=>{
 const reply={id:"r",message:"Original"};
 assert.deepEqual(getTicketThreadView("Original",[reply],true).replies,[reply]);
});
test("filtering an explicit selection never falls back to a hidden or unrelated record",()=>{
 assert.deepEqual(selectedVisibleRecord([{id:"b"}],null),{id:"b"});
 assert.equal(selectedVisibleRecord([{id:"b"}],"a"),undefined);
 assert.equal(selectedVisibleRecord([],"a"),undefined);
 assert.equal(selectedVisibleRecord([{id:"b"}],"b").id,"b");
});
test("reply retry keeps one stable key for the operator/ticket and disallows changed text",()=>{
 let id=0,now=0;const attempts=new TicketReplyAttempts(()=>String(++id),()=>now);
 const a=attempts.begin("actor-a","ticket-a","reply");
 assert.equal(attempts.begin("actor-a","ticket-a","reply").key,a.key);
 assert.notEqual(attempts.begin("actor-b","ticket-a","reply").key,a.key);
 assert.notEqual(attempts.begin("actor-a","ticket-b","reply").key,a.key);
 assert.throws(()=>attempts.begin("actor-a","ticket-a","other"),/unconfirmed/);
 now=24*60*60*1000;
 assert.throws(()=>attempts.begin("actor-a","ticket-a","reply"),/expired/);
 attempts.complete(a);assert.notEqual(attempts.begin("actor-a","ticket-a","reply").key,a.key);
});
test("partial or mismatched acknowledgement cannot clear an uncertain reply attempt",()=>{
 assert.equal(confirmedTicketReply({ok:true,data:{id:"message-a",ticket_id:"a"}},"a"),"message-a");
 assert.throws(()=>confirmedTicketReply({ok:true,data:{id:"message-b",ticket_id:"b"}},"a"),/exact ticket/);
 assert.throws(()=>confirmedTicketReply({ok:true,data:{ticket_id:"a"}},"a"),/exact ticket/);
 assert.throws(()=>confirmedTicketReply({data:{id:"message-a",ticket_id:"a"}},"a"),/exact ticket/);
});
