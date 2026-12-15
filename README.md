# ROMS — Refinery Operations Management System

Dip register, tank calibration, grade/vendor splits, loss control and approvals for a
multi-product refinery. Built as an append-only document ledger: every posted dip is
immutable, every derived number is recomputed from first principles, and every amendment
is logged.

## What it covers

| Area | Behaviour |
| --- | --- |
| Dip capture | Before/after readings per tank, water dip, temperature, density @15 °C, ullage, floating-roof correction |
| Calculation | Calibrated volume from litres/mm or a strapping table, VCF per API MPMS 11.1 / ASTM D1250-04 Table 54B, mass, barrels, long tons |
| Multi-reference | Volume and mass at every configured base — 15 °C, 60 °F, 85 °F — with a configurable primary basis |
| Multi-grade | A single dip can be split across grades and counterparties (OMC/vendor), with locking and automatic rebalancing |
| Loss control | Variance against booked quantity or opening stock, tolerance per tenant, escalation to supervisor/manager on breach |
| Tank data | Calibration versions (litres/mm or strapping), roof displacement, capacity, fill, ullage, dip history |
| Register | Sorting, filtering by tank/movement/status/date/free text, CSV export, drill-down to the document |
| Production | Daily plant runs: crude diet in, product slate out, mass-weighted blend properties, fuel & loss closure, throughput and period slate roll-up |
| Forecast | Projects the next N days from posted runs: volume-weighted slate, fuel & loss, blend properties, crude days of cover, and a 30-day against window comparison so drift is visible |
| Tankers | Fleet, compartments, gantry loads with seal numbers |
| Reports | Daily register, by-material and by-movement summaries, loss & gain by tank, breach list, stock position, master log |
| Administration | Plant settings, tanks and calibration, materials, movement types, counterparties, departments, users, roles |
| Governance | Role-based access, posted documents locked, admin-only amendment and void, audit trail on every write |
| Tenancy | Two seeded tenants: a live plant (master data only) and a read-only demo plant with three weeks of history |

## Appearance

The topbar has an appearance menu: dark, light or auto (follows the OS), six palettes (amber,
teal, emerald, blue, violet, rose) and a comfortable or compact density. The choice is stored per
browser and applied before the first paint, so there is no flash of the wrong theme. Everything
resolves through CSS tokens, which is what makes light mode and the palettes work without
per-page overrides.

## Stack

- `packages/core` — pure domain logic (units, hydrocarbon, dip, calibration, tank, losses)
- `apps/server` — Fastify + `node:sqlite` (WAL), session cookies, scrypt password hashing
- `apps/web` — Vite + React, single-page app served by the server

## Run

```bash
npm install
npm run build          # core, then web
npm start              # http://localhost:12000, seeds on first run
npm test               # core domain tests
```

The database lives in `apps/server/data/` and is gitignored; delete the directory to reseed.

## Sign in

| Tenant | Account | Password | Rights |
| --- | --- | --- | --- |
| Live (Pakistan Refinery Limited) | `admin@prl.example` | `prl-admin-2026` | owner: post, amend, administer |
| Demo | one click on the sign-in screen | — | read-only |

The live tenant ships with the plant, five tanks, materials, movement types and users, but no
dips — the register starts empty so real operations can begin at the current dip. The demo tenant
carries the same plant with three weeks of posted history, including deliberate loss breaches.

## Domain rules worth knowing

- **A receipt is not a loss.** Variance is only computed when the movement is a loss, gain or
  adjustment, or when the movement is reconciled against a booked quantity. Everything else
  carries zero variance — otherwise every normal transfer would flag as a breach.
- **Before readings are chained.** A new dip opens with the previous posted dip's after-readings;
  the operator only enters what changed. Only an administrator can override the opening side.
- **The document is authoritative.** If grade lines do not sum to the net movement, the server
  allocates: one line takes all, several share proportionally, locked lines are held.
- **Posting locks.** A posted document cannot be edited; an administrator amendment is recorded in
  the audit log, and a void requires a reason.
- **Calibration is versioned.** A new calibration takes effect from its date; earlier dips keep the
  numbers they were posted with.
- **A plant run always closes.** Diet shares must total 100%. Whatever the slate does not account for
  is fuel and loss, so products plus fuel and loss equal the charge by construction. Blend
  properties are mass-weighted: a volumetric average of °API would let a light component pull the
  blend further than its share allows.
