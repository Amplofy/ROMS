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
| Settlement / invoicing | **done (core)** | `packages/core/src/commercial.ts`, `money.ts` |
| Exchanges / buy-sell / loans | planned | — |
| Multi-currency and FX revaluation | planned | — |
| Persistence, auth, RBAC, configuration | planned | `apps/` |
| UI console (tank board, nomination board, trade P&L) | planned | `apps/` |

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
```

## Commands

```bash
npm install
npm test          # 76 tests
npm run build
npm run typecheck
```

## Roadmap

1. **Core math and domain breadth** — done: conversions, ledger, tanks, logistics, commercial, upstream.
2. **Platform** — Postgres schema (append-only, hash chain enforced in SQL), Fastify API, sign-in
   plus demo mode, RBAC where configuration changes require an authorised role and are audited.
3. **UI console** — tank board, nomination board, contract and invoice screens, production and JV views.
4. **Depth** — exchanges and loans, multi-currency FX revaluation, scheduling and cargo planning,
   accruals and period close, reporting.
5. **Custody-transfer grade** — pressure correction (CPL), 54A/54D tables, certified table validation.
