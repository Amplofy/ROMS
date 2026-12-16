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
  requiresApproval,
  transferVariance,
  volumeAtLevel,
  KG_PER_LONG_TON,
  L_PER_BBL,
  type Calibration,
  type ReferenceBase,
  type TransferCheck,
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

/** An approval request stops being actionable the moment the document moves on. */
function clearApprovalRequests(orgId: string, dipId: string): void {
  run(
    `UPDATE notifications SET ack_at = ?
      WHERE org_id = ? AND entity = 'dip' AND entity_id = ? AND kind = 'approval_request' AND ack_at IS NULL`,
    new Date().toISOString(),
    orgId,
    dipId,
  );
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

/* ------------------------------------------------------------------ *
 * Approval trail and transfer pairing
 *
 * A dip is a claim on stock, so two things decide whether it may be
 * posted: who signed it off, and — for a tank-to-tank movement — whether
 * the other tank agrees with it.
 * ------------------------------------------------------------------ */

export interface HttpError extends Error {
  statusCode: number;
  detail?: Record<string, unknown>;
}

export function httpError(statusCode: number, message: string, detail?: Record<string, unknown>): HttpError {
  return Object.assign(new Error(message), { statusCode, detail });
}

export interface DipStateRow {
  id: string;
  org_id: string;
  plant_id: string;
  unit_id: string;
  movement_type_id: string;
  business_date: string;
  shift_code: string;
  status: string;
  loss_pct: number;
  amend_of: string | null;
  approval_state: string;
  created_by: string;
  doc_no: string;
  booked_l: number;
  before_oil_mm: number;
  before_water_mm: number;
  before_temp_c: number;
  before_density15: number;
  after_oil_mm: number;
  after_water_mm: number;
  after_temp_c: number;
  after_density15: number;
  transfer_peer_id: string | null;
  transfer_group: string | null;
}

export interface ApprovalInfo {
  required: boolean;
  reason: string | null;
}

/** The one place that answers "does this document need a supervisor?". */
export function approvalFor(orgId: string, doc: { loss_pct: number; movement_type_id: string; amend_of: string | null }): ApprovalInfo {
  const movement = one<{ code: string; requires_approval: number }>(
    "SELECT code, requires_approval FROM movement_types WHERE id = ? AND org_id = ?",
    doc.movement_type_id,
    orgId,
  );
  return requiresApproval({
    movementCode: movement?.code,
    movementRequiresApproval: movement?.requires_approval === 1,
    lossPct: doc.loss_pct,
    thresholdPct: settingNumber(orgId, "approval_required_above_pct", 0.5),
    amended: Boolean(doc.amend_of),
  });
}

function loadDip(orgId: string, id: string): DipStateRow {
  const row = one<DipStateRow>("SELECT * FROM dips WHERE id = ? AND org_id = ?", id, orgId);
  if (!row) throw httpError(404, "unknown dip document");
  return row;
}

/** Recomputes a document from its stored readings. Draft rows can go stale if a calibration changed. */
function recompute(orgId: string, row: DipStateRow): { computed: ReturnType<typeof computeFor>; loss: LossResult; tolerance: number } {
  const unit = loadUnit(orgId, row.unit_id);
  const { calibration } = loadCalibration(unit.id);
  const before: Reading = {
    oilMm: row.before_oil_mm,
    waterMm: row.before_water_mm,
    tempC: row.before_temp_c,
    density15: row.before_density15,
  };
  const after: Reading = {
    oilMm: row.after_oil_mm,
    waterMm: row.after_water_mm,
    tempC: row.after_temp_c,
    density15: row.after_density15,
  };
  const computed = computeFor(orgId, unit, calibration, before, after);
  const tolerance = settingNumber(orgId, "loss_tolerance_pct", 0.5);
  const loss = evaluateLoss({
    direction: movementDirection(orgId, row.movement_type_id),
    netL: computed.netL,
    netMt: computed.netMt,
    bookedL: row.booked_l ?? 0,
    beforeProductL: computed.beforeProductL,
    tolerancePct: tolerance,
  });
  return { computed, loss, tolerance };
}

function markPosted(session: Session, row: DipStateRow, result: { computed: ReturnType<typeof computeFor>; loss: LossResult; tolerance: number }, imbalanceL: number | null): void {
  run(
    `UPDATE dips SET status = 'posted', posted_at = ?, posted_by = ?, locked = 1,
      net_l = ?, net_mt = ?, net_bbl = ?, net_lt = ?, vcf = ?, loss_l = ?, loss_mt = ?, loss_pct = ?,
      tolerance_pct = ?, breach = ?, transfer_imbalance_l = ? WHERE id = ?`,
    new Date().toISOString(),
    session.userId,
    result.computed.netL,
    result.computed.netMt,
    result.computed.netBbl,
    result.computed.netLt,
    result.computed.vcf,
    result.loss.lossL,
    result.loss.lossMt,
    result.loss.lossPct,
    result.tolerance,
    result.loss.breach ? 1 : 0,
    imbalanceL,
    row.id,
  );
}

export interface PostResult {
  dip: DipStateRow;
  peer: DipStateRow | null;
  approval: ApprovalInfo;
  transfer: TransferCheck | null;
}

/**
 * Posts a document, and both halves of a transfer together.
 *
 * Order matters: the approval gate runs before anything is written, and a transfer
 * is only accepted when the receiving tank's dip agrees with the issuing one.
 */
export function postDocument(session: Session, dipId: string): PostResult {
  const row = loadDip(session.orgId, dipId);
  if (row.status === "posted") throw httpError(409, "document is already posted");
  if (row.status === "void") throw httpError(409, "a void document cannot be posted");

  const approval = approvalFor(session.orgId, row);
  if (approval.required && row.approval_state !== "approved") {
    throw httpError(409, `approval is required before posting: ${approval.reason}`, {
      approvalRequired: true,
      reason: approval.reason,
      approvalState: row.approval_state,
    });
  }

  const direction = movementDirection(session.orgId, row.movement_type_id);
  let peer: DipStateRow | null = null;
  let transfer: TransferCheck | null = null;
  let peerResult: ReturnType<typeof recompute> | null = null;

  if (row.transfer_peer_id) {
    peer = loadDip(session.orgId, row.transfer_peer_id);
    if (peer.transfer_peer_id !== row.id) {
      throw httpError(409, "the transfer pair is one-sided; pair both documents again");
    }
    if (peer.status !== "draft") {
      throw httpError(409, `the other side of this transfer is ${peer.status}`);
    }
    if (peer.unit_id === row.unit_id) {
      throw httpError(409, "a transfer needs two different tanks");
    }
    peerResult = recompute(session.orgId, peer);
    const tolerance = settingNumber(session.orgId, "transfer_tolerance_pct", 0.5);
    transfer = transferVariance(
      recompute(session.orgId, row).computed.netL,
      peerResult.computed.netL,
      tolerance,
    );
    if (!transfer.ok) {
      throw httpError(
        409,
        `the two sides do not balance: ${Math.abs(transfer.imbalanceL).toFixed(1)} L apart (${transfer.variancePct.toFixed(3)}% against a ${tolerance}% transfer tolerance)`,
        { transfer: { ...transfer, tolerancePct: tolerance } },
      );
    }
  } else if (direction === "transfer" && setting(session.orgId, "transfer_pairing_required", "1") === "1") {
    throw httpError(
      409,
      "a tank-to-tank transfer must be paired with the receiving tank's dip before it can post",
      { needsPairing: true },
    );
  }

  const mine = recompute(session.orgId, row);
  const imbalance = transfer ? transfer.imbalanceL : null;

  tx(() => {
    markPosted(session, row, mine, imbalance);
    if (peer && peerResult) markPosted(session, peer, peerResult, imbalance === null ? null : -imbalance);
  });

  const posted = loadDip(session.orgId, row.id);
  const postedPeer = peer ? loadDip(session.orgId, peer.id) : null;

  audit(session.orgId, { id: session.userId, name: session.name }, "dip.post", "dip", row.id, {
    docNo: row.doc_no,
    netL: mine.computed.netL,
    lossPct: mine.loss.lossPct,
    breach: mine.loss.breach,
    transferPeer: postedPeer?.doc_no ?? null,
    transferImbalanceL: imbalance,
  });
  if (postedPeer) {
    audit(session.orgId, { id: session.userId, name: session.name }, "dip.post", "dip", postedPeer.id, {
      docNo: postedPeer.doc_no,
      netL: peerResult?.computed.netL ?? null,
      transferPeer: row.doc_no,
      transferImbalanceL: imbalance === null ? null : -imbalance,
    });
  }

  for (const [doc, result] of [
    [posted, mine],
    [postedPeer, peerResult],
  ] as const) {
    if (!doc || !result || !result.loss.breach) continue;
    notify(session.orgId, escalationTargets(session.orgId, doc.plant_id, session.userId), {
      kind: "loss_breach",
      severity: "critical",
      title: `Loss beyond tolerance on ${loadUnit(session.orgId, doc.unit_id).code} (${result.loss.lossPct.toFixed(3)}%)`,
      body: `Document ${doc.doc_no} on shift ${doc.shift_code} posted a variance of ${result.loss.lossPct.toFixed(3)}% against a ${result.tolerance}% tolerance. Review and approve.`,
      entity: "dip",
      entityId: doc.id,
    });
  }

  return { dip: posted, peer: postedPeer, approval, transfer };
}

export function submitDocument(session: Session, dipId: string): DipStateRow {
  const row = loadDip(session.orgId, dipId);
  if (row.status !== "draft") throw httpError(409, `a ${row.status} document cannot be submitted`);
  if (row.approval_state === "approved") throw httpError(409, "this document is already approved; post it");
  if (row.approval_state === "submitted") throw httpError(409, "this document is already waiting for approval");

  const approval = approvalFor(session.orgId, row);
  run(
    "UPDATE dips SET approval_state = 'submitted', submitted_at = ?, submitted_by = ?, approval_note = NULL WHERE id = ?",
    new Date().toISOString(),
    session.userId,
    row.id,
  );
  audit(session.orgId, { id: session.userId, name: session.name }, "dip.submit", "dip", row.id, {
    docNo: row.doc_no,
    reason: approval.reason,
  });
  notify(session.orgId, escalationTargets(session.orgId, row.plant_id, session.userId), {
    kind: "approval_request",
    severity: approval.required ? "warning" : "info",
    title: `Approval needed for ${row.doc_no}`,
    body: `${session.name} submitted ${row.doc_no} for sign-off. ${approval.reason ?? "No blocking rule — submitted for a second pair of eyes."}`,
    entity: "dip",
    entityId: row.id,
  });
  return loadDip(session.orgId, row.id);
}

export function approveDocument(session: Session, dipId: string): DipStateRow {
  const row = loadDip(session.orgId, dipId);
  if (row.status !== "draft") throw httpError(409, `a ${row.status} document cannot be approved`);
  if (row.approval_state !== "submitted") {
    throw httpError(409, "only a submitted document can be approved");
  }
  const selfApproved = row.created_by === session.userId;
  const senior = session.role === "admin" || session.role === "owner";
  if (selfApproved && !senior) {
    throw httpError(403, "you cannot approve your own document; a second supervisor must sign it off");
  }
  run(
    "UPDATE dips SET approval_state = 'approved', approved_at = ?, approved_by = ?, supervisor_id = ?, approval_note = NULL WHERE id = ?",
    new Date().toISOString(),
    session.userId,
    session.userId,
    row.id,
  );
  clearApprovalRequests(session.orgId, row.id);
  audit(session.orgId, { id: session.userId, name: session.name }, "dip.approve", "dip", row.id, {
    docNo: row.doc_no,
    selfApproved,
  });
  const creator = one<{ id: string }>("SELECT id FROM users WHERE id = ?", row.created_by);
  if (creator && creator.id !== session.userId) {
    notify(session.orgId, [creator.id], {
      kind: "approval_granted",
      severity: "info",
      title: `${row.doc_no} approved`,
      body: `${session.name} approved ${row.doc_no}; it can be posted now.`,
      entity: "dip",
      entityId: row.id,
    });
  }
  return loadDip(session.orgId, row.id);
}

export function rejectDocument(session: Session, dipId: string, reason: string): DipStateRow {
  const row = loadDip(session.orgId, dipId);
  if (row.status !== "draft") throw httpError(409, `a ${row.status} document cannot be rejected`);
  if (row.approval_state !== "submitted") throw httpError(409, "only a submitted document can be rejected");
  if (!reason.trim()) throw httpError(400, "a rejection reason is required");

  run(
    "UPDATE dips SET approval_state = 'draft', approval_note = ?, submitted_at = NULL, submitted_by = NULL WHERE id = ?",
    reason.trim(),
    row.id,
  );
  clearApprovalRequests(session.orgId, row.id);
  audit(session.orgId, { id: session.userId, name: session.name }, "dip.reject", "dip", row.id, {
    docNo: row.doc_no,
    reason: reason.trim(),
  });
  const creator = one<{ id: string }>("SELECT id FROM users WHERE id = ?", row.created_by);
  if (creator) {
    notify(session.orgId, [creator.id], {
      kind: "approval_rejected",
      severity: "warning",
      title: `${row.doc_no} sent back`,
      body: `${session.name} rejected ${row.doc_no}: ${reason.trim()}`,
      entity: "dip",
      entityId: row.id,
    });
  }
  return loadDip(session.orgId, row.id);
}

/** Links the two halves of a tank-to-tank transfer. Both must be drafts on different tanks. */
export function pairTransfer(session: Session, dipId: string, peerId: string): { dip: DipStateRow; peer: DipStateRow } {
  if (dipId === peerId) throw httpError(400, "a document cannot be paired with itself");
  const dip = loadDip(session.orgId, dipId);
  const peer = loadDip(session.orgId, peerId);

  for (const doc of [dip, peer]) {
    if (doc.status !== "draft") throw httpError(409, `${doc.doc_no} is ${doc.status}; only drafts can be paired`);
    if (movementDirection(session.orgId, doc.movement_type_id) !== "transfer") {
      throw httpError(400, `${doc.doc_no} is not a tank-to-tank transfer`);
    }
  }
  if (dip.unit_id === peer.unit_id) throw httpError(400, "the two halves must sit on different tanks");
  const dipDate = dip.business_date;
  const peerDate = peer.business_date;
  if (dipDate !== peerDate) {
    throw httpError(400, `the two halves must share a business date (${dipDate} against ${peerDate})`);
  }
  if (dip.transfer_peer_id && dip.transfer_peer_id !== peer.id) {
    throw httpError(409, `${dip.doc_no} is already paired with another document`);
  }
  if (peer.transfer_peer_id && peer.transfer_peer_id !== dip.id) {
    throw httpError(409, `${peer.doc_no} is already paired with another document`);
  }

  const group = dip.transfer_group ?? peer.transfer_group ?? randomUUID();

  tx(() => {
    run("UPDATE dips SET transfer_group = ?, transfer_peer_id = ? WHERE id = ?", group, peer.id, dip.id);
    run("UPDATE dips SET transfer_group = ?, transfer_peer_id = ? WHERE id = ?", group, dip.id, peer.id);
  });

  audit(session.orgId, { id: session.userId, name: session.name }, "dip.pair", "dip", dip.id, {
    docNo: dip.doc_no,
    peer: peer.doc_no,
    group,
  });
  audit(session.orgId, { id: session.userId, name: session.name }, "dip.pair", "dip", peer.id, {
    docNo: peer.doc_no,
    peer: dip.doc_no,
    group,
  });
  return { dip: loadDip(session.orgId, dip.id), peer: loadDip(session.orgId, peer.id) };
}

export function unpairTransfer(session: Session, dipId: string): DipStateRow {
  const dip = loadDip(session.orgId, dipId);
  if (dip.status !== "draft") throw httpError(409, "only a draft can be unpaired");
  const peerId = dip.transfer_peer_id;
  if (!peerId) return dip;

  tx(() => {
    run("UPDATE dips SET transfer_group = NULL, transfer_peer_id = NULL WHERE id = ?", dip.id);
    run("UPDATE dips SET transfer_group = NULL, transfer_peer_id = NULL WHERE id = ?", peerId);
  });
  audit(session.orgId, { id: session.userId, name: session.name }, "dip.unpair", "dip", dip.id, {
    docNo: dip.doc_no,
    peerId,
  });
  return loadDip(session.orgId, dip.id);
}
