/**
 * Additive schema migrations.
 *
 * The tables are created with CREATE TABLE IF NOT EXISTS, which keeps an existing
 * database working but never changes one. Anything that alters a live table has to
 * be listed here: SQLite cannot add a CHECK constraint in place, so new states get
 * new columns rather than a rebuilt table with 51 columns and cascading children.
 *
 * Each step must be safe to run twice — this runs on every boot.
 */

import type { DatabaseSync } from "node:sqlite";

interface ColumnStep {
  table: string;
  column: string;
  definition: string;
}

const COLUMNS: ColumnStep[] = [
  // Approval trail. `status` stays the ledger state (draft/posted/void); this is
  // the sign-off state, which is what maker-checker needs.
  { table: "dips", column: "approval_state", definition: "TEXT NOT NULL DEFAULT 'draft'" },
  { table: "dips", column: "approval_note", definition: "TEXT" },
  { table: "dips", column: "submitted_at", definition: "TEXT" },
  { table: "dips", column: "submitted_by", definition: "TEXT" },
  { table: "dips", column: "approved_at", definition: "TEXT" },
  { table: "dips", column: "approved_by", definition: "TEXT" },
  // Transfer pairing: the two halves of one tank-to-tank movement.
  { table: "dips", column: "transfer_group", definition: "TEXT" },
  { table: "dips", column: "transfer_peer_id", definition: "TEXT" },
  { table: "dips", column: "transfer_imbalance_l", definition: "REAL" },
];

const STATEMENTS = [
  "CREATE INDEX IF NOT EXISTS dips_transfer ON dips(org_id, transfer_group)",
  // Documents posted before the approval trail existed were, by definition, accepted.
  "UPDATE dips SET approval_state = 'approved' WHERE status = 'posted' AND approval_state = 'draft'",
];

function hasColumn(database: DatabaseSync, table: string, column: string): boolean {
  const rows = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((row) => row.name === column);
}

export function migrate(database: DatabaseSync): void {
  for (const step of COLUMNS) {
    if (!hasColumn(database, step.table, step.column)) {
      database.prepare(`ALTER TABLE ${step.table} ADD COLUMN ${step.column} ${step.definition}`).run();
    }
  }
  for (const statement of STATEMENTS) database.prepare(statement).run();
}
