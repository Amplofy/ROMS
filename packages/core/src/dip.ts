/**
 * Dip document mathematics: one tank, a before reading and an after reading.
 *
 * Everything the SAP-style material document prints is derived here — calibrated
 * volumes, water, floating-roof deduction, VCF per reference base, volume and
 * mass in every unit, ullage — so the UI never computes a quantity itself and
 * the API, the report and the printed document cannot disagree.
 */

import { dipVolumes, type Calibration, type DipVolumes } from "./calibration.js";
import { ctl, densityAtTemp, vcfBetween } from "./hydrocarbon.js";
import { KG_PER_LONG_TON, L_PER_BBL, M3_PER_BBL } from "./units.js";

export interface ReferenceBase {
  readonly key: string;
  readonly label: string;
  readonly tempC: number;
}

export interface DipReading {
  readonly oilMm: number;
  readonly waterMm: number;
  readonly tempC: number;
  /** Density at 15 °C, kg/m³. */
  readonly density15: number;
}

export interface QuantitySet {
  readonly volumeL: number;
  readonly volumeM3: number;
  readonly bbl: number;
  readonly massKg: number;
  readonly mt: number;
  readonly lt: number;
  readonly density: number;
  readonly vcf: number;
}

export interface DipSide extends DipVolumes {
  readonly reading: DipReading;
  readonly quantities: Record<string, QuantitySet>;
}

export interface DipComputation {
  readonly before: DipSide;
  readonly after: DipSide;
  /** after − before, per reference base, plus the observed-temperature basis. */
  readonly net: Record<string, QuantitySet>;
  readonly netObserved: QuantitySet;
  /** Product volume change at the observed temperature of the after reading. */
  readonly netProductL: number;
  readonly grossChangeL: number;
  readonly waterChangeL: number;
}

export interface DipInput {
  readonly calibration: Calibration;
  readonly capacityL: number;
  readonly before: DipReading;
  readonly after: DipReading;
  readonly references: readonly ReferenceBase[];
}

function quantitiesFor(
  volumeL: number,
  density15: number,
  tempObsC: number,
  ref: { key: string; tempC: number },
): QuantitySet {
  const vcf = ref.tempC === tempObsC ? 1 : vcfBetween(density15, tempObsC, ref.tempC);
  const volumeAtRef = volumeL * vcf;
  const density = densityAtTemp(density15, ref.tempC);
  const massKg = (volumeAtRef / 1000) * density;
  return {
    volumeL: volumeAtRef,
    volumeM3: volumeAtRef / 1000,
    bbl: volumeAtRef / L_PER_BBL,
    massKg,
    mt: massKg / 1000,
    lt: massKg / KG_PER_LONG_TON,
    density,
    vcf,
  };
}

function side(reading: DipReading, input: DipInput): DipSide {
  const volumes = dipVolumes(input.calibration, reading, input.capacityL);
  const quantities: Record<string, QuantitySet> = {};
  for (const ref of input.references) {
    quantities[ref.key] = quantitiesFor(volumes.productL, reading.density15, reading.tempC, ref);
  }
  return { ...volumes, reading, quantities };
}

export function computeDip(input: DipInput): DipComputation {
  const before = side(input.before, input);
  const after = side(input.after, input);

  const net: Record<string, QuantitySet> = {};
  for (const ref of input.references) {
    const a = after.quantities[ref.key]!;
    const b = before.quantities[ref.key]!;
    net[ref.key] = {
      volumeL: a.volumeL - b.volumeL,
      volumeM3: a.volumeM3 - b.volumeM3,
      bbl: a.bbl - b.bbl,
      massKg: a.massKg - b.massKg,
      mt: a.mt - b.mt,
      lt: a.lt - b.lt,
      density: a.density,
      vcf: a.vcf,
    };
  }

  // Net at the after-reading temperature: the volume that physically moved.
  const netObserved = observedQuantity(
    after.productL - before.productL,
    after.reading.density15,
    after.reading.tempC,
  );

  return {
    before,
    after,
    net,
    netObserved,
    netProductL: after.productL - before.productL,
    grossChangeL: after.grossL - before.grossL,
    waterChangeL: after.waterL - before.waterL,
  };
}

/**
 * Net product volume at the observed temperature of the after reading, plus the
 * per-reference quantities. Kept separate from `computeDip` so callers can ask
 * for a single basis without building the whole document.
 */
export function observedQuantity(
  volumeL: number,
  density15: number,
  tempC: number,
): QuantitySet {
  const massKg = (volumeL / 1000) * densityAtTemp(density15, tempC);
  return {
    volumeL,
    volumeM3: volumeL / 1000,
    bbl: volumeL / L_PER_BBL,
    massKg,
    mt: massKg / 1000,
    lt: massKg / KG_PER_LONG_TON,
    density: densityAtTemp(density15, tempC),
    vcf: 1,
  };
}

export { ctl, M3_PER_BBL };
