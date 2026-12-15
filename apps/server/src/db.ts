import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const DB_PATH = process.env.DB_PATH ?? resolve(import.meta.dirname, "../data/oilerp.db");

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS tenants (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('live','demo')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES tenants(id),
  email         TEXT NOT NULL,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL,
  active        INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email);

CREATE TABLE IF NOT EXISTS materials (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL REFERENCES tenants(id),
  code       TEXT NOT NULL,
  name       TEXT NOT NULL,
  density15  REAL NOT NULL,
  api        REAL NOT NULL,
  uom        TEXT NOT NULL DEFAULT 'bbl'
);

CREATE TABLE IF NOT EXISTS locations (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id),
  code        TEXT NOT NULL,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('tank','terminal','vessel','well','lease','battery','pipeline')),
  capacity_m3 REAL
);

CREATE TABLE IF NOT EXISTS tanks (
  id          TEXT PRIMARY KEY,
  tenant_id   TEXT NOT NULL REFERENCES tenants(id),
  location_id TEXT NOT NULL REFERENCES locations(id),
  code        TEXT NOT NULL,
  strapping   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tank_gauges (
  location_id   TEXT PRIMARY KEY REFERENCES locations(id),
  level_mm      REAL NOT NULL,
  free_water_mm REAL NOT NULL DEFAULT 0,
  temp_c        REAL NOT NULL,
  density15     REAL NOT NULL,
  taken_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS counterparties (
  id        TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  code      TEXT NOT NULL,
  name      TEXT NOT NULL,
  roles     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS movements (
  id                 TEXT PRIMARY KEY,
  tenant_id          TEXT NOT NULL REFERENCES tenants(id),
  seq                INTEGER NOT NULL,
  kind               TEXT NOT NULL CHECK (kind IN ('receipt','issue','transfer','adjustment')),
  material_id        TEXT NOT NULL REFERENCES materials(id),
  from_location_id   TEXT REFERENCES locations(id),
  to_location_id     TEXT REFERENCES locations(id),
  observed_volume_m3 REAL NOT NULL,
  observed_temp_c    REAL NOT NULL,
  density15          REAL NOT NULL,
  volume15_m3        REAL NOT NULL,
  mass_kg            REAL NOT NULL,
  ctl                REAL NOT NULL,
  occurred_at        TEXT NOT NULL,
  reference          TEXT,
  prev_hash          TEXT NOT NULL,
  hash               TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS movements_tenant_seq ON movements(tenant_id, seq);

CREATE TRIGGER IF NOT EXISTS movements_no_update BEFORE UPDATE ON movements
BEGIN SELECT RAISE(ABORT, 'movements are append-only'); END;
CREATE TRIGGER IF NOT EXISTS movements_no_delete BEFORE DELETE ON movements
BEGIN SELECT RAISE(ABORT, 'movements are append-only'); END;

CREATE TABLE IF NOT EXISTS nominations (
  id                     TEXT PRIMARY KEY,
  tenant_id              TEXT NOT NULL REFERENCES tenants(id),
  code                   TEXT NOT NULL,
  material_id            TEXT NOT NULL REFERENCES materials(id),
  from_location_id       TEXT NOT NULL REFERENCES locations(id),
  to_location_id         TEXT NOT NULL REFERENCES locations(id),
  counterparty_id        TEXT NOT NULL REFERENCES counterparties(id),
  nominated_volume15_m3  REAL NOT NULL,
  window_start           TEXT NOT NULL,
  window_end             TEXT NOT NULL,
  tolerance_pct          REAL NOT NULL DEFAULT 2,
  created_at             TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tickets (
  id                TEXT PRIMARY KEY,
  tenant_id         TEXT NOT NULL REFERENCES tenants(id),
  nomination_id     TEXT NOT NULL REFERENCES nominations(id),
  code              TEXT NOT NULL,
  measured_at       TEXT NOT NULL,
  gross_observed_m3 REAL NOT NULL,
  free_water_m3     REAL NOT NULL DEFAULT 0,
  temp_c            REAL NOT NULL,
  density15         REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS contracts (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  code            TEXT NOT NULL,
  type            TEXT NOT NULL CHECK (type IN ('purchase','sale')),
  counterparty_id TEXT NOT NULL REFERENCES counterparties(id),
  material_id     TEXT NOT NULL REFERENCES materials(id),
  volume15_m3     REAL NOT NULL,
  pricing         TEXT NOT NULL,
  incoterm        TEXT NOT NULL,
  currency        TEXT NOT NULL,
  tolerance_pct   REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS quotes (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES tenants(id),
  index_name    TEXT NOT NULL,
  quote_date    TEXT NOT NULL,
  price_per_bbl REAL NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS quotes_key ON quotes(tenant_id, index_name, quote_date);

CREATE TABLE IF NOT EXISTS invoices (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES tenants(id),
  contract_id         TEXT NOT NULL REFERENCES contracts(id),
  delivery_date       TEXT NOT NULL,
  delivered_volume_m3 REAL NOT NULL,
  volume_bbl          REAL NOT NULL,
  price_per_bbl       REAL NOT NULL,
  amount_minor        INTEGER NOT NULL,
  currency            TEXT NOT NULL,
  within_tolerance    INTEGER NOT NULL,
  created_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS production (
  id        TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  well_id   TEXT NOT NULL,
  well_name TEXT NOT NULL,
  lease_id  TEXT NOT NULL,
  month     TEXT NOT NULL,
  oil_bbl   REAL NOT NULL,
  gas_mcf   REAL NOT NULL,
  water_bbl REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS interests (
  id         TEXT PRIMARY KEY,
  tenant_id  TEXT NOT NULL REFERENCES tenants(id),
  lease_id   TEXT NOT NULL,
  owner_id   TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  interest   REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS joint_ventures (
  id        TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  code      TEXT NOT NULL,
  name      TEXT NOT NULL,
  partners  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  tenant_id  TEXT NOT NULL REFERENCES tenants(id),
  key        TEXT NOT NULL,
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  PRIMARY KEY (tenant_id, key)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id        TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  at        TEXT NOT NULL,
  actor     TEXT NOT NULL,
  action    TEXT NOT NULL,
  detail    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_tenant_at ON audit_log(tenant_id, at DESC);

CREATE TABLE IF NOT EXISTS loss_reports (
  id            TEXT PRIMARY KEY,
  tenant_id     TEXT NOT NULL REFERENCES tenants(id),
  location_id   TEXT NOT NULL REFERENCES locations(id),
  material_id   TEXT NOT NULL REFERENCES materials(id),
  period_start  TEXT NOT NULL,
  period_end    TEXT NOT NULL,
  opening_m3    REAL NOT NULL,
  receipts_m3   REAL NOT NULL,
  issues_m3     REAL NOT NULL,
  closing_m3    REAL NOT NULL,
  evaporative_m3 REAL NOT NULL DEFAULT 0,
  ocean_m3      REAL NOT NULL DEFAULT 0,
  pumping_m3    REAL NOT NULL DEFAULT 0,
  shrinkage_m3  REAL NOT NULL DEFAULT 0,
  tolerance_pct REAL NOT NULL DEFAULT 0.5,
  note          TEXT,
  created_at    TEXT NOT NULL,
  created_by    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plant_runs (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL REFERENCES tenants(id),
  code           TEXT NOT NULL,
  plant          TEXT NOT NULL,
  started_at     TEXT NOT NULL,
  ended_at       TEXT NOT NULL,
  intake_m3      REAL NOT NULL,
  intake_temp_c  REAL NOT NULL DEFAULT 15,
  fuel_loss_pct  REAL,
  note           TEXT,
  created_at     TEXT NOT NULL,
  created_by     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plant_diet (
  id          TEXT PRIMARY KEY,
  run_id      TEXT NOT NULL REFERENCES plant_runs(id),
  crude_code  TEXT NOT NULL,
  crude_name  TEXT NOT NULL,
  share_pct   REAL NOT NULL,
  api         REAL NOT NULL,
  sulphur_pct REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS plant_yields (
  id            TEXT PRIMARY KEY,
  run_id        TEXT NOT NULL REFERENCES plant_runs(id),
  product_code  TEXT NOT NULL,
  product_name  TEXT NOT NULL,
  volume_pct    REAL NOT NULL,
  density15     REAL
);
`;

export function openDb(path: string = DB_PATH): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  return db;
}

export type Row = Record<string, unknown>;

export function all(db: DatabaseSync, sql: string, ...params: unknown[]): Row[] {
  return db.prepare(sql).all(...(params as never[])) as Row[];
}

export function one(db: DatabaseSync, sql: string, ...params: unknown[]): Row | undefined {
  return db.prepare(sql).get(...(params as never[])) as Row | undefined;
}

export function run(db: DatabaseSync, sql: string, ...params: unknown[]): void {
  db.prepare(sql).run(...(params as never[]));
}
