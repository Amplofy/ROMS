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
| HPM — Hydrocarbon Product Management (UoM, VCF, conversions) | **done (core math)** | `packages/core/src/hydrocarbon.ts`, `units.ts` |
| Goods movements / inventory ledger | **done (core)** | `packages/core/src/ledger.ts` |
| Tank inventory, dip → volume, gain/loss | planned | — |
| TSW — nominations, tickets, 3-way reconciliation, demurrage | planned | — |
| Exchanges / buy-sell / loans | planned | — |
| Contracts and index-linked pricing | planned | — |
| PRA — production & revenue accounting (wells, DOI, royalty, severance) | planned | — |
| JVA — joint venture accounting | planned | — |
| Settlement / invoicing / accruals | planned | — |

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
  src/hydrocarbon.ts  API gravity, density, CTL, fixed-point inversion
  src/ledger.ts       append-only movements, hash chain, balances
  test/               vitest suites
```

## Commands

```bash
npm install
npm test          # 29 tests
npm run build
npm run typecheck
```

## Roadmap

1. **Core math** — done.
2. **Tank inventory** — strapping tables, dip → volume, book vs physical, gain/loss by period.
3. **Persistence** — Postgres schema for the ledger, append-only, with the hash chain enforced in SQL.
4. **TSW** — nomination → ticket → reconciliation, tolerance rules, demurrage clock.
5. **Commercial** — contracts, index-linked price formulas (Platts/Argus), Incoterms, invoices.
6. **Upstream** — PRA-lite (well/lease production, DOI, royalty and severance) and JVA-lite.
7. **API + UI** — Fastify API and a React console (tank board, nomination board, trade P&L).
