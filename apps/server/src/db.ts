import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { migrate } from "./migrations.ts";

const DB_PATH = process.env.DB_PATH ?? resolve(import.meta.dirname, "../data/roms.db");

mkdirSync(dirname(DB_PATH), { recursive: true });
export const db = new DatabaseSync(DB_PATH);

db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS orgs (
  id         TEXT PRIMARY KEY,
  code       TEXT NOT NULL,
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('live','demo')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  org_id TEXT NOT NULL REFERENCES orgs(id),
  key    TEXT NOT NULL,
  value  TEXT NOT NULL,
  PRIMARY KEY (org_id, key)
);

CREATE TABLE IF NOT EXISTS departments (
  id     TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  code   TEXT NOT NULL,
  name   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL REFERENCES orgs(id),
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL,
  department_id TEXT REFERENCES departments(id),
  plant_id      TEXT,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS plants (
  id       TEXT PRIMARY KEY,
  org_id   TEXT NOT NULL REFERENCES orgs(id),
  code     TEXT NOT NULL,
  name     TEXT NOT NULL,
  location TEXT,
  timezone TEXT NOT NULL DEFAULT 'Asia/Karachi',
  active   INTEGER NOT NULL DEFAULT 1,
  UNIQUE (org_id, code)
);

CREATE TABLE IF NOT EXISTS counterparties (
  id     TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES orgs(id),
  code   TEXT NOT NULL,
  name   TEXT NOT NULL,
  kind   TEXT NOT NULL CHECK (kind IN ('vendor','omc','customer','carrier')),
  active INTEGER NOT NULL DEFAULT 1,
  UNIQUE (org_id, code)
);

CREATE TABLE IF NOT EXISTS materials (
  id         TEXT PRIMARY KEY,
  org_id     TEXT NOT NULL REFERENCES orgs(id),
  code       TEXT NOT NULL,
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('crude','product','additive','gas')),
  group_code TEXT,
  api_gravity REAL,
  density15  REAL NOT NULL,
  base_uom   TEXT NOT NULL DEFAULT 'L',
  active     INTEGER NOT NULL DEFAULT 1,
  UNIQUE (org_id, code)
);

CREATE TABLE IF NOT EXISTS movement_types (
  id           TEXT PRIMARY KEY,
  org_id       TEXT NOT NULL REFERENCES orgs(id),
  code         TEXT NOT NULL,
  text         TEXT NOT NULL,
  sub_type     TEXT,
  direction    TEXT NOT NULL CHECK (direction IN ('receipt','issue','transfer','adjustment','loss','gain')),
  affects_stock INTEGER NOT NULL DEFAULT 1,
  requires_approval INTEGER NOT NULL DEFAULT 0,
  active       INTEGER NOT NULL DEFAULT 1,
  UNIQUE (org_id, code)
);

CREATE TABLE IF NOT EXISTS units (
  id            TEXT PRIMARY KEY,
  org_id        TEXT NOT NULL REFERENCES orgs(id),
  plant_id      TEXT NOT NULL REFERENCES plants(id),
  code          TEXT NOT NULL,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('tank','bowser','vessel','gantry')),
  capacity_l    REAL NOT NULL,
  product_group TEXT,
  roof_type     TEXT NOT NULL DEFAULT 'fixed' CHECK (roof_type IN ('fixed','floating')),
  roof_landing_mm REAL NOT NULL DEFAULT 0,
  cost_center   TEXT,
  active        INTEGER NOT NULL DEFAULT 1,
  UNIQUE (org_id, code)
);

CREATE TABLE IF NOT EXISTS calibrations (
  id                 TEXT PRIMARY KEY,
  unit_id            TEXT NOT NULL REFERENCES units(id),
  method             TEXT NOT NULL CHECK (method IN ('litres_per_mm','strapping')),
  litres_per_mm      REAL,
  roof_displacement_l REAL NOT NULL DEFAULT 0,
  effective_from     TEXT NOT NULL,
  notes              TEXT
);

CREATE TABLE IF NOT EXISTS calibration_points (
  id             TEXT PRIMARY KEY,
  calibration_id TEXT NOT NULL REFERENCES calibrations(id),
  level_mm       REAL NOT NULL,
  volume_l       REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS dips (
  id               TEXT PRIMARY KEY,
  org_id           TEXT NOT NULL REFERENCES orgs(id),
  plant_id         TEXT NOT NULL REFERENCES plants(id),
  unit_id          TEXT NOT NULL REFERENCES units(id),
  doc_no           TEXT NOT NULL,
  doc_year         TEXT NOT NULL,
  item_no          INTEGER NOT NULL DEFAULT 1,
  business_date    TEXT NOT NULL,
  shift_code       TEXT NOT NULL,
  movement_type_id TEXT NOT NULL REFERENCES movement_types(id),
  status           TEXT NOT NULL CHECK (status IN ('draft','posted','void')),
  operator_id      TEXT REFERENCES users(id),
  supervisor_id    TEXT REFERENCES users(id),
  ot_flag          INTEGER NOT NULL DEFAULT 0,
  remarks          TEXT,
  before_oil_mm    REAL NOT NULL,
  before_water_mm  REAL NOT NULL DEFAULT 0,
  before_temp_c    REAL NOT NULL,
  before_density15 REAL NOT NULL,
  before_gross_l   REAL NOT NULL,
  before_water_l   REAL NOT NULL,
  before_roof_l    REAL NOT NULL DEFAULT 0,
  before_product_l REAL NOT NULL,
  before_ullage_l  REAL NOT NULL,
  after_oil_mm     REAL NOT NULL,
  after_water_mm   REAL NOT NULL DEFAULT 0,
  after_temp_c     REAL NOT NULL,
  after_density15  REAL NOT NULL,
  after_gross_l    REAL NOT NULL,
  after_water_l    REAL NOT NULL,
  after_roof_l     REAL NOT NULL DEFAULT 0,
  after_product_l  REAL NOT NULL,
  after_ullage_l   REAL NOT NULL,
  net_l            REAL NOT NULL,
  net_mt           REAL NOT NULL,
  net_bbl          REAL NOT NULL,
  net_lt           REAL NOT NULL,
  booked_l         REAL NOT NULL DEFAULT 0,
  vcf              REAL NOT NULL,
  loss_l           REAL NOT NULL DEFAULT 0,
  loss_mt          REAL NOT NULL DEFAULT 0,
  loss_pct         REAL NOT NULL DEFAULT 0,
  tolerance_pct    REAL NOT NULL,
  breach           INTEGER NOT NULL DEFAULT 0,
  prev_dip_id      TEXT,
  created_by       TEXT NOT NULL REFERENCES users(id),
  created_at       TEXT NOT NULL,
  posted_at        TEXT,
  posted_by        TEXT REFERENCES users(id),
  locked           INTEGER NOT NULL DEFAULT 0,
  amend_of         TEXT,
  voided_at        TEXT,
  voided_by        TEXT REFERENCES users(id),
  void_reason      TEXT
);
CREATE INDEX IF NOT EXISTS dips_unit_time ON dips(org_id, unit_id, business_date DESC);
CREATE INDEX IF NOT EXISTS dips_status ON dips(org_id, status);

CREATE TABLE IF NOT EXISTS dip_lines (
  id             TEXT PRIMARY KEY,
  dip_id         TEXT NOT NULL REFERENCES dips(id) ON DELETE CASCADE,
  line_no        INTEGER NOT NULL,
  material_id    TEXT NOT NULL REFERENCES materials(id),
  counterparty_id TEXT REFERENCES counterparties(id),
  volume_l       REAL NOT NULL,
  mt             REAL NOT NULL,
  bbl            REAL NOT NULL,
  lt             REAL NOT NULL,
  note           TEXT
);

CREATE TABLE IF NOT EXISTS notifications (
  id         TEXT PRIMARY KEY,
  org_id     TEXT NOT NULL REFERENCES orgs(id),
  user_id    TEXT NOT NULL REFERENCES users(id),
  kind       TEXT NOT NULL,
  severity   TEXT NOT NULL CHECK (severity IN ('info','warning','critical')),
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  entity     TEXT,
  entity_id  TEXT,
  created_at TEXT NOT NULL,
  ack_at     TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         TEXT PRIMARY KEY,
  org_id     TEXT NOT NULL REFERENCES orgs(id),
  at         TEXT NOT NULL,
  actor_id   TEXT,
  actor_name TEXT,
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  TEXT,
  detail     TEXT
);
CREATE INDEX IF NOT EXISTS audit_time ON audit_log(org_id, at DESC);

CREATE TABLE IF NOT EXISTS plant_runs (
  id           TEXT PRIMARY KEY,
  org_id       TEXT NOT NULL REFERENCES orgs(id),
  plant_id     TEXT NOT NULL REFERENCES plants(id),
  run_date     TEXT NOT NULL,
  shift_code   TEXT NOT NULL,
  hours        REAL NOT NULL DEFAULT 24,
  intake_m3    REAL NOT NULL,
  intake_temp_c REAL,
  status       TEXT NOT NULL CHECK (status IN ('draft','posted')) DEFAULT 'posted',
  diet_json    TEXT NOT NULL,
  yields_json  TEXT NOT NULL,
  result_json  TEXT NOT NULL,
  remarks      TEXT,
  created_by   TEXT REFERENCES users(id),
  created_at   TEXT NOT NULL,
  UNIQUE (org_id, run_date, shift_code)
);
CREATE INDEX IF NOT EXISTS plant_runs_date ON plant_runs(org_id, run_date DESC);

CREATE TABLE IF NOT EXISTS tankers (
  id           TEXT PRIMARY KEY,
  org_id       TEXT NOT NULL REFERENCES orgs(id),
  code         TEXT NOT NULL,
  plate_no     TEXT NOT NULL,
  capacity_l   REAL NOT NULL,
  compartments INTEGER NOT NULL DEFAULT 1,
  carrier_id   TEXT REFERENCES counterparties(id),
  active       INTEGER NOT NULL DEFAULT 1,
  UNIQUE (org_id, code)
);

CREATE TABLE IF NOT EXISTS tanker_loads (
  id           TEXT PRIMARY KEY,
  org_id       TEXT NOT NULL REFERENCES orgs(id),
  tanker_id    TEXT NOT NULL REFERENCES tankers(id),
  gantry_unit_id TEXT REFERENCES units(id),
  doc_no       TEXT NOT NULL,
  loaded_at    TEXT NOT NULL,
  material_id  TEXT NOT NULL REFERENCES materials(id),
  counterparty_id TEXT REFERENCES counterparties(id),
  volume_l     REAL NOT NULL,
  mt           REAL NOT NULL,
  seal_no      TEXT,
  status       TEXT NOT NULL DEFAULT 'loaded',
  created_by   TEXT NOT NULL,
  created_at   TEXT NOT NULL
);
`);

migrate(db);

export type Row = Record<string, unknown>;

export function all<T = Row>(sql: string, ...params: unknown[]): T[] {
  return db.prepare(sql).all(...(params as never[])) as T[];
}

export function one<T = Row>(sql: string, ...params: unknown[]): T | undefined {
  return db.prepare(sql).get(...(params as never[])) as T | undefined;
}

export function run(sql: string, ...params: unknown[]): void {
  db.prepare(sql).run(...(params as never[]));
}

export function tx<T>(fn: () => T): T {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

export function setting(orgId: string, key: string, fallback = ""): string {
  const row = one<{ value: string }>("SELECT value FROM settings WHERE org_id = ? AND key = ?", orgId, key);
  return row?.value ?? fallback;
}

export function settingNumber(orgId: string, key: string, fallback: number): number {
  const raw = setting(orgId, key);
  const value = Number(raw);
  return Number.isFinite(value) && raw !== "" ? value : fallback;
}

export function putSetting(orgId: string, key: string, value: string): void {
  run(
    `INSERT INTO settings (org_id, key, value) VALUES (?, ?, ?)
     ON CONFLICT(org_id, key) DO UPDATE SET value = excluded.value`,
    orgId,
    key,
    value,
  );
}

