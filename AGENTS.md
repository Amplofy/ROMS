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
