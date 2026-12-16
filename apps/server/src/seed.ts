/**
 * Seed: one live organisation (PRL) with master data only, and one demo
 * organisation with the same plant plus three weeks of dip history.
 *
 * Nothing here is product logic — a new refinery starts empty and its
 * administrator defines plants, tanks, grades and movement types in the UI.
 */

import { randomUUID } from "node:crypto";
import { hashPassword } from "./auth.ts";
import { all, one, putSetting, run, tx } from "./db.ts";
import { computeFor, evaluateLoss, loadCalibration, movementDirection, referencesFor, type Reading } from "./dips.ts";

const now = () => new Date().toISOString();
const daysAgo = (n: number, hour = 6) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  d.setUTCHours(hour, 0, 0, 0);
  return d;
};

interface UnitSeed {
  code: string;
  name: string;
  kind: "tank" | "bowser" | "vessel" | "gantry";
  capacityL: number;
  litresPerMm: number;
  roof: "fixed" | "floating";
  roofDisplacementL: number;
  roofLandingMm: number;
  group: string;
  costCenter: string;
}

const UNITS: UnitSeed[] = [
  { code: "KT52", name: "Crude Tank 52", kind: "tank", capacityL: 9_000_000, litresPerMm: 1050.0, roof: "floating", roofDisplacementL: 5_583.13, roofLandingMm: 900, group: "CRUDE", costCenter: "52221" },
  { code: "KT53", name: "Crude Tank 53", kind: "tank", capacityL: 6_000_000, litresPerMm: 775.2, roof: "floating", roofDisplacementL: 4_120.5, roofLandingMm: 800, group: "CRUDE", costCenter: "52222" },
  { code: "KT54", name: "Diesel Tank 54", kind: "tank", capacityL: 4_500_000, litresPerMm: 581.4, roof: "fixed", roofDisplacementL: 0, roofLandingMm: 0, group: "HSD", costCenter: "52231" },
  { code: "KT55", name: "Jet A-1 Tank 55", kind: "tank", capacityL: 2_500_000, litresPerMm: 323.0, roof: "fixed", roofDisplacementL: 0, roofLandingMm: 0, group: "JETA1", costCenter: "52232" },
  { code: "KT56", name: "Furnace Oil Tank 56", kind: "tank", capacityL: 1_800_000, litresPerMm: 232.6, roof: "fixed", roofDisplacementL: 0, roofLandingMm: 0, group: "FO", costCenter: "52233" },
  { code: "GT01", name: "Gantry Meter 01", kind: "gantry", capacityL: 0, litresPerMm: 0, roof: "fixed", roofDisplacementL: 0, roofLandingMm: 0, group: "HSD", costCenter: "52300" },
];

const MATERIALS = [
  { code: "MURBAN", name: "Murban Crude", kind: "crude", group: "CRD-IMP", api: 38.2, density: 834.7 },
  { code: "ARAB-LIGHT", name: "Arab Light Crude", kind: "crude", group: "CRD-IMP", api: 33.4, density: 858.2 },
  { code: "HSD", name: "High Speed Diesel", kind: "product", group: "DSL", api: 36.4, density: 845.2 },
  { code: "JETA1", name: "Jet A-1", kind: "product", group: "JET", api: 42.0, density: 806.0 },
  { code: "FO", name: "Furnace Oil", kind: "product", group: "FUEL", api: 22.6, density: 920.5 },
  { code: "NAPHTHA", name: "Naphtha", kind: "product", group: "NAP", api: 55.1, density: 757.0 },
  { code: "STADIS-450", name: "Stadis 450 Additive", kind: "additive", group: "ADD", api: null, density: 900.0 },
];

const MOVEMENT_TYPES = [
  { code: "Z01", text: "Receipt from vendor", sub: "GR", direction: "receipt", approval: false },
  { code: "Z02", text: "Issue to process", sub: "GI", direction: "issue", approval: false },
  { code: "Z03", text: "Tank to tank transfer", sub: "TR", direction: "transfer", approval: false },
  { code: "Z04", text: "Blending", sub: "BL", direction: "adjustment", approval: true },
  { code: "Z05", text: "Product conversion", sub: "CV", direction: "adjustment", approval: true },
  { code: "Z06", text: "Custody transfer out", sub: "CT", direction: "issue", approval: false },
  { code: "Z55", text: "In house loss", sub: "GLG", direction: "loss", approval: true },
  { code: "Z56", text: "In house gain", sub: "GLG", direction: "gain", approval: true },
];

const COUNTERPARTIES = [
  { code: "PSO", name: "Pakistan State Oil", kind: "omc" },
  { code: "SHELL", name: "Shell Pakistan", kind: "omc" },
  { code: "TOTAL", name: "TotalEnergies", kind: "vendor" },
  { code: "ADNOC", name: "ADNOC Trading", kind: "vendor" },
  { code: "ATTOCK", name: "Attock Petroleum", kind: "customer" },
  { code: "NLC", name: "National Logistics Cell", kind: "carrier" },
];

const DEPARTMENTS = ["Operations", "Oil Movement", "Logistics", "Commercial", "Finance", "Laboratory", "HSE"];

interface OrgSeed {
  id: string;
  kind: "live" | "demo";
  withHistory: boolean;
}

function seedOrg(org: OrgSeed): void {
  const plantId = randomUUID();
  run(
    "INSERT INTO plants (id, org_id, code, name, location, timezone, active) VALUES (?,?,?,?,?,?,1)",
    plantId,
    org.id,
    "PRL",
    "Pakistan Refinery Limited — Korangi Creek",
    "Karachi, Pakistan",
    "Asia/Karachi",
  );

  const defaults: Record<string, string> = {
    company_name: org.kind === "demo" ? "PRL — Demo Plant" : "Pakistan Refinery Limited",
    company_code: "PRL",
    cost_center_default: "52221",
    loss_tolerance_pct: "0.5",
    ref1_label: "15 °C",
    ref1_temp_c: "15",
    ref2_label: "60 °F",
    ref2_temp_c: "15.5556",
    ref3_label: "85 °F",
    ref3_temp_c: "29.4444",
    primary_ref: "v60",
    shift_codes: "A,B,C,G",
    approval_required_above_pct: "0.5",
    transfer_tolerance_pct: "0.5",
    transfer_pairing_required: "1",
  };
  for (const [key, value] of Object.entries(defaults)) putSetting(org.id, key, value);

  const deptIds = new Map<string, string>();
  for (const name of DEPARTMENTS) {
    const id = randomUUID();
    deptIds.set(name, id);
    run("INSERT INTO departments (id, org_id, code, name) VALUES (?,?,?,?)", id, org.id, name.slice(0, 4).toUpperCase(), name);
  }

  const materialIds = new Map<string, string>();
  for (const m of MATERIALS) {
    const id = randomUUID();
    materialIds.set(m.code, id);
    run(
      `INSERT INTO materials (id, org_id, code, name, kind, group_code, api_gravity, density15, base_uom, active)
       VALUES (?,?,?,?,?,?,?,?,?,1)`,
      id, org.id, m.code, m.name, m.kind, m.group, m.api, m.density, "L",
    );
  }

  const movementIds = new Map<string, string>();
  for (const m of MOVEMENT_TYPES) {
    const id = randomUUID();
    movementIds.set(m.code, id);
    run(
      `INSERT INTO movement_types (id, org_id, code, text, sub_type, direction, affects_stock, requires_approval, active)
       VALUES (?,?,?,?,?,?,1,?,1)`,
      id, org.id, m.code, m.text, m.sub, m.direction,
      m.approval ? 1 : 0,
    );
  }

  const counterpartyIds = new Map<string, string>();
  for (const c of COUNTERPARTIES) {
    const id = randomUUID();
    counterpartyIds.set(c.code, id);
    run(
      "INSERT INTO counterparties (id, org_id, code, name, kind, active) VALUES (?,?,?,?,?,1)",
      id, org.id, c.code, c.name, c.kind,
    );
  }

  const unitIds = new Map<string, string>();
  for (const u of UNITS) {
    const id = randomUUID();
    unitIds.set(u.code, id);
    run(
      `INSERT INTO units (id, org_id, plant_id, code, name, kind, capacity_l, product_group, roof_type,
        roof_landing_mm, cost_center, active) VALUES (?,?,?,?,?,?,?,?,?,?,?,1)`,
      id, org.id, plantId, u.code, u.name, u.kind, u.capacityL, u.group, u.roof, u.roofLandingMm, u.costCenter,
    );
    if (u.kind === "tank") {
      run(
        `INSERT INTO calibrations (id, unit_id, method, litres_per_mm, roof_displacement_l, effective_from, notes)
         VALUES (?,?,?,?,?,?,?)`,
        randomUUID(), id, "litres_per_mm", u.litresPerMm, u.roofDisplacementL, "2024-01-01",
        "Calibrated by PRL metrology; litres per mm from strapping certificate",
      );
    }
  }

  // A strapping table on one tank proves both calibration methods coexist.
  const kt53 = unitIds.get("KT53")!;
  const kt53Cal = one<{ id: string }>("SELECT id FROM calibrations WHERE unit_id = ?", kt53)!;
  run("UPDATE calibrations SET method = 'strapping', litres_per_mm = NULL WHERE id = ?", kt53Cal.id);
  const strap: Array<[number, number]> = [
    [0, 0], [500, 389_000], [1000, 776_500], [2000, 1_551_000], [3000, 2_324_000],
    [4000, 3_095_000], [5000, 3_864_000], [6000, 4_631_000], [7000, 5_395_000], [7750, 5_968_000],
  ];
  for (const [level, volume] of strap) {
    run(
      "INSERT INTO calibration_points (id, calibration_id, level_mm, volume_l) VALUES (?,?,?,?)",
      randomUUID(), kt53Cal.id, level, volume,
    );
  }

  const users: Array<{ email: string; name: string; role: string; dept: string }> =
    org.kind === "demo"
      ? [
          { email: "demo@prl.example", name: "Demo Visitor", role: "viewer", dept: "Operations" },
          { email: "demo.manager@prl.example", name: "Demo Terminal Manager", role: "manager", dept: "Operations" },
        ]
      : [
          { email: "admin@prl.example", name: "Abdul Moiz", role: "owner", dept: "Operations" },
          { email: "terminal.manager@prl.example", name: "Imran Sheikh", role: "manager", dept: "Operations" },
          { email: "shift.incharge@prl.example", name: "Naveed Ahmed", role: "supervisor", dept: "Oil Movement" },
          { email: "operator@prl.example", name: "Bilal Hussain", role: "operator", dept: "Oil Movement" },
          { email: "finance@prl.example", name: "Sana Malik", role: "viewer", dept: "Finance" },
        ];
  const password = org.kind === "demo" ? "demo-visitor-2026" : "prl-admin-2026";
  for (const u of users) {
    run(
      `INSERT INTO users (id, org_id, email, name, password_hash, role, department_id, plant_id, active, created_at)
       VALUES (?,?,?,?,?,?,?,?,1,?)`,
      randomUUID(), org.id, u.email, u.name, hashPassword(password), u.role,
      deptIds.get(u.dept) ?? null, plantId, now(),
    );
  }

  for (const [index, plate] of ["TKA-771", "TKA-772", "TKB-118"].entries()) {
    run(
      `INSERT INTO tankers (id, org_id, code, plate_no, capacity_l, compartments, carrier_id, active)
       VALUES (?,?,?,?,?,?,?,1)`,
      randomUUID(), org.id, `TR-${index + 1}`, plate, 45_000, 4, counterpartyIds.get("NLC") ?? null,
    );
  }

  if (!org.withHistory) return;
  seedHistory(org.id, plantId, unitIds, materialIds, movementIds, counterpartyIds);
}

interface HistoryPlan {
  unit: string;
  material: string;
  counterparty: string;
  density: number;
  startMm: number;
  stepMm: number[];
  movement: string[];
}

const HISTORY: HistoryPlan[] = [
  { unit: "KT52", material: "MURBAN", counterparty: "ADNOC", density: 834.7, startMm: 7744, stepMm: [-120, 380, -95, 260, -140, 410, -88, -70], movement: ["Z02", "Z01", "Z02", "Z01", "Z55", "Z01", "Z02", "Z55"] },
  { unit: "KT53", material: "ARAB-LIGHT", counterparty: "TOTAL", density: 858.2, startMm: 5120, stepMm: [300, -210, 180, -150, 240, -190, 160, -120], movement: ["Z01", "Z02", "Z01", "Z03", "Z01", "Z02", "Z01", "Z02"] },
  { unit: "KT54", material: "HSD", counterparty: "PSO", density: 845.2, startMm: 3900, stepMm: [-180, 240, -160, 210, -140, -95, 300, -170], movement: ["Z06", "Z01", "Z06", "Z01", "Z02", "Z55", "Z01", "Z06"] },
  { unit: "KT55", material: "JETA1", counterparty: "SHELL", density: 806.0, startMm: 2100, stepMm: [150, -120, 130, -110, -85, 160, -100, 90], movement: ["Z01", "Z06", "Z01", "Z06", "Z55", "Z01", "Z06", "Z01"] },
  { unit: "KT56", material: "FO", counterparty: "ATTOCK", density: 920.5, startMm: 1450, stepMm: [-70, 120, -60, 95, -55, -40, 110, -50], movement: ["Z06", "Z01", "Z06", "Z01", "Z55", "Z55", "Z01", "Z06"] },
];

interface UnitDbRow {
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

function seedHistory(
  orgId: string,
  plantId: string,
  unitIds: Map<string, string>,
  materialIds: Map<string, string>,
  movementIds: Map<string, string>,
  counterpartyIds: Map<string, string>,
): void {
  const shiftCodes = ["A", "B", "C"];
  let docSeq = 4900440000;
  const operator = one<{ id: string }>(
    "SELECT id FROM users WHERE org_id = ? AND role = 'operator'",
    orgId,
  ) ?? one<{ id: string }>("SELECT id FROM users WHERE org_id = ? ORDER BY role", orgId);
  const supervisor = one<{ id: string }>(
    "SELECT id FROM users WHERE org_id = ? AND role = 'supervisor'",
    orgId,
  );
  const actorId = operator?.id ?? supervisor?.id;
  if (!actorId) throw new Error("seed history needs at least one user");

  tx(() => {
    for (const plan of HISTORY) {
      const unitId = unitIds.get(plan.unit)!;
      const unit = one<UnitDbRow>("SELECT * FROM units WHERE id = ?", unitId)!;
      const { calibration } = loadCalibration(unitId);

      let levelMm = plan.startMm;
      let tempC = 34.5;
      for (let i = 0; i < plan.stepMm.length; i += 1) {
        const step = plan.stepMm[i]!;
        const movementCode = plan.movement[i]!;
        const before: Reading = {
          oilMm: levelMm,
          waterMm: plan.unit === "KT52" ? 375 : 0,
          tempC,
          density15: plan.density,
        };
        tempC = Math.round((tempC + (i % 2 === 0 ? -1.2 : 0.9)) * 10) / 10;
        const after: Reading = {
          oilMm: levelMm + step,
          waterMm: before.waterMm,
          tempC,
          density15: plan.density,
        };
        const computed = computeFor(orgId, unit, calibration, before, after);
        const businessDate = daysAgo(plan.stepMm.length - i, 5 + (i % 6));
        docSeq += 1;

        const loss = evaluateLoss({
          direction: movementDirection(orgId, movementIds.get(movementCode)!),
          netL: computed.netL,
          netMt: computed.netMt,
          bookedL: 0,
          beforeProductL: computed.beforeProductL,
          tolerancePct: 0.5,
        });
        const breach = loss.breach ? 1 : 0;
        const id = randomUUID();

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
          id, orgId, plantId, unitId, String(docSeq), String(businessDate.getUTCFullYear()), 1,
          businessDate.toISOString().slice(0, 10), shiftCodes[i % shiftCodes.length]!,
          movementIds.get(movementCode)!, "posted", actorId, supervisor?.id ?? null, 0,
          movementCode === "Z55" ? "In-house loss observed on shift dip" : null,
          before.oilMm, before.waterMm, before.tempC, before.density15,
          computed.beforeGrossL, computed.beforeWaterL, computed.beforeRoofL,
          computed.beforeProductL, computed.beforeUllageL,
          after.oilMm, after.waterMm, after.tempC, after.density15,
          computed.afterGrossL, computed.afterWaterL, computed.afterRoofL,
          computed.afterProductL, computed.afterUllageL,
          computed.netL, computed.netMt, computed.netBbl, computed.netLt, 0, computed.vcf,
          loss.lossL, loss.lossMt, loss.lossPct, 0.5, breach, null, actorId,
          businessDate.toISOString(), businessDate.toISOString(), actorId, 1, null,
        );

        run(
          `INSERT INTO dip_lines (id, dip_id, line_no, material_id, counterparty_id, volume_l, mt, bbl, lt, note)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
          randomUUID(), id, 1, materialIds.get(plan.material)!, counterpartyIds.get(plan.counterparty) ?? null,
          computed.netL, computed.netMt, computed.netBbl, computed.netLt, null,
        );

        levelMm += step;
      }
    }

    run(
      "INSERT INTO audit_log (id, org_id, at, actor_id, actor_name, action, entity, entity_id, detail) VALUES (?,?,?,?,?,?,?,?,?)",
      randomUUID(), orgId, now(), null, "system", "seed", "org", orgId,
      JSON.stringify({ tanks: HISTORY.length, references: referencesFor(orgId) }),
    );
  });
}

export function seedIfEmpty(): void {
  const existing = one<{ n: number }>("SELECT COUNT(*) AS n FROM orgs");
  if (existing && existing.n > 0) return;

  const live = randomUUID();
  const demo = randomUUID();

  tx(() => {
    run("INSERT INTO orgs (id, code, name, kind, created_at) VALUES (?,?,?,?,?)", live, "PRL", "Pakistan Refinery Limited", "live", now());
    run("INSERT INTO orgs (id, code, name, kind, created_at) VALUES (?,?,?,?,?)", demo, "PRL-DEMO", "PRL — Demo Plant", "demo", now());
  });

  seedOrg({ id: live, kind: "live", withHistory: false });
  seedOrg({ id: demo, kind: "demo", withHistory: true });

  console.log("seeded live and demo organisations");
}
