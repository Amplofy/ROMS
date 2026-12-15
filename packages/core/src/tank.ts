/**
 * Tank inventory: strapping tables, gauge → stock, and period reconciliation.
 *
 * A tank is a location like any other; this module converts what a gauge says
 * (level, free water, temperature, density) into the quantities the ledger
 * posts, and computes book-versus-physical variance for a period.
 */

import { ctl } from "./hydrocarbon.js";

export interface StrapPoint {
  readonly levelMm: number;
  readonly volumeM3: number;
}

export interface TankSpec {
  readonly id: string;
  readonly strapping: readonly StrapPoint[];
}

export function tankSpec(id: string, strapping: readonly StrapPoint[]): TankSpec {
  if (strapping.length < 2) throw new Error("strapping table needs at least two points");
  if (strapping[0]!.levelMm < 0) throw new Error("strapping levels must be non-negative");
  for (let i = 1; i < strapping.length; i++) {
    const prev = strapping[i - 1]!;
    const cur = strapping[i]!;
    if (cur.levelMm <= prev.levelMm) throw new Error("strapping levels must be strictly ascending");
    if (cur.volumeM3 < prev.volumeM3) throw new Error("strapping volumes must be non-decreasing");
  }
  return { id, strapping };
}

function maxLevel(spec: TankSpec): number {
  return spec.strapping[spec.strapping.length - 1]!.levelMm;
}

export function volumeFromLevel(spec: TankSpec, levelMm: number): number {
  if (!Number.isFinite(levelMm) || levelMm < 0) throw new RangeError(`invalid level ${levelMm} mm`);
  const points = spec.strapping;
  const first = points[0]!;
  const last = points[points.length - 1]!;

  if (levelMm > last.levelMm) {
    throw new RangeError(`level ${levelMm} mm exceeds strapping table max ${last.levelMm} mm`);
  }
  if (levelMm <= first.levelMm) {
    return first.levelMm === 0 ? first.volumeM3 : (levelMm / first.levelMm) * first.volumeM3;
  }

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (levelMm <= b.levelMm) {
      const t = (levelMm - a.levelMm) / (b.levelMm - a.levelMm);
      return a.volumeM3 + t * (b.volumeM3 - a.volumeM3);
    }
  }
  throw new Error("unreachable: level within table but not bracketed");
}

export function levelFromVolume(spec: TankSpec, volumeM3: number): number {
  const points = spec.strapping;
  const last = points[points.length - 1]!;
  if (!Number.isFinite(volumeM3) || volumeM3 < 0) throw new RangeError(`invalid volume ${volumeM3} m3`);
  if (volumeM3 > last.volumeM3) {
    throw new RangeError(`volume ${volumeM3} m3 exceeds tank capacity ${last.volumeM3} m3`);
  }

  const first = points[0]!;
  if (volumeM3 <= first.volumeM3) {
    return first.volumeM3 === 0 ? 0 : (volumeM3 / first.volumeM3) * first.levelMm;
  }

  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (volumeM3 <= b.volumeM3) {
      const t = (volumeM3 - a.volumeM3) / (b.volumeM3 - a.volumeM3);
      return a.levelMm + t * (b.levelMm - a.levelMm);
    }
  }
  throw new Error("unreachable: volume within table but not bracketed");
}

export interface TankGauge {
  /** Total product level including any free water, mm. */
  readonly levelMm: number;
  /** Free water interface level, mm. */
  readonly freeWaterMm?: number;
  readonly tempC: number;
  readonly density15KgM3: number;
}

export interface TankStock {
  readonly grossObservedM3: number;
  readonly freeWaterM3: number;
  readonly productObservedM3: number;
  readonly volume15M3: number;
  readonly massKg: number;
  readonly ctl: number;
}

export function tankStock(spec: TankSpec, gauge: TankGauge): TankStock {
  const gross = volumeFromLevel(spec, gauge.levelMm);
  const water = gauge.freeWaterMm === undefined ? 0 : volumeFromLevel(spec, gauge.freeWaterMm);
  if (water > gross) throw new Error("free water level cannot exceed total product level");

  const product = gross - water;
  const factor = ctl(gauge.density15KgM3, gauge.tempC);
  const volume15 = product * factor;

  return {
    grossObservedM3: gross,
    freeWaterM3: water,
    productObservedM3: product,
    volume15M3: volume15,
    massKg: volume15 * gauge.density15KgM3,
    ctl: factor,
  };
}

export interface TankPeriod {
  readonly openingBookM3: number;
  readonly receiptsM3: number;
  readonly issuesM3: number;
  readonly physicalM3: number;
}

export interface TankReconciliation {
  readonly expectedClosingM3: number;
  /** physical − expected. Negative means stock is short. */
  readonly varianceM3: number;
  readonly variancePct: number;
  readonly withinTolerance: boolean;
}

export function reconcileTank(period: TankPeriod, tolerancePct = 0.5): TankReconciliation {
  const expected = period.openingBookM3 + period.receiptsM3 - period.issuesM3;
  const variance = period.physicalM3 - expected;
  // Stock on hand with nothing on the books is a full-variance exception, not a
  // zero-variance one, so fall back to the physical volume as the reference.
  const reference = expected === 0 ? period.physicalM3 : expected;
  const variancePct = reference === 0 ? 0 : (variance / reference) * 100;
  return {
    expectedClosingM3: expected,
    varianceM3: variance,
    variancePct,
    withinTolerance: Math.abs(variancePct) <= tolerancePct,
  };
}

export { maxLevel };
