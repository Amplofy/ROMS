import { all, one } from "./db.ts";
import { primaryRef, referencesFor } from "./dips.ts";

export interface DipRow {
  id: string;
  org_id: string;
  plant_id: string;
  unit_id: string;
  doc_no: string;
  doc_year: string;
  item_no: number;
  business_date: string;
  shift_code: string;
  movement_type_id: string;
  status: string;
  operator_id: string | null;
  supervisor_id: string | null;
  ot_flag: number;
  remarks: string | null;
  before_oil_mm: number;
  before_water_mm: number;
  before_temp_c: number;
  before_density15: number;
  before_gross_l: number;
  before_water_l: number;
  before_roof_l: number;
  before_product_l: number;
  before_ullage_l: number;
  after_oil_mm: number;
  after_water_mm: number;
  after_temp_c: number;
  after_density15: number;
  after_gross_l: number;
  after_water_l: number;
  after_roof_l: number;
  after_product_l: number;
  after_ullage_l: number;
  net_l: number;
  net_mt: number;
  net_bbl: number;
  net_lt: number;
  booked_l: number;
  vcf: number;
  loss_l: number;
  loss_mt: number;
  loss_pct: number;
  tolerance_pct: number;
  breach: number;
  prev_dip_id: string | null;
  created_by: string;
  created_at: string;
  posted_at: string | null;
  posted_by: string | null;
  locked: number;
  amend_of: string | null;
  voided_at: string | null;
  void_reason: string | null;
  approval_state: string;
  approval_note: string | null;
  submitted_at: string | null;
  submitted_by: string | null;
  approved_at: string | null;
  approved_by: string | null;
  transfer_group: string | null;
  transfer_peer_id: string | null;
  transfer_imbalance_l: number | null;
}

export function dipDocument(row: DipRow) {
  const unit = one<{ code: string; name: string; kind: string; capacity_l: number; roof_type: string }>(
    "SELECT code, name, kind, capacity_l, roof_type FROM units WHERE id = ?",
    row.unit_id,
  );
  const movement = one<{ code: string; text: string; direction: string; sub_type: string | null }>(
    "SELECT code, text, direction, sub_type FROM movement_types WHERE id = ?",
    row.movement_type_id,
  );
  const plant = one<{ code: string; name: string }>("SELECT code, name FROM plants WHERE id = ?", row.plant_id);
  const operator = row.operator_id
    ? one<{ name: string }>("SELECT name FROM users WHERE id = ?", row.operator_id)
    : undefined;
  const supervisor = row.supervisor_id
    ? one<{ name: string }>("SELECT name FROM users WHERE id = ?", row.supervisor_id)
    : undefined;
  const lines = all<{
    line_no: number;
    material_id: string;
    material_code: string;
    material_name: string;
    counterparty_id: string | null;
    counterparty_name: string | null;
    volume_l: number;
    mt: number;
    bbl: number;
    lt: number;
    note: string | null;
  }>(
    `SELECT l.line_no, l.material_id, m.code AS material_code, m.name AS material_name,
            l.counterparty_id, c.name AS counterparty_name, l.volume_l, l.mt, l.bbl, l.lt, l.note
       FROM dip_lines l
       JOIN materials m ON m.id = l.material_id
       LEFT JOIN counterparties c ON c.id = l.counterparty_id
      WHERE l.dip_id = ? ORDER BY l.line_no`,
    row.id,
  );
  const refs = referencesFor(row.org_id);
  const primary = primaryRef(row.org_id);
  const refLabel = refs.find((r) => r.key === primary)?.label ?? "15 °C";

  return {
    id: row.id,
    docNo: row.doc_no,
    docYear: row.doc_year,
    itemNo: row.item_no,
    businessDate: row.business_date,
    shift: row.shift_code,
    status: row.status,
    movementType: movement
      ? { code: movement.code, text: movement.text, direction: movement.direction, subType: movement.sub_type }
      : null,
    plant: plant ? { code: plant.code, name: plant.name } : null,
    unit: unit
      ? { id: row.unit_id, code: unit.code, name: unit.name, kind: unit.kind, capacityL: unit.capacity_l, roofType: unit.roof_type }
      : null,
    operator: operator?.name ?? null,
    supervisor: supervisor?.name ?? null,
    otFlag: row.ot_flag === 1,
    remarks: row.remarks,
    before: {
      oilMm: row.before_oil_mm,
      waterMm: row.before_water_mm,
      tempC: row.before_temp_c,
      density15: row.before_density15,
      grossL: row.before_gross_l,
      waterL: row.before_water_l,
      roofL: row.before_roof_l,
      productL: row.before_product_l,
      ullageL: row.before_ullage_l,
    },
    after: {
      oilMm: row.after_oil_mm,
      waterMm: row.after_water_mm,
      tempC: row.after_temp_c,
      density15: row.after_density15,
      grossL: row.after_gross_l,
      waterL: row.after_water_l,
      roofL: row.after_roof_l,
      productL: row.after_product_l,
      ullageL: row.after_ullage_l,
    },
    net: { volumeL: row.net_l, mt: row.net_mt, bbl: row.net_bbl, lt: row.net_lt, vcf: row.vcf, basis: refLabel },
    bookedL: row.booked_l,
    loss: { volumeL: row.loss_l, mt: row.loss_mt, pct: row.loss_pct },
    tolerancePct: row.tolerance_pct,
    breach: row.breach === 1,
    locked: row.locked === 1,
    approval: {
      state: row.approval_state ?? "draft",
      note: row.approval_note ?? null,
      submittedAt: row.submitted_at ?? null,
      submittedBy: row.submitted_by
        ? one<{ name: string }>("SELECT name FROM users WHERE id = ?", row.submitted_by)?.name ?? null
        : null,
      approvedAt: row.approved_at ?? null,
      approvedBy: row.approved_by
        ? one<{ name: string }>("SELECT name FROM users WHERE id = ?", row.approved_by)?.name ?? null
        : null,
    },
    transfer: {
      group: row.transfer_group ?? null,
      peerId: row.transfer_peer_id ?? null,
      peerDocNo: row.transfer_peer_id
        ? one<{ doc_no: string }>("SELECT doc_no FROM dips WHERE id = ?", row.transfer_peer_id)?.doc_no ?? null
        : null,
      imbalanceL: row.transfer_imbalance_l ?? null,
    },
    prevDipId: row.prev_dip_id,
    amendOf: row.amend_of,
    createdAt: row.created_at,
    postedAt: row.posted_at,
    voidedAt: row.voided_at,
    voidReason: row.void_reason,
    lines: lines.map((l) => ({
      lineNo: l.line_no,
      materialId: l.material_id,
      materialCode: l.material_code,
      materialName: l.material_name,
      counterpartyId: l.counterparty_id,
      counterpartyName: l.counterparty_name,
      volumeL: l.volume_l,
      mt: l.mt,
      bbl: l.bbl,
      lt: l.lt,
      note: l.note,
    })),
  };
}

export function unitSummary(orgId: string) {
  const rows = all<{
    id: string;
    code: string;
    name: string;
    kind: string;
    capacity_l: number;
    product_group: string | null;
    roof_type: string;
    cost_center: string | null;
    plant_code: string;
    method: string | null;
    litres_per_mm: number | null;
    roof_displacement_l: number | null;
  }>(
    `SELECT u.id, u.code, u.name, u.kind, u.capacity_l, u.product_group, u.roof_type, u.cost_center,
            p.code AS plant_code, c.method, c.litres_per_mm, c.roof_displacement_l
       FROM units u
       JOIN plants p ON p.id = u.plant_id
       LEFT JOIN calibrations c ON c.id = (
         SELECT id FROM calibrations WHERE unit_id = u.id ORDER BY effective_from DESC LIMIT 1
       )
      WHERE u.org_id = ? AND u.active = 1
      ORDER BY u.code`,
    orgId,
  );

  return rows.map((u) => {
    const last = one<{
      id: string;
      business_date: string;
      after_oil_mm: number;
      after_water_mm: number;
      after_temp_c: number;
      after_product_l: number;
      after_ullage_l: number;
      after_gross_l: number;
      after_density15: number;
      net_l: number;
      net_mt: number;
      loss_pct: number;
      breach: number;
      status: string;
    }>(
      `SELECT id, business_date, after_oil_mm, after_water_mm, after_temp_c, after_product_l,
              after_ullage_l, after_gross_l, after_density15, net_l, net_mt, loss_pct, breach, status
         FROM dips WHERE unit_id = ? AND status = 'posted'
         ORDER BY business_date DESC, created_at DESC LIMIT 1`,
      u.id,
    );
    const breaches = one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM dips WHERE unit_id = ? AND breach = 1",
      u.id,
    );
    const productL = last?.after_product_l ?? 0;
    const stockMt = last ? (productL / 1000) * (last.after_density15 / 1000) : 0;
    return {
      id: u.id,
      code: u.code,
      name: u.name,
      kind: u.kind,
      plant: u.plant_code,
      capacityL: u.capacity_l,
      productGroup: u.product_group,
      roofType: u.roof_type,
      costCenter: u.cost_center,
      calibration: {
        method: u.method,
        litresPerMm: u.litres_per_mm,
        roofDisplacementL: u.roof_displacement_l ?? 0,
      },
      latest: last
        ? {
            id: last.id,
            date: last.business_date,
            oilMm: last.after_oil_mm,
            waterMm: last.after_water_mm,
            tempC: last.after_temp_c,
            productL: last.after_product_l,
            ullageL: last.after_ullage_l,
            netL: last.net_l,
            netMt: last.net_mt,
            lossPct: last.loss_pct,
            density15: last.after_density15,
            stockMt,
            breach: last.breach === 1,
          }
        : null,
      fillPct: u.capacity_l > 0 ? (productL / u.capacity_l) * 100 : 0,
      breachCount: breaches?.n ?? 0,
    };
  });
}
