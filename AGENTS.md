# Notes for agents working in this repository

## Shape

npm workspaces: `packages/core` (pure domain logic, no I/O), `apps/server` (Fastify + SQLite),
`apps/web` (Vite + React). Core is imported by both; anything reaching `node:crypto` or `node:fs`
must stay out of the web bundle, which is why core exposes `./losses` and `./plant` subpaths.

## Commands

```bash
npm install
npm run build      # core (tsc) then web (vite)
npm test           # vitest, core only
npm run typecheck  # core + web
npm start          # http://localhost:12000, seeds on first run
./scripts/serve.sh # build, then serve detached in tmux and wait for a 200
```

## Gotchas

- The database lives in `apps/server/data/` (gitignored). Delete the directory to reseed from
  `apps/server/src/seed.ts`; there are no migrations.
- The server serves `apps/web/dist` through `fastify-static` with wildcard routing, so rebuilding
  the web app does not require a restart. Do not set `wildcard: false`: routes are registered at
  boot and new hashed bundles would fall through to the SPA fallback and be served as HTML.
- `setNotFoundHandler` serves `index.html` for non-`/api` paths and JSON 404 for `/api/*`.
- Every write endpoint calls `requirePermission(req, reply, "write")`; the demo tenant is
  read-only by design and must keep returning 403.
- Domain invariants worth re-checking after any change to core: a loss breakdown must sum to the
  measured total, a plant slate must close at 100% mass with fuel and loss as the remainder, and
  a tank with stock but no book balance is a variance exception, not a clean tank.

## ROMS specifics (current shape)

- Server sources are executed by Node's type stripping, so **relative imports must carry the
  `.ts` extension** (`./db.ts`, not `./db.js`) and `apps/server/tsconfig.json` keeps
  `allowImportingTsExtensions`. Node will not rewrite `.js` specifiers to `.ts`.
- Long `INSERT` statements: build the placeholder list from the column count instead of counting
  `?` by hand — a mismatch fails only at runtime with `N values for M columns`. This bit both
  `seed.ts` and `insertDip`.
- `dips` has 63 columns; `insertDip` and the history seeder must stay in sync with it.
  `apps/server/src/migrations.ts` adds the columns that arrived after the first release
  (`approval_state`, `transfer_*`) to existing databases, so a column added to `db.ts` also needs
  an entry there or old data directories break at boot.
- Loss rules live in `evaluateLoss` (`apps/server/src/dips.ts`). Variance is zero unless the
  movement direction is `loss`/`gain`/`adjustment` or a booked quantity is present. Change it in
  one place, not per route.
- Approval and transfer rules live in `packages/core/src/approval.ts` and are applied by
  `apps/server/src/dips.ts`. A document needs approval when the movement type is flagged
  `requires_approval`, when the loss variance breaches tolerance, or when it amends a posted
  document; the reason string is what the operator reads, so keep it a sentence. State moves
  `draft → submitted → approved → posted` (or back to `draft` on reject) and posting is refused
  until it is approved — the rule is enforced in `postDocument`, not in the route.
- A tank-to-tank transfer is two dips, one per tank. They carry a shared `transfer_group` and
  point at each other through `transfer_peer_id`; neither half posts alone (409 `needsPairing`)
  and the pair is refused if the volumes differ by more than `transfer_tolerance_pct` (409 with
  the imbalance in the body). Voiding one half is refused — void both with `withPeer: true`.
- Business dates are plant-local. Use `todayIn`/`plantDate` from `@roms/core/clock` (never
  `toISOString().slice(0, 10)`), and set the zone in the web app from `me.clock.timezone` at
  session load so the default date on a form matches the shift the operator is on.
- Grade allocation lives in `allocateLines` (server) and `rebalance` (`apps/web/src/pages/DipEntry.tsx`).
  Keep the two in step: the UI must show the same split the server will store.
- Seeded history must reference real user ids (`created_by`/`posted_by` are foreign keys).
- The web app wraps each page in `ErrorBoundary`; a blank screen means a render crash, so check
  the boundary message before hunting elsewhere.
- `apps/web/src/api.ts` is the only place that talks HTTP; add endpoints there, typed, and keep
  the shapes aligned with `serialize.ts` on the server.

- Forecast (`/api/forecast`) is derived, not stored: `forecastPlant` in core pools the
  posted runs in the window, volume-weights the slate, and projects at the observed rate
  unless a rate is passed. It returns `null` with no runs — keep that, a projection with
  no basis reads like a measurement. Crude days of cover comes from the latest posted dip
  per `product_group = 'CRUDE'` tank.

## Styling and appearance

- Every colour comes from a token in `apps/web/src/styles.css`. Never write a literal hex or
  `rgba()` in a component or a new rule: add or reuse a token, otherwise light mode breaks.
- Appearance is three data attributes on `<html>`: `data-theme` (dark|light), `data-accent`
  (amber|teal|emerald|blue|violet|rose) and `data-density` (comfortable|compact). `theme.ts` owns
  the store, persists to localStorage, follows `prefers-color-scheme` for "system" and repaints on
  storage events from other tabs. A new palette needs both the dark block and the
  `[data-theme="light"][data-accent=...]` block, plus an entry in `PALETTES`.
- `--warn*` is deliberately independent of `--accent*`: a warning must stay amber whatever the
  brand palette is, or it stops reading as a warning.
- Tables: use `class="data"` (or the `table` alias). `table.table.compact` is the dense variant
  used inside editors.
- Respect `prefers-reduced-motion`; the stylesheet already zeroes transitions, so new animations
  inherit that for free.
