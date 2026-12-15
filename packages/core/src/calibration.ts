/**
 * Tank calibration: dip (level, mm) → calibrated volume (L).
 *
 * Two methods are supported because both are in daily use in refineries:
 *   - litres per mm (uniform shell), optionally with a per-band table
 *   - strapping table (level/volume pairs), linearly interpolated between points
 *
 * A floating roof displaces product: the roof volume is deducted from the
 * calibrated volume whenever the level is above the roof landing level.
 */

export interface CalibrationPoint {
  readonly levelMm: number;
  readonly volumeL: number;
}

export type CalibrationMethod = "litres_per_mm" | "strapping";

export interface Calibration {
  readonly method: CalibrationMethod;
  readonly litresPerMm?: number;
  readonly points?: readonly CalibrationPoint[];
  /** Product volume displaced by the floating roof, litres. */
  readonly floatingRoofL?: number;
  /** Level below which the roof rests on its legs and displaces nothing. */
  readonly roofLandingMm?: number;
}

export class CalibrationError extends Error {}

function sortedPoints(cal: Calibration): readonly CalibrationPoint[] {
  const points = cal.points ?? [];
  if (points.length < 2) throw new CalibrationError("strapping table needs at least two points");
  return [...points].sort((a, b) => a.levelMm - b.levelMm);
}

/** Calibrated (gross) volume in litres at a dip of `levelMm`. */
export function volumeAtLevel(cal: Calibration, levelMm: number): number {
  if (!Number.isFinite(levelMm) || levelMm < 0) {
    throw new CalibrationError("dip must be a non-negative number of millimetres");
  }
  if (cal.method === "litres_per_mm") {
    if (!cal.litresPerMm || cal.litresPerMm <= 0) {
      throw new CalibrationError("litres per mm must be greater than zero");
    }
    return levelMm * cal.litresPerMm;
  }

  const points = sortedPoints(cal);
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (levelMm <= first.levelMm) return (levelMm / first.levelMm) * first.volumeL;
  if (levelMm >= last.levelMm) {
    const prev = points[points.length - 2]!;
    const slope = (last.volumeL - prev.volumeL) / (last.levelMm - prev.levelMm);
    return last.volumeL + (levelMm - last.levelMm) * slope;
  }
  for (let i = 1; i < points.length; i += 1) {
    const hi = points[i]!;
    if (levelMm <= hi.levelMm) {
      const lo = points[i - 1]!;
      const span = hi.levelMm - lo.levelMm;
      const ratio = span === 0 ? 0 : (levelMm - lo.levelMm) / span;
      return lo.volumeL + ratio * (hi.volumeL - lo.volumeL);
    }
  }
  return last.volumeL;
}

/** Inverse of `volumeAtLevel`, used to project a level from a booked volume. */
export function levelForVolume(cal: Calibration, volumeL: number): number {
  if (volumeL <= 0) return 0;
  if (cal.method === "litres_per_mm") {
    if (!cal.litresPerMm || cal.litresPerMm <= 0) throw new CalibrationError("litres per mm must be greater than zero");
    return volumeL / cal.litresPerMm;
  }
  const points = sortedPoints(cal);
  const last = points[points.length - 1]!;
  if (volumeL >= last.volumeL) {
    const prev = points[points.length - 2]!;
    const slope = (last.volumeL - prev.volumeL) / (last.levelMm - prev.levelMm);
    return last.levelMm + (volumeL - last.volumeL) / slope;
  }
  for (let i = 1; i < points.length; i += 1) {
    const hi = points[i]!;
    if (volumeL <= hi.volumeL) {
      const lo = points[i - 1]!;
      const span = hi.volumeL - lo.volumeL;
      const ratio = span === 0 ? 0 : (volumeL - lo.volumeL) / span;
      return lo.levelMm + ratio * (hi.levelMm - lo.levelMm);
    }
  }
  return last.levelMm;
}

/** Roof displacement that applies at this dip. */
export function roofDisplacement(cal: Calibration, levelMm: number): number {
  const roof = cal.floatingRoofL ?? 0;
  if (roof <= 0) return 0;
  const landing = cal.roofLandingMm ?? 0;
  return levelMm > landing ? roof : 0;
}

export interface DipVolumes {
  readonly grossL: number;
  readonly waterL: number;
  readonly roofL: number;
  /** Gross minus water minus floating-roof displacement: the product that is in the tank. */
  readonly productL: number;
  readonly ullageL: number;
  readonly fillPct: number;
}

export function dipVolumes(
  cal: Calibration,
  reading: { oilMm: number; waterMm: number },
  capacityL: number,
): DipVolumes {
  const grossL = volumeAtLevel(cal, reading.oilMm);
  const waterL = reading.waterMm > 0 ? volumeAtLevel(cal, reading.waterMm) : 0;
  const roofL = roofDisplacement(cal, reading.oilMm);
  const productL = Math.max(0, grossL - waterL - roofL);
  return {
    grossL,
    waterL,
    roofL,
    productL,
    ullageL: Math.max(0, capacityL - grossL),
    fillPct: capacityL > 0 ? (grossL / capacityL) * 100 : 0,
  };
}
