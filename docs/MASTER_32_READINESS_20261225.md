# Master panel: production-readiness checklist

Scope: source and synthetic tests against deployed Master `84fb5f306d924da45481af43ab831036edf1d936`. All changes are isolated; no rates, accounts, credentials, migrations, external services, or production settings changed. This checklist does not constitute independent Worker/provider, finance, production TLS, disaster recovery or operational acceptance.

| # | Prompt | Master evidence and disposition |
|---|---|---|
| 1 | Redis caching | Existing bounded actor/path-scoped 15-second in-memory GET cache and same-key deduplication (`lib/pss-api.ts`); mutation generation invalidates stale data. Repaired custom-header/cancellable-read aliasing. No new Redis subscription. Sensitive integration searches explicitly no-store. |
| 2 | Debounce | Existing 250ms global shipment search; fixed closed-dialog requests, stale matches, obsolete request cancellation, A→B→A and reopen. Integration register explicitly submits search rather than requesting on each keystroke. |
| 3 | Lazy-load images | Only above-the-fold brand logo and auth hero are image surfaces relevant here; logo uses sized Next Image with intentional priority. No below-fold images requiring new lazy behavior. |
| 4 | WebP | Auth hero now references lossless WebP: 1,977,615 → 1,434,922 bytes (27.4% reduction); raw decoded pixels identical. Existing PNG retained for compatibility. |
| 5 | API pagination | Existing bounded shipment/ticket/activity/finance paging and 50-row cursor-paginated integrations. Fixed misleading empty search when only loaded shipment pages searched. |
| 6 | N+1 | Bootstrap groups independent paged reads in `Promise.all`; dashboard uses parallel summary/ticket/one-row shipment page. Shipment list now uses memoized ID→client map rather than repeat linear lookup per row/sort. Full Worker query audit is separate. |
| 7 | Brotli | Next/Vercel transport compression is host-managed; no second compression layer or paid service. Actual CDN content-encoding verification remains host/owner gate. |
| 8 | Skeletons | Existing dashboard/admin skeleton routes. Added semantic status and accessible loading announcement; motion preferences now honored. |
| 9 | Optimistic UI | Financial, tariff, credential and carrier workflows intentionally wait for canonical acknowledgment; never show an optimistic successful booking or ledger change. Local search/filter interactions remain immediate. |
| 10 | Layout shifts | Existing sized brand logo, stable scroll gutters, fixed skeleton geometry and below-fold containment. WebP exact dimensions/pixels preserved; no quantified CLS claim. |
| 11 | Responsive | Existing breakpoint shell, scrollable wide data tables and responsive controls; loaded-only coverage text now visible on narrow screens too. Full independent viewport acceptance remains separate. |
| 12 | Empty states | Existing module empty state and separate loading/error retry. Corrected partial-page shipment no-match wording. Global search no longer presents stale matches or premature empty during debounce. |
| 13 | Smooth transitions | Existing theme transition and interactive Tailwind classes; generalized reduced-motion treatment including siren animations and loading pulses. No blanket new animation. |
| 14 | Argon2id | Managed Supabase Auth owns password hashing, not Master UI. Do not replace hashing or store duplicate passwords. Actual provider algorithm/contract is an external prerequisite if changing. |
| 15 | Server API keys | `lib/supabase/admin.ts` imports `server-only`; service-role env is not NEXT_PUBLIC. Browser receives publishable credential and authenticated session; API key issuance is an intentional one-time operator action. |
| 16 | RBAC | `requireSuperAdmin()`, verified claims, active profile and role context; scoped `authorizeAdminTaskPermission` additionally checks granted permission/client audience. Existing permission contract tests. |
| 17 | SQL injection | Master uses Supabase typed query builder/filters and Worker request APIs; no user SQL construction added. Worker/database injection assurance handled separately. |
| 18 | Rate limits | Worker authoritative boundary; frontend now aborts superseded searches, 250ms debounce and bounded pages. Avoid duplicate frontend speculative limiter. |
| 19 | Secure cookies | Separate exact auth candidate only: pinned SSR defaults lacked Secure and ignored SDK cache headers in proxy. Secure production and unchanged host-only/lax/JS-refresh semantics, actual synthetic HTTPS and HTTP localhost flows. Release decision separate from main candidate. |
| 20 | Horizontal scaling | Vercel serverless delivery and Cloudflare Worker hosting are infrastructure decisions. No instance provisioning needed for Master UI. |
| 21 | Job queue | Existing Worker scheduled workflows; queue durability/provider operations reviewed separately. No browser-only job queue. |
| 22 | Stateless servers | Master server routes obtain verified current Supabase context per request; caches are browser-memory only and never server-shared. No new server state. |
| 23 | Load balancing | Platform-managed hosting; no proxy introduced. |
| 24 | Circuit breakers | Provider/backend responsibility. Master surfaces failures and retry, and does not fabricate successful record writes. |
| 25 | Idempotency | Existing API wrapper generates write key and preserves it on same-actor 401 retry; booking retains attempt key. No new optimistic state. Cancellation now never aliases another caller's request. |
| 26 | Automated backups | External encrypted authorized PSS backup and restore proof still necessary. Frontend is not a backup system. |
| 27 | Structured logging | Worker/platform telemetry and audit trail; avoid new browser tracking of credentials, personal data or shipment payload. |
| 28 | OpenTelemetry | External telemetry collector/retention/spend decision; no new consumer/collector or paid integration. |
| 29 | API timeouts | Existing 12s default and 90s shipment/pickup writes; abort propagation now honors caller signal and avoids 401 replay after cancellation. |
| 30 | Integration tests | 136/136 Node regressions, mounted actual search hook JSDOM synthetic UI, TypeScript, changed-file lint, Webpack 52/52. Separate auth acceptance tests exercise real pinned library and Next response. No live carrier or financial mutation. |
| 31 | Automated rollbacks | Prior exact-release/rollback evidence and versioned hosting; use exact rollback candidate only if rollout fails. Not a client component function. |
| 32 | p95 latency | Worker/Vercel metrics are authoritative; no new sensitive client telemetry. Do not represent reduced bytes/requests as measured production p95 improvement. |

Reproduce main tests in matching locked dependency install:

- `PSS_WORKER_SOURCE` points to exact companion Worker source (`9d854a255bef94c110cec151135c438b8fe0657f`), then `node --test lib/*.test.mjs tools/*.test.mjs` using shell-expanded file paths.
- `PSS_TEST_DOM_MODULE` points to existing local JSDOM package `lib/api.js` file URL; `node tools/master-global-search-ui-acceptance.mjs`.
- `tsc --noEmit --incremental false`; changed-file ESLint; `npm run build -- --webpack` with synthetic configuration and no credentials. Webpack was used because Turbopack cannot resolve the local dependency junction in an isolated Windows checkout; production deployment configuration remains unchanged.
