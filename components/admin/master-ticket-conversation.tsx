"use client";

import {useCallback, useEffect, useRef, useState} from "react";
import {inputClass} from "@/components/admin/ui";
import {getPssActor, pssApi} from "@/lib/pss-api";
import {confirmedTicketReply, getTicketThreadView, mergeTicketMessagePage, TICKET_MESSAGE_PAGE_SIZE, type Conversation, type TicketReplyAttempts} from "@/lib/ticket-thread";
import {cn} from "@/lib/utils";

export default function MasterTicketConversation({ticketId, description, attempts}: {
  ticketId: string; description: unknown; attempts: TicketReplyAttempts;
}) {
  // Parent keys this component by exact record and actor-sensitive context.
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [reply, setReply] = useState("");
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [actor, setActor] = useState("");
  const actorRef = useRef("");
  const live = useRef(false);
  const requestSeq = useRef(0);
  const readLock = useRef(false);
  const shownPending = useRef(false);
  const sendLock = useRef(false);
  const endpoint = `/v1/tickets/${encodeURIComponent(ticketId)}/messages`;

  const read = useCallback(async(base: Conversation | null, afterSend=false) => {
    if (readLock.current || (!afterSend && sendLock.current)) return;
    readLock.current = true;
    const seq = ++requestSeq.current;
    setLoading(true); setError("");
    if (!base) setConversation(null);
    try {
      const exactActor = await getPssActor();
      if (!live.current || seq !== requestSeq.current) return;
      if (actorRef.current && actorRef.current !== exactActor) throw new Error("The signed-in account changed. Close this detail and select the ticket again.");
      actorRef.current = exactActor; setActor(exactActor);
      const saved = attempts.get(exactActor, ticketId);
      if (saved) { shownPending.current = true; setReply(saved.message); setPending(true); }
      else if (shownPending.current) { shownPending.current = false; setReply(""); setPending(false); }
      const offset = base?.nextOffset ?? 0;
      const page = await pssApi(`${endpoint}?limit=${TICKET_MESSAGE_PAGE_SIZE}&offset=${offset}`, { cache: "no-store", expectedActor: exactActor });
      const merged = mergeTicketMessagePage(base, page, ticketId);
      if (live.current && seq === requestSeq.current) { setConversation(merged); setError(""); }
    } catch (e) {
      if (live.current && seq === requestSeq.current) {
        setConversation(null);
        setError(e instanceof Error ? e.message : "The conversation could not be verified.");
      }
    } finally {
      if (seq === requestSeq.current) { readLock.current = false; if (live.current) setLoading(false); }
    }
  }, [attempts, endpoint, ticketId]);

  // A mount owns its deferred read. Strict Mode's setup/cleanup/setup cycle
  // must not start a duplicate auth lookup or allow an old read to update UI.
  const invalidateReads = useCallback(() => {
    live.current = false;
    requestSeq.current++;
    readLock.current = false;
  }, []);
  useEffect(() => {
    live.current = true;
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled && live.current) void read(null); });
    return () => { cancelled = true; invalidateReads(); };
  }, [read, invalidateReads]);

  async function sendReply() {
    if (!actor || !reply.trim() || !conversation || readLock.current || sendLock.current) return;
    sendLock.current = true; setSending(true); setError(""); setNotice("");
    let sent = false;
    try {
      const attempt = attempts.begin(actor, ticketId, reply.trim());
      shownPending.current = true; setPending(true);
      const result = await pssApi(endpoint, {method:"POST", cache:"no-store", expectedActor:actor, headers:{"Idempotency-Key":attempt.key}, body:JSON.stringify({message:attempt.message})});
      confirmedTicketReply(result, ticketId);
      attempts.complete(attempt); sent = true;
      if (!live.current) return;
      shownPending.current = false; setReply(""); setPending(false); setNotice("Reply acknowledged for this ticket. Refreshing conversation.");
      await read(null, true);
    } catch (e) {
      if (live.current) {
        setPending(Boolean(attempts.get(actor, ticketId)));
        setError((e instanceof Error ? e.message : "Reply could not be confirmed.") + (sent ? "" : " Retry the identical reply only; do not duplicate it."));
      }
    } finally {
      sendLock.current = false; if (live.current) setSending(false);
    }
  }

  const messages = conversation ? [...conversation.messages].reverse() : [];
  // Only a complete thread proves that the oldest row is the original request.
  const thread = getTicketThreadView(description, messages, conversation?.hasMore !== false);
  return <section className="min-w-0 space-y-3 rounded-xl border border-border bg-muted/20 p-3 [overflow-wrap:anywhere]" aria-label="Ticket conversation">
    <h3 className="text-sm font-semibold">Request &amp; conversation</h3>
    {thread.initialRequest && <div className="rounded-lg border border-border bg-background p-2 text-xs leading-5">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Initial request</p><p className="mt-1 whitespace-pre-wrap">{thread.initialRequest}</p>
    </div>}
    <button type="button" disabled={loading||sending} onClick={()=>void read(null)} className="min-h-11 rounded border px-3 py-2 text-sm disabled:opacity-50">Refresh newest messages</button>
    {loading && <p role="status" className="text-xs text-muted-foreground">Checking replies…</p>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {notice && <p role="status" className="text-xs">{notice}</p>}
    {conversation && <><p className="text-xs text-muted-foreground">Showing {conversation.messages.length} of {conversation.total} recorded messages (newest first, displayed oldest to newest).</p>
      {conversation.hasMore && <button type="button" disabled={loading||sending} onClick={()=>void read(conversation)} className="min-h-11 rounded border px-3 py-2 text-sm">Load older messages</button>}
      {thread.replies.length ? <div role="region" aria-label="Recorded support conversation" tabIndex={0} className="max-h-72 space-y-2 overflow-y-auto rounded-lg border border-border bg-background p-2">{thread.replies.map(message=><div key={message.id} className="rounded-lg bg-muted/50 p-2 text-xs leading-5"><p className="text-xs text-muted-foreground">{message.author_user_id??"Support"} · {message.created_at ? new Date(message.created_at).toLocaleString() : "Recently"}</p><p className="mt-1 whitespace-pre-wrap">{message.message}</p></div>)}</div> : <p className="text-xs text-muted-foreground">No replies recorded yet.</p>}
    </>}
    {pending && <p className="text-sm text-amber-800 dark:text-amber-300">An identical reply has an unconfirmed outcome. Do not enter another message until it is acknowledged.</p>}
    <label className="block text-sm font-medium">Support reply<textarea aria-label="Support reply" value={reply} disabled={pending||sending||!actor} onChange={event=>setReply(event.target.value)} rows={4} className={cn(inputClass,"h-auto py-2")} placeholder="Write a production support reply" /></label>
    <button type="button" disabled={!actor||!conversation||!reply.trim()||sending||loading} onClick={()=>void sendReply()} className="min-h-11 w-full rounded-lg bg-primary text-sm font-semibold text-primary-foreground disabled:opacity-50">{sending?"Sending…":pending?"Retry identical reply":"Send reply"}</button>
  </section>;
}
