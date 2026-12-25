# Isolated Master secure-cookie candidate (separate approval)

Direct base: deployed `84fb5f306d924da45481af43ab831036edf1d936`; separate from the Master search/loading/WebP candidate. No Supabase configuration, credentials, permissions, or live sessions were changed.

The pinned @supabase/ssr 0.12.5 default `DEFAULT_COOKIE_OPTIONS` has path `/`, SameSite=Lax and HttpOnly=false but omits Secure. The app's browser client needs refresh and access-token cookie access. The candidate adds Secure in production, retains host-only cookies, same cookie names/encoding/path, Lax and existing browser-readable mechanism; localhost development uses HTTP. Existing insecure cookies are replaced when the SDK next writes/refreshed them; there is no forced session reset or domain-wide cookie migration. Full HttpOnly conversion requires proxy architecture redesign and is explicitly not attempted.

The pinned SDK SetAllCookies callback also passes Cache-Control, Expires and Pragma when it writes session cookies. Master proxy had ignored these. The candidate forwards those headers on auth-cookie writes and preserves prior outgoing cookies across successive SDK events. All auth callback redirects are similarly private/no-store, including ordinary PKCE exchange and rejected recovery. This protects session-bearing responses against CDN caching without enabling new cache access or changing authorization decisions.

Official references checked: https://supabase.com/changelog.md and https://supabase.com/docs/guides/auth/server-side/advanced-guide (browser refresh token access, Lax recommendation, Secure HTTPS and development caveat). Confirmed installed SDK behavior against its exact `dist/main/utils/constants.js`, `types.d.ts`, and `cookies.js` implementation.

Test evidence:
- Real pinned Supabase SSR browser client + JSDOM HTTPS cookie jar + synthetic in-memory provider: sign-in, JS-readable Secure host-only cookie, HTTPS/HTTP and sibling host isolation, server read/refresh, actual NextRequest/NextResponse proxy expiry refresh and request forwarding, outgoing Secure cookie, no-store/Pragma/Expires, browser session continuity and sign-out. No external network.
- Separate fresh process running HTTP localhost development: actual browser sign-in, host-only non-Secure cookie, real server session read and refresh, browser logout.
- 134/134 Node regression tests (including four auth callback redirect variants), changed-file lint, strict TypeScript via production build, Next Webpack 52/52 routes. No dependency/schema changes.

Reproduce: `PSS_TEST_DOM_MODULE` points to installed JSDOM package `lib/api.js` file URL; `node tools/master-secure-cookie-acceptance.mjs` and `node tools/master-secure-cookie-acceptance.mjs --dev`. Run full Node test list with `PSS_WORKER_SOURCE` set to the matching deployed Worker source. Build `npm run build -- --webpack` with synthetic values for required configuration, no real secrets. Production HTTPS session acceptance must follow separately approved release; no live login/refresh was performed for this candidate.
