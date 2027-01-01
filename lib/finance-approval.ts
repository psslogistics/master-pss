type FinanceRecord = Record<string, unknown> | undefined;

// The Worker is the authority. Fail closed if the loaded metadata is missing.
export function financeApprovalAllowed(href: string, record: FinanceRecord) {
  if (!record || typeof record.status !== "string" || record.status.toLowerCase() !== "pending") return false;
  if (href === "/finance/wallets") return true;
  if (href !== "/finance/billing-invoices") return false;
  return Object.hasOwn(record, "shipment_id") && Object.hasOwn(record, "paid_at") && !record.shipment_id && !record.paid_at;
}
export function financeApprovalNotice(href: string, record: FinanceRecord) {
  if (financeApprovalAllowed(href, record)) return href === "/finance/wallets"
    ? "Approve only after checking the adjustment against the actual transaction. Approval affects the available wallet balance."
    : "Approval reviews the manual invoice. It never records payment.";
  if (href === "/finance/wallets") return "This wallet record is not pending. Settled transactions require a reconciled adjustment, not a status change.";
  return "Shipment invoices and settled records require the dedicated Finance reconciliation workflow. No status-only payment or void is allowed.";
}

export function financeRequest(href: string, form: Record<string, string>) {
  if (!form.client) throw Error("Choose the billing client.");
  const raw = form.amount?.trim() ?? "";
  const amount = Number(raw);
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw) || !(amount > 0) || !Number.isSafeInteger(Math.round(amount * 100)) || Math.round(amount * 100) / 100 !== amount)
    throw Error("Enter a positive amount in rupees with at most two decimal places.");
  if (href === "/finance/wallets") {
    if (!["Credit","Debit"].includes(form.direction)) throw Error("Choose Credit or Debit.");
    if ((form.reason?.trim().length ?? 0) < 3) throw Error("Add a clear adjustment reason.");
    return { client_id: form.client, amount, type: form.direction.toLowerCase(), reference: form.reason.trim() };
  }
  if (href !== "/finance/billing-invoices") throw Error("Unknown finance action.");
  const invoice_number = form.invoiceNumber?.trim().toUpperCase() ?? "";
  if (!/^[A-Z0-9][A-Z0-9/-]{0,49}$/.test(invoice_number) || invoice_number === "INV-PENDING-REFERENCE")
    throw Error("Enter a unique invoice number (1–50 characters, starting with a letter or digit; / and - allowed).");
  const due_date = form.dueDate || undefined;
  if (due_date && (!/^\d{4}-\d{2}-\d{2}$/.test(due_date) || !Number.isFinite(Date.parse(due_date)) || new Date(due_date).toISOString().slice(0,10) !== due_date))
    throw Error("Enter a valid due date.");
  return { client_id: form.client, amount, invoice_number, due_date };
}

export function financeMoney(value: unknown, currency: unknown = "INR") {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim()) || !Number.isFinite(Number(value))) return "Amount unavailable";
  const prefix = currency === "INR" ? "₹" : String(currency) + " ";
  return prefix + Number(value).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function invoiceRow(item: Record<string, unknown>, client: string) {
  const invoice = String(item.invoice_number || "Missing invoice number");
  const reference = [...new Set([item.shipment_pss_reference, item.lr_number, item.master_awb, item.tracking_number, item.shipment_id].filter(Boolean))].join(" · ");
  return {
    id: String(item.id),
    title: invoice + " · " + financeMoney(item.amount, item.currency),
    detail: [client, reference || "Manual invoice", item.due_date && "Due " + item.due_date, item.id].filter(Boolean).join(" · "),
    meta: String(item.created_at ?? ""),
    status: String(item.status ?? "unknown"),
    raw: item
  };
}
