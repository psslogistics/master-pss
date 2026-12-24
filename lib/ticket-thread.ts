export type TicketThreadMessage = { id: string; message: string; author_user_id?: string | null; created_at?: string | null };

export function getTicketThreadView(description: unknown, messages: TicketThreadMessage[], partial = false) {
  const initialRequest = String(description ?? "").trim();
  const firstIsInitialRequest = !partial && initialRequest.length > 0 && messages[0]?.message.trim() === initialRequest;
  return {
    initialRequest,
    replies: firstIsInitialRequest ? messages.slice(1) : messages,
  };
}

export const TICKET_MESSAGE_PAGE_SIZE = 100;
export type ScopedTicketMessage = TicketThreadMessage & { ticket_id: string };
export type MessagePage = { data: ScopedTicketMessage[]; pagination: { limit: number; offset: number; next_offset: number; total: number; has_more: boolean } };
export type Conversation = { messages: ScopedTicketMessage[]; nextOffset: number; total: number; hasMore: boolean };

/** Exact scope and stable coverage. Offset drift requires a fresh newest page,
 * never an apparently successful partial history belonging to another ticket. */
export function mergeTicketMessagePage(previous: Conversation | null, value: unknown, ticketId: string): Conversation {
  const page = value as MessagePage | null;
  const data = page?.data, p = page?.pagination;
  const offset = previous?.nextOffset ?? 0;
  if (!Array.isArray(data) || !p || p.limit !== TICKET_MESSAGE_PAGE_SIZE || p.offset !== offset ||
      data.length > TICKET_MESSAGE_PAGE_SIZE || !Number.isSafeInteger(p.total) || p.total < 0 ||
      p.next_offset !== offset + data.length || p.total < p.next_offset || typeof p.has_more !== "boolean" ||
      p.has_more !== (p.next_offset < p.total) || (p.has_more && data.length === 0) ||
      (previous !== null && (!previous.hasMore || p.total !== previous.total))) {
    throw new Error("Conversation changed while loading. Refresh the newest messages before continuing.");
  }
  const seen = new Set(previous?.messages.map(m => m.id) ?? []);
  for (const m of data) {
    if (!m || typeof m.id !== "string" || !m.id || m.ticket_id !== ticketId || typeof m.message !== "string" || seen.has(m.id)) {
      throw new Error("A conversation page is incomplete or belongs to a different ticket. Refresh before continuing.");
    }
    seen.add(m.id);
  }
  return { messages: [...(previous?.messages ?? []), ...data], nextOffset: p.next_offset, total: p.total, hasMore: p.has_more };
}

export function selectedVisibleRecord<T extends {id: string}>(rows: T[], preferred: string | null): T | undefined {
  // An explicit selection that becomes hidden is not permission to act on
  // either the hidden row or an unrelated automatic replacement.
  return preferred === null ? rows[0] : rows.find(row => row.id === preferred);
}

export type ReplyAttempt = { actor: string; ticketId: string; message: string; key: string; startedAt: number };
export class TicketReplyAttempts {
  private pending = new Map<string, ReplyAttempt>();
  private readonly createKey: () => string;
  private readonly now: () => number;
  constructor(createKey: () => string, now: () => number = Date.now) { this.createKey = createKey; this.now = now; }
  private signature(actor: string, ticketId: string) { return JSON.stringify([actor, ticketId]); }
  get(actor: string, ticketId: string) { return this.pending.get(this.signature(actor, ticketId)); }
  begin(actor: string, ticketId: string, message: string) {
    if (!actor || !ticketId || !message.trim()) throw new Error("A signed-in operator, ticket and reply are required.");
    const signature = this.signature(actor, ticketId);
    const existing = this.pending.get(signature);
    if (existing) {
      if (existing.message !== message) throw new Error("Verify the unconfirmed reply before writing a different one.");
      if (this.now() - existing.startedAt >= 23 * 60 * 60 * 1000) throw new Error("The safe retry window expired. Review the conversation before another action.");
      return existing;
    }
    if (this.pending.size >= 100) throw new Error("Too many unconfirmed requests. Review the conversation register first.");
    const attempt = { actor, ticketId, message, key: this.createKey(), startedAt: this.now() };
    this.pending.set(signature, attempt);
    return attempt;
  }
  complete(attempt: ReplyAttempt) {
    const signature = this.signature(attempt.actor, attempt.ticketId);
    if (this.pending.get(signature)?.key === attempt.key) this.pending.delete(signature);
  }
}

export function confirmedTicketReply(value: unknown, ticketId: string) {
  const response = value as {ok?: boolean; data?: {id?: unknown; ticket_id?: unknown}} | null;
  if (response?.ok !== true || response.data?.ticket_id !== ticketId || typeof response.data.id !== "string" || !response.data.id.trim()) {
    throw new Error("Reply response did not confirm this exact ticket. Refresh or retry only the identical request.");
  }
  return response.data.id;
}
