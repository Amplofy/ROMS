/**
 * Dip register service: every quantity on a dip document is derived here.
 *
 * The UI sends readings (dips, water, temperature, density) and the split of the
 * movement across grades. Nothing else is trusted: calibrated volumes, VCF, mass
 * and loss are recomputed server-side on create, update and post.
 */

import { randomUUID } from "node:crypto";
import {
  computeDip,
  densityAtTemp,
  volumeAtLevel,
  KG_PER_LONG_TON,
  L_PER_BBL,
  type Calibration,
  type ReferenceBase,
} from "@roms/core";
import { all, one, run, setting, settingNumber, tx, type Row } from "./db.ts";
import { newId, type Session } from "./auth.ts";

export interface UnitRow {
  id: string;
  org_id: string;
  plant_id: string;
  code: string;
  name: string;
  kind: string;
  capacity_l: number;
  product_group: string | null;
  roof_type: string;
  roof_landing_mm: number;
  cost_center: string | null;
  active: number;
}

export interface Reading {
  oilMm: number;
  waterMm: number;
  tempC: number;
  density15: number;
}

export function referencesFor(orgId: string): ReferenceBase[] {
  return [
    { key: "v15", label: setting(orgId, "ref1_label", "15 °C"), tempC: settingNumber(orgId, "ref1_temp_c", 15) },
    { key: "v60", label: setting(orgId, "ref2_label", "60 °F"), tempC: settingNumber(orgId, "ref2_temp_c", 15.5556) },
    { key: "v85", label: setting(orgId, "ref3_label", "85 °F"), tempC: settingNumber(orgId, "ref3_temp_c", 29.4444) },
  ];
}

export function primaryRef(orgId: string): string {
  return setting(orgId, "primary_ref", "v15");
}

export function loadCalibration(unitId: string): { calibration: Calibration; effectiveFrom: string } {
  const row = one<{
    id: string;
    method: "litres_per_mm" | "strapping";
    litres_per_mm: number | null;
    roof_displacement_l: number;
    effective_from: string;
  }>(
    `SELECT id, method, litres_per_mm, roof_displacement_l, effective_from
       FROM calibrations WHERE unit_id = ? ORDER BY effective_from DESC LIMIT 1`,
    unitId,
  );
  if (!row) {
    throw Object.assign(new Error("this unit has no calibration table — add one in Tank data before dipping"), {
      statusCode: 400,
    });
  }
  const points = all<{ level_mm: number; volume_l: number }>(
    "SELECT level_mm, volume_l FROM calibration_points WHERE calibration_id = ? ORDER BY level_mm",
    row.id,
  );
  return {
    effectiveFrom: row.effective_from,
    calibration: {
      method: row.method,
      ...(row.litres_per_mm != null ? { litresPerMm: row.litres_per_mm } : {}),
      ...(points.length > 0
        ? { points: points.map((p) => ({ levelMm: p.level_mm, volumeL: p.volume_l })) }
        : {}),
      floatingRoofL: row.roof_displacement_l,
    },
  };
}

export function loadUnit(orgId: string, unitId: string): UnitRow {
  const unit = one<UnitRow>("SELECT * FROM units WHERE id = ? AND org_id = ?", unitId, orgId);
  if (!unit) throw Object.assign(new Error("unknown unit"), { statusCode: 404 });
  return unit;
}

export interface Computed {
  beforeGrossL: number;
  beforeWaterL: number;
  beforeRoofL: number;
  beforeProductL: number;
  beforeUllageL: number;
  afterGrossL: number;
  afterWaterL: number;
  afterRoofL: number;
  afterProductL: number;
  afterUllageL: number;
  netL: number;
  netMt: number;
  netBbl: number;
  netLt: number;
  vcf: number;
  densityRef: number;
  bases: Record<string, { volumeL: number; mt: number; bbl: number; lt: number; vcf: number; density: number }>;
}

export function computeFor(
  orgId: string,
  unit: UnitRow,
  calibration: Calibration,
  before: Reading,
  after: Reading,
): Computed {
  const references = referencesFor(orgId);
  const result = computeDip({ calibration, capacityL: unit.capacity_l, before, after, references });
  const primary = primaryRef(orgId);
  const net = result.net[primary] ?? result.net.v15!;
  const bases: Computed["bases"] = {};
  for (const ref of references) {
    const q = result.net[ref.key]!;
    bases[ref.key] = {
      volumeL: q.volumeL,
      mt: q.mt,
      bbl: q.bbl,
      lt: q.lt,
      vcf: q.vcf,
      density: q.density,
    };
  }
  return {
    beforeGrossL: result.before.grossL,
    beforeWaterL: result.before.waterL,
    beforeRoofL: result.before.roofL,
    beforeProductL: result.before.productL,
    beforeUllageL: result.before.ullageL,
    afterGrossL: result.after.grossL,
    afterWaterL: result.after.waterL,
    afterRoofL: result.after.roofL,
    afterProductL: result.after.productL,
    afterUllageL: result.after.ullageL,
    netL: net.volumeL,
    netMt: net.mt,
    netBbl: net.bbl,
    netLt: net.lt,
    vcf: net.vcf,
    densityRef: net.density,
    bases,
  };
}

export function lastPostedDip(orgId: string, unitId: string, excludeId?: string): Row | undefined {
  return one(
    `SELECT * FROM dips
      WHERE org_id = ? AND unit_id = ? AND status = 'posted' ${excludeId ? "AND id <> ?" : ""}
      ORDER BY business_date DESC, created_at DESC LIMIT 1`,
    ...(excludeId ? [orgId, unitId, excludeId] : [orgId, unitId]),
  );
}

export function nextDocNo(orgId: string, year: string): string {
  const row = one<{ n: number }>(
    "SELECT COALESCE(MAX(CAST(doc_no AS INTEGER)), 4900000000) AS n FROM dips WHERE org_id = ? AND doc_year = ?",
    orgId,
    year,
  );
  return String((row?.n ?? 4900000000) + 1);
}

export interface LossResult {
  readonly lossL: number;
  readonly lossMt: number;
  readonly lossPct: number;
  readonly breach: boolean;
  readonly basis: "booked" | "inventory" | "none";
}

/**
 * A receipt or an issue is not a loss: only a loss/gain/adjustment movement, or a
 * movement reconciled against a booked quantity, can carry a variance. Anything
 * else would flag every normal transfer as a breach.
 */
export function evaluateLoss(input: {
  direction: string;
  netL: number;
  netMt: number;
  bookedL: number;
  beforeProductL: number;
  tolerancePct: number;
}): LossResult {
  const perMt = Math.abs(input.netL) > 0 ? input.netMt / input.netL : 0;
  if (input.bookedL !== 0) {
    const lossL = input.netL - input.bookedL;
    const lossPct = (lossL / Math.abs(input.bookedL)) * 100;
    return { lossL, lossMt: lossL * perMt, lossPct, breach: Math.abs(lossPct) > input.tolerancePct, basis: "booked" };
  }
  if (input.direction === "loss" || input.direction === "gain" || input.direction === "adjustment") {
    const lossPct = (input.netL / Math.max(Math.abs(input.beforeProductL), 1)) * 100;
    return { lossL: input.netL, lossMt: input.netMt, lossPct, breach: Math.abs(lossPct) > input.tolerancePct, basis: "inventory" };
  }
  return { lossL: 0, lossMt: 0, lossPct: 0, breach: false, basis: "none" };
}

export function movementDirection(orgId: string, movementTypeId: string): string {
  const row = one<{ direction: string }>(
    "SELECT direction FROM movement_types WHERE id = ? AND org_id = ?",
    movementTypeId,
    orgId,
  );
  return row?.direction ?? "adjustment";
}

export interface LineInput {
  materialId: string;
  counterpartyId?: string | null;
  volumeL: number;
  note?: string | null;
}

export interface DipInput {
  unitId: string;
  businessDate: string;
  shiftCode: string;
  movementTypeId: string;
  operatorId?: string | null;
  supervisorId?: string | null;
  otFlag?: boolean;
  remarks?: string | null;
  before: Reading;
  after: Reading;
  bookedL?: number;
  lines: LineInput[];
}

export function validateInput(orgId: string, input: DipInput): void {
  const unit = loadUnit(orgId, input.unitId);
  if (!input.businessDate) throw Object.assign(new Error("business date is required"), { statusCode: 400 });
  if (!input.shiftCode) throw Object.assign(new Error("shift is required"), { statusCode: 400 });
  if (!input.movementTypeId) throw Object.assign(new Error("movement type is required"), { statusCode: 400 });
  for (const [label, reading] of [
    ["before", input.before],
    ["after", input.after],
  ] as const) {
    if (reading.oilMm < 0 || reading.oilMm > 30_000) {
      throw Object.assign(new Error(`${label} dip is outside 0–30,000 mm`), { statusCode: 400 });
    }
    if (reading.waterMm < 0) throw Object.assign(new Error(`${label} water dip cannot be negative`), { statusCode: 400 });
    if (reading.tempC < -20 || reading.tempC > 120) {
      throw Object.assign(new Error(`${label} temperature is outside −20 to 120 °C`), { statusCode: 400 });
    }
    if (reading.density15 < 600 || reading.density15 > 1200) {
      throw Object.assign(new Error(`${label} density is outside 600–1200 kg/m³`), { statusCode: 400 });
    }
  }
  if (unit.capacity_l > 0 && input.after.oilMm > 0) {
    const { calibration } = loadCalibration(unit.id);
    if (volumeAtLevel(calibration, input.after.oilMm) > unit.capacity_l * 1.001) {
      throw Object.assign(new Error("after dip exceeds tank capacity"), { statusCode: 400 });
    }
  }
  if (input.lines.length === 0) {
    throw Object.assign(new Error("split the movement across at least one grade"), { statusCode: 400 });
  }
  for (const line of input.lines) {
    if (!Number.isFinite(line.volumeL)) {
      throw Object.assign(new Error("every grade line needs a quantity"), { statusCode: 400 });
    }
  }
}

/** The document is authoritative: a single grade takes the whole movement, several share it. */
function allocateLines(lines: readonly LineInput[], netL: number): LineInput[] {
  if (lines.length === 0) return [];
  const total = lines.reduce((sum, line) => sum + line.volumeL, 0);
  if (Math.abs(total - netL) <= 0.5) return [...lines];
  if (lines.length === 1) return [{ ...lines[0]!, volumeL: Math.round(netL * 1000) / 1000 }];
  const weight = lines.reduce((sum, line) => sum + Math.max(0, line.volumeL), 0);
  let assigned = 0;
  return lines.map((line, index) => {
    const share = weight > 0 ? (Math.max(0, line.volumeL) / weight) * netL : netL / lines.length;
    const value = index === lines.length - 1 ? netL - assigned : Math.round(share * 1000) / 1000;
    assigned += value;
    return { ...line, volumeL: value };
  });
}

function lineQuantities(volumeL: number, density15: number, tempC: number) {
  const density = densityAtTemp(density15, tempC);
  const massKg = (volumeL / 1000) * density;
  return { mt: massKg / 1000, bbl: volumeL / L_PER_BBL, lt: massKg / KG_PER_LONG_TON };
}

export function insertDip(
  session: Session,
  input: DipInput,
  options: { status: "draft" | "posted"; amendOf?: string },
): string {
  const unit = loadUnit(session.orgId, input.unitId);
  const { calibration } = loadCalibration(unit.id);
  const computed = computeFor(session.orgId, unit, calibration, input.before, input.after);
  const previous = lastPostedDip(session.orgId, unit.id);

  const booked = input.bookedL ?? 0;
  const tolerance = settingNumber(session.orgId, "loss_tolerance_pct", 0.5);
  const loss = evaluateLoss({
    direction: movementDirection(session.orgId, input.movementTypeId),
    netL: computed.netL,
    netMt: computed.netMt,
    bookedL: booked,
    beforeProductL: computed.beforeProductL,
    tolerancePct: tolerance,
  });
  const breach = loss.breach ? 1 : 0;

  const id = newId();
  const year = input.businessDate.slice(0, 4);
  const docNo = nextDocNo(session.orgId, year);
  const now = new Date().toISOString();

  tx(() => {
    run(
      `INSERT INTO dips (
        id, org_id, plant_id, unit_id, doc_no, doc_year, item_no, business_date, shift_code,
        movement_type_id, status, operator_id, supervisor_id, ot_flag, remarks,
        before_oil_mm, before_water_mm, before_temp_c, before_density15,
        before_gross_l, before_water_l, before_roof_l, before_product_l, before_ullage_l,
        after_oil_mm, after_water_mm, after_temp_c, after_density15,
        after_gross_l, after_water_l, after_roof_l, after_product_l, after_ullage_l,
        net_l, net_mt, net_bbl, net_lt, booked_l, vcf, loss_l, loss_mt, loss_pct, tolerance_pct,
        breach, prev_dip_id, created_by, created_at, posted_at, posted_by, locked, amend_of
      ) VALUES (${Array.from({ length: 51 }, () => "?").join(",")})`,
      id,
      session.orgId,
      unit.plant_id,
      unit.id,
      docNo,
      year,
      1,
      input.businessDate,
      input.shiftCode,
      input.movementTypeId,
      options.status,
      input.operatorId ?? session.userId,
      input.supervisorId ?? null,
      input.otFlag ? 1 : 0,
      input.remarks ?? null,
      input.before.oilMm,
      input.before.waterMm,
      input.before.tempC,
      input.before.density15,
      computed.beforeGrossL,
      computed.beforeWaterL,
      computed.beforeRoofL,
      computed.beforeProductL,
      computed.beforeUllageL,
      input.after.oilMm,
      input.after.waterMm,
      input.after.tempC,
      input.after.density15,
      computed.afterGrossL,
      computed.afterWaterL,
      computed.afterRoofL,
      computed.afterProductL,
      computed.afterUllageL,
      computed.netL,
      computed.netMt,
      computed.netBbl,
      computed.netLt,
      booked,
      computed.vcf,
      loss.lossL,
      loss.lossMt,
      loss.lossPct,
      tolerance,
      breach,
      previous?.id ?? null,
      session.userId,
      now,
      options.status === "posted" ? now : null,
      options.status === "posted" ? session.userId : null,
      options.status === "posted" ? 1 : 0,
      options.amendOf ?? null,
    );

    allocateLines(input.lines, computed.netL).forEach((line, index) => {
      const q = lineQuantities(line.volumeL, input.after.density15, input.after.tempC);
      run(
        `INSERT INTO dip_lines (id, dip_id, line_no, material_id, counterparty_id, volume_l, mt, bbl, lt, note)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        randomUUID(),
        id,
        index + 1,
        line.materialId,
        line.counterpartyId ?? null,
        line.volumeL,
        q.mt,
        q.bbl,
        q.lt,
        line.note ?? null,
      );
    });
  });

  return id;
}

export function replaceLines(dipId: string, density15: number, tempC: number, lines: LineInput[]): void {
  run("DELETE FROM dip_lines WHERE dip_id = ?", dipId);
  lines.forEach((line, index) => {
    const q = lineQuantities(line.volumeL, density15, tempC);
    run(
      `INSERT INTO dip_lines (id, dip_id, line_no, material_id, counterparty_id, volume_l, mt, bbl, lt, note)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      randomUUID(),
      dipId,
      index + 1,
      line.materialId,
      line.counterpartyId ?? null,
      line.volumeL,
      q.mt,
      q.bbl,
      q.lt,
      line.note ?? null,
    );
  });
}

export function audit(
  orgId: string,
  actor: { id: string; name: string } | null,
  action: string,
  entity: string,
  entityId: string | null,
  detail: unknown,
): void {
  run(
    "INSERT INTO audit_log (id, org_id, at, actor_id, actor_name, action, entity, entity_id, detail) VALUES (?,?,?,?,?,?,?,?,?)",
    randomUUID(),
    orgId,
    new Date().toISOString(),
    actor?.id ?? null,
    actor?.name ?? "system",
    action,
    entity,
    entityId,
    JSON.stringify(detail ?? {}),
  );
}

export function notify(
  orgId: string,
  users: string[],
  payload: { kind: string; severity: "info" | "warning" | "critical"; title: string; body: string; entity?: string; entityId?: string },
): void {
  for (const userId of users) {
    run(
      `INSERT INTO notifications (id, org_id, user_id, kind, severity, title, body, entity, entity_id, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      randomUUID(),
      orgId,
      userId,
      payload.kind,
      payload.severity,
      payload.title,
      payload.body,
      payload.entity ?? null,
      payload.entityId ?? null,
      new Date().toISOString(),
    );
  }
}

/** Shift in-charge and terminal manager who must see a breach. */
export function escalationTargets(orgId: string, plantId: string, excludeUserId: string): string[] {
  const rows = all<{ id: string }>(
    `SELECT id FROM users
      WHERE org_id = ? AND active = 1 AND id <> ? AND role IN ('supervisor','manager','admin','owner')
        AND (plant_id IS NULL OR plant_id = ?)`,
    orgId,
    excludeUserId,
    plantId,
  );
  return rows.map((r) => r.id);
}
