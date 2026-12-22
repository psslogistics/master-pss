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
