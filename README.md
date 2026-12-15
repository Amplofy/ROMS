# oil-erp

An oil & gas ERP core: hydrocarbon inventory, logistics and settlement — the functional
territory of SAP IS-OIL, rebuilt around an append-only movement ledger instead of periodic
batch reconciliation.

## Why this is not just a re-skin of IS-OIL

| IS-OIL behaviour | Here |
| --- | --- |
| Month-end batch reconciliation (MM period close, TSW reconciliation runs) | Every balance is a fold over an immutable ledger, computed on read — no close process, no stale totals |
| Parallel valuation approaches to hold bbl *and* MT | One record carries observed volume, volume at 15 °C, and mass simultaneously; no duplicate postings |
| Silo stock lives in a separate sub-ledger with its own quirks | Tanks are ordinary locations; stock is the same ledger |
| ABAP, table-driven config, no real API | Typed domain package, API-first |
| Audit = report extracts | SHA-256 hash chain: any retroactive edit to history is detectable |

## Module map

| SAP IS-OIL module | Status | Where |
| --- | --- | --- |
| HPM — Hydrocarbon Product Management (UoM, VCF, conversions) | **done (core)** | `packages/core/src/hydrocarbon.ts`, `units.ts` |
| Goods movements / inventory ledger | **done (core)** | `packages/core/src/ledger.ts` |
| Tank inventory, dip → volume, gain/loss | **done (core)** | `packages/core/src/tank.ts` |
| TSW — nominations, tickets, 3-way reconciliation, demurrage | **done (core)** | `packages/core/src/logistics.ts` |
| Contracts and index-linked pricing | **done (core)** | `packages/core/src/commercial.ts` |
| PRA — production & revenue accounting (DOI, royalty, severance) | **done (core)** | `packages/core/src/upstream.ts` |
| JVA — joint venture cost allocation | **done (core)** | `packages/core/src/upstream.ts` |
| Loss / gain decomposition by cause (evaporative, ocean, pumping, shrinkage, unaccounted) | **done** | `packages/core/src/losses.ts` |
| Plant operations — intake, crude diet, blend properties, yields, throughput | **done** | `packages/core/src/plant.ts` |
| Settlement / invoicing | **done (core)** | `packages/core/src/commercial.ts`, `money.ts` |
| Exchanges / buy-sell / loans | planned | — |
| Multi-currency and FX revaluation | planned | — |
| Persistence, auth, RBAC, configuration | **done** | `apps/server` |
| UI console (tank board, nomination board, trade P&L) | **done** | `apps/web` |
| Data entry for every module (movements, gauges, nominations, tickets, contracts, production, loss reports, plant runs, tanks) | **done** | `apps/web/src/pages` |

"Core" means the domain logic exists and is tested as pure functions. It does not yet mean
there is a database, an API or a screen.

## Standards implemented

- **API MPMS Chapter 11.1 (2004) / ASTM D1250-04, Table 54B** — volume correction to 15 °C (CTL)
  via `α15 = (K0 + K1·ρ15)/ρ15²` and `CTL = exp(−α15·ΔT·(1 + 0.8·α15·ΔT))`, for densities
  653.5–1163.5 kg/m³ at 15 °C.
- Exact unit definitions: 1 US gal = 3.785411784 L, 1 bbl = 42 US gal, 1 lb = 0.45359237 kg.
- API gravity ↔ SG 60/60 °F: `API = 141.5/SG − 131.5`.

Not yet implemented: pressure correction (CPL, API MPMS 11.2), lubricating-oil and special
product tables (54A/54D), and Table 6B for densities at 60 °F. Values are validated against
published spot values and physical invariants, not against the certified standard tables — do
not use for custody transfer until that gap is closed.

## Layout

```
packages/core/        domain logic, no I/O, no framework
  src/units.ts        exact UoM conversions
  src/money.ts        integer minor units, single-rounding arithmetic
  src/hydrocarbon.ts  API gravity, density, CTL, fixed-point inversion
  src/ledger.ts       append-only movements, hash chain, balances
  src/tank.ts         strapping tables, gauge → stock, period reconciliation
  src/logistics.ts    nomination → ticket → reconciliation, demurrage
  src/commercial.ts   price formulas, contracts, delivery invoicing
  src/upstream.ts     production, DOI, royalty/severance, JV allocation
  test/               vitest suites
apps/server/          Fastify API, SQLite schema, auth, seed
apps/web/             React console (Vite), served by the API process
```

## Platform

| Concern | Implementation |
| --- | --- |
| Storage | SQLite through Node's built-in `node:sqlite` — no native build, no daemon. Append-only triggers reject UPDATE/DELETE on the movement table. |
| API | Fastify 5, tenant-scoped by session, JSON over `/api`. |
| Sessions | scrypt password hashes, HMAC-SHA256 session cookie, `HttpOnly` + `SameSite=Lax`. |
| Tenancy | Every row carries `tenant_id`; every query filters on the session's tenant. Demo and live data never share a table partition. |
| Authorisation | Role → permission map, checked per route (`read`, `write`, `config:write`, `users:write`, `audit:read`). |
| Audit | `audit_log` records actor, action and before/after payload for every configuration change and login. |
| UI | React + Vite, served by the same process. |

### Roles

| Role | Can |
| --- | --- |
| `owner` / `admin` | Everything, including configuration and user administration |
| `operator` | Post movements, issue invoices — no configuration |
| `viewer` | Read only |
| `demo` | Read only, scoped to the demo tenant |

Configuration is data, not code: settings are edited through the API, gated on `config:write`, and
each change is written to the audit trail with its previous value.

## Commands

```bash
npm install
npm run build     # core (tsc) + web (vite)
npm start         # http://localhost:12000
npm test          # 109 tests
npm run typecheck
```

The database is created and seeded on first start under `apps/server/data/` (gitignored).

### Accounts

| Tenant | Email | Password | Role |
| --- | --- | --- | --- |
| PRL Energy (live) | `admin@prl.example` | `prl-admin-2026` | owner |
| PRL Energy (live) | `operator@prl.example` | `prl-operator-2026` | operator |
| North Sea Demo | — | "Explore the demo tenant" button | demo (read-only) |

The demo tenant is seeded with 56 movements across a 30-day window, four tanks with strapping
tables and gauges, five nominations with tickets, three contracts, 21 Brent assessments, two
invoices, six months of well production, a division of interest, two joint ventures, five loss
reports and two crude-unit runs.

The live tenant starts with master data only — materials, counterparties, a terminal, two empty
tanks and a vessel — so every screen is usable from the first sign-in. Operational records stay
empty until someone posts them.

## Write paths

Every module has an entry screen, gated on the `write` permission and audited on the way in:

| Screen | Enters | Endpoint |
| --- | --- | --- |
| Movement | receipt, issue, transfer, adjustment (negative books a loss), gauge | `POST /api/movements`, `PUT /api/tanks/:code/gauge` |
| Movement | loss & gain report split by cause, with live tolerance preview | `POST /api/operations/losses` |
| Plant | crude diet, yield slate, live blend and mass balance before posting | `POST /api/plant/runs` |
| Tanks | new tank with a generated strapping table and zero gauge | `POST /api/tanks` |
| Logistics | nomination, ticket against a nomination | `POST /api/nominations`, `POST /api/nominations/:id/tickets` |
| Commercial | purchase or sale contract | `POST /api/contracts` |
| Upstream | monthly well production | `POST /api/production` |

The demo role sees the same screens with the forms replaced by a read-only notice, and the API
rejects writes with 403 regardless of what the client sends.

`GET /api/master` supplies the materials, locations and counterparties that populate every form.

## Roadmap

1. **Core math and domain breadth** — done: conversions, ledger, tanks, logistics, commercial, upstream.
2. **Platform** — done: append-only storage, Fastify API, sign-in and demo tenant, RBAC, audited configuration.
3. **UI console** — done: overview, oil movement & loss, plant operations, tank inventory, ledger,
   nominations, contracts, production, administration.
4. **Write paths** — done for movements, gauges, loss reports, plant runs, tanks, nominations,
   tickets, contracts and production. Invoicing a delivery is still API-only.
5. **Depth** — exchanges and loans, multi-currency FX revaluation, scheduling and cargo planning,
   accruals and period close, reporting.
6. **Custody-transfer grade** — pressure correction (CPL), 54A/54D tables, certified table validation.
7. **Production hardening** — move to Postgres for multi-writer concurrency, rate limiting, SSO.
