# Master mobile and accessibility follow-up

Scope: presentation and local UI interaction only. This revision starts from
deployed Master commit `cea945b8523c20286a0d1a4df8c8f1170b4dbffc`. No changes
to backend authorization, rate rules, price data, parser behavior, account
credentials, MFA, dependencies, production records or external services.

## Corrected findings

- **Shipment register:** mobile/tablet card layout (less than 1024px) replaces
  the wide table. It retains the same filter, ordering, counts, loaded-record
  paging, selection and tracking route. Full references, client/owner, weight,
  dates, courier and expandable addresses remain available. Desktop table
  remains; sortable headers expose the current sort state and checkbox
  interaction does not trigger navigation.
- **Tracking detail:** long shipment identifiers wrap rather than silently
  truncate; mobile title/action row stacks and copy/refresh targets are larger.
- **Shell:** flexible compact header and viewport-bounded notification menu,
  larger mobile navigation actions, explicit close for the mobile drawer, and
  exactly one main landmark in the shell, pricing and tracking.
- **Pricing and tariff review:** long filenames are readable, file-picker
  keyboard focus is visible, form rows wrap/stack at narrow widths, and
  matrix/source/history/margin regions can be reached and scrolled by
  keyboard. The existing review/preview/publication gates are unchanged.
- **Support:** bounded mobile record list, selected-row state and jump target
  for its detail; readable reply editor, labelled message region, larger
  controls and wrap-safe long content.
- **Shared dialogs:** 44px close target, dynamic-height panel, initial dialog
  focus, Tab/Shift+Tab containment, Escape close, and restoration to the
  opener. Mobile operational text and controls are enlarged locally without
  changing the desktop table structure or sign-in appearance.

## Verification and limits

The synthetic-browser harness exercises actual React components and Tailwind
CSS, with an explicit fake API and no external requests. Existing pricing,
upload, support and auth harnesses exercise the actual entry-point contracts
against in-memory fixtures. The Node regression suite expects the exact
Worker source in the sibling `admin-pss` checkout or via `PSS_WORKER_SOURCE`.
A local production-configured build uses synthetic non-empty configuration;
it is not a live deployment.

The browser harness requires externally installed, test-only `esbuild` and
`playwright-core` modules, plus Chromium/headless-shell. See
`tools/master-mobile-ui-acceptance.mjs` for environment overrides. Do not
install extra runtime dependencies or use live data. No claim of formal
WCAG certification or exhaustive verification of every authenticated route
is made; real operator acceptance remains necessary after release.
