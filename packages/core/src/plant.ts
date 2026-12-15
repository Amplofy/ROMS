/**
 * Plant (refinery / processing) operations.
 *
 * Intake is a crude diet — a set of components with volumetric shares — which is
 * blended into a single charge. Blend properties are mass-weighted, because a
 * volumetric average of °API is wrong: the heavier component carries more mass per
 * barrel and therefore pulls the blend further than its share suggests.
 *
 * Yields are expressed as volume percentages of intake. Whatever the slate does not
 * account for is fuel and loss, so the run always closes.
 */

import { apiFromDensity15, density15FromApi } from "./hydrocarbon.js";
import { convertVolume } from "./units.js";

export interface CrudeComponent {
  crudeId: string;
  name: string;
  sharePct: number;
  api: number;
  sulphurPct: number;
  costPerBbl?: number;
}

export interface DietValidation {
  totalSharePct: number;
  valid: boolean;
  errors: string[];
}

export interface BlendProperties {
  api: number;
  density15KgM3: number;
  sulphurPct: number;
  costPerBbl: number | null;
}

export interface YieldSpec {
  productId: string;
  name: string;
  volumePct: number;
  density15KgM3?: number;
}

export interface PlantRunInput {
  intakeM3: number;
  intakeTempC?: number;
  components: CrudeComponent[];
  yields: YieldSpec[];
  fuelLossPct?: number;
}

export interface ProductYield {
  productId: string;
  name: string;
  volumePct: number;
  volume15M3: number;
  bbl: number;
  massKg: number;
}

export interface PlantRunResult {
  intakeM3: number;
  intakeBbl: number;
  intakeMassKg: number;
  diet: BlendProperties;
  products: ProductYield[];
  productVolumePct: number;
  fuelLossPct: number;
  fuelLossM3: number;
  fuelLossMassKg: number;
  massClosurePct: number;
  balanced: boolean;
  flags: string[];
}

export function validateDiet(components: CrudeComponent[]): DietValidation {
  const errors: string[] = [];
  if (components.length === 0) errors.push("a diet needs at least one component");

  const totalSharePct = components.reduce((sum, c) => sum + c.sharePct, 0);

  for (const c of components) {
    if (!Number.isFinite(c.sharePct)) errors.push(`${c.name}: share must be a number`);
    else if (c.sharePct < 0) errors.push(`${c.name}: share cannot be negative`);
    if (!Number.isFinite(c.api) || c.api <= 0 || c.api > 120) errors.push(`${c.name}: API gravity out of range`);
    if (!Number.isFinite(c.sulphurPct) || c.sulphurPct < 0) errors.push(`${c.name}: sulphur cannot be negative`);
  }

  if (components.length > 0 && Math.abs(totalSharePct - 100) > 0.001) {
    errors.push(`shares total ${totalSharePct.toFixed(3)}%, must total 100%`);
  }

  return { totalSharePct, valid: errors.length === 0, errors };
}

/** Mass-weighted blend properties. Volumes are at 15 °C. */
export function blendProperties(components: CrudeComponent[]): BlendProperties {
  if (components.length === 0) throw new Error("a diet needs at least one component");

  const rows = components.map((c) => {
    const density = density15FromApi(c.api);
    const mass = (c.sharePct / 100) * density;
    return { ...c, density, mass };
  });

  const totalMass = rows.reduce((sum, r) => sum + r.mass, 0);
  if (totalMass <= 0) throw new Error("diet has no mass: check the shares");

  const density15KgM3 = rows.reduce((sum, r) => sum + r.density * r.mass, 0) / totalMass;
  const sulphurPct = rows.reduce((sum, r) => sum + r.sulphurPct * r.mass, 0) / totalMass;

  const priced = rows.filter((r) => typeof r.costPerBbl === "number");
  const costPerBbl =
    priced.length === rows.length
      ? rows.reduce((sum, r) => sum + (r.costPerBbl ?? 0) * r.sharePct, 0) / 100
      : null;

  return { api: apiFromDensity15(density15KgM3), density15KgM3, sulphurPct, costPerBbl };
}

/**
 * Compute a plant run: intake, blend, product slate, fuel and loss, and whether the
 * mass balance closes.
 */
export function computePlantRun(input: PlantRunInput): PlantRunResult {
  if (!Number.isFinite(input.intakeM3) || input.intakeM3 <= 0) throw new Error("intake must be greater than zero");

  const dietCheck = validateDiet(input.components);
  if (!dietCheck.valid) throw new Error(`invalid crude diet: ${dietCheck.errors.join("; ")}`);

  const yieldsTotal = input.yields.reduce((sum, y) => sum + y.volumePct, 0);
  if (yieldsTotal > 100.000001) throw new Error(`yield slate totals ${yieldsTotal.toFixed(3)}%, cannot exceed 100%`);
  for (const y of input.yields) {
    if (y.volumePct < 0) throw new Error(`${y.name}: yield cannot be negative`);
  }

  const diet = blendProperties(input.components);
  const intakeMassKg = input.intakeM3 * diet.density15KgM3;

  const products: ProductYield[] = input.yields.map((y) => {
    const volume15M3 = (input.intakeM3 * y.volumePct) / 100;
    const density = y.density15KgM3 ?? diet.density15KgM3;
    return {
      productId: y.productId,
      name: y.name,
      volumePct: y.volumePct,
      volume15M3,
      bbl: convertVolume(volume15M3, "m3", "bbl"),
      massKg: volume15M3 * density,
    };
  });

  const productVolumePct = products.reduce((sum, p) => sum + p.volumePct, 0);
  const fuelLossPct = input.fuelLossPct ?? 100 - productVolumePct;
  if (fuelLossPct < -0.000001) throw new Error("fuel and loss cannot be negative: check the yield slate");

  const fuelLossM3 = (input.intakeM3 * fuelLossPct) / 100;
  const productMassKg = products.reduce((sum, p) => sum + p.massKg, 0);
  const fuelLossMassKg = intakeMassKg - productMassKg;
  const massClosurePct = intakeMassKg > 0 ? (productMassKg / intakeMassKg) * 100 : 0;

  const flags: string[] = [];
  if (fuelLossMassKg < 0) flags.push("product mass exceeds intake mass: yields are inconsistent with the diet");
  if (fuelLossPct > 8) flags.push(`fuel and loss ${fuelLossPct.toFixed(2)}% is high for a crude unit`);
  if (Math.abs(productVolumePct + fuelLossPct - 100) > 0.001) {
    flags.push("yield slate and fuel/loss do not sum to 100%");
  }

  return {
    intakeM3: input.intakeM3,
    intakeBbl: convertVolume(input.intakeM3, "m3", "bbl"),
    intakeMassKg,
    diet,
    products,
    productVolumePct,
    fuelLossPct,
    fuelLossM3,
    fuelLossMassKg,
    massClosurePct,
    balanced: Math.abs(productVolumePct + fuelLossPct - 100) <= 0.001 && fuelLossMassKg >= -0.001,
    flags,
  };
}

export interface Throughput {
  bblPerHour: number;
  bblPerDay: number;
  m3PerDay: number;
}

export function unitThroughput(intakeBbl: number, hours: number): Throughput {
  if (!Number.isFinite(intakeBbl) || intakeBbl < 0) throw new Error("intake must be a non-negative number");
  if (!Number.isFinite(hours) || hours <= 0) throw new Error("hours must be greater than zero");
  const bblPerHour = intakeBbl / hours;
  return {
    bblPerHour,
    bblPerDay: bblPerHour * 24,
    m3PerDay: convertVolume(bblPerHour * 24, "bbl", "m3"),
  };
}

/** Stock rollup for a plant: intake in, sales out, loss recognised, closing derived. */
export function plantStockRollup(input: {
  openingM3: number;
  intakeM3: number;
  salesM3: number;
  internalTransferM3?: number;
  closingM3: number;
}): { expectedClosingM3: number; lossM3: number; lossPct: number; closes: boolean } {
  const internal = input.internalTransferM3 ?? 0;
  const throughput = input.intakeM3 + input.salesM3;
  const expectedClosingM3 = input.openingM3 + input.intakeM3 - input.salesM3 - internal;
  const lossM3 = expectedClosingM3 - input.closingM3;
  return {
    expectedClosingM3,
    lossM3,
    lossPct: throughput > 0 ? (lossM3 / throughput) * 100 : 0,
    closes: Math.abs(lossM3) < 1e-9,
  };
}
