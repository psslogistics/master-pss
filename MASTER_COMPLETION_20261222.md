# Master completion candidate, 2026-12-22

- Analytics: live Worker report, validated report count, IST booking filters, source-backed status/cohort and client/provider breakdowns.
- Performance Center: client/provider scorecards with defined denominators and ETA coverage. Current employee ticket/task assignments; no unsupported historical attribution. Ticket and task pagination capped at 20 pages each; partial coverage explicitly disclosed.
- Configuration: real deployed code-defined workflow registry; notification preference rules and most recent notification evidence; email-only external report delivery readiness; scheduled Worker job state and recorded counters through /v1/ops/scheduled-jobs. No external message or manual scheduler execution enabled.
- Disabled configuration proposals: create/edit/archive and authenticated read-back using ops.draft.* master record namespace, not runtime activation. Requires Worker namespace validation and telemetry rollout alongside this release. No credentials stored intentionally, no changes to workspace URLs, account keys, payments, or pricing.
- Platform Settings: verified profile saving and links to existing authoritative modules rather than duplicate inert global values.
- Additional fixes: shipment report filter/display uses IST with UTC parsing, failed refresh clears stale export, unchanged idempotency header on authentication refresh.

Remaining: Provider-approved email sender, credentials and templates; approved custom workflow/notification execution definition and owner; deployment-controlled scheduler cadence (no manual run or retry buttons by design), true historical employee productivity attribution. A draft is not a runtime rule. Do not mark external integrations active.

Email is the sole supported external report-delivery channel. SMS and WhatsApp configuration choices are removed; historical disabled drafts are retained in storage but omitted from editing. In-app notification records remain unchanged.

Internal operations follow-up: explicit client/courier selection, verified saved warehouse and server quote/preflight, validated mixed dimensions and invoice documents, stable duplicate-submission guard, server-authenticated credit booking without wallet flags, manifested pickup candidates only and requested windows, staff owner assignment without carrier status override, live tracking refresh and authenticated provider PDF label/LR/POD. Accurate recorded weights replace fabricated 20kg display floor. Carrier cancellation controls not exposed because the verified Delhivery cancellation path is unavailable; pickup windows are requested, not carrier-confirmed. No production changes.
Staff pickup requires the Worker-issued eligible-for-pickup flag and an existing scoped manifested shipment; arbitrary AWB entry is not available.
