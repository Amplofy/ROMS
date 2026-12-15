/**
 * Unit of measure conversions.
 *
 * Factors are exact where the standard defines them exactly:
 *   1 US gallon = 231 in³ = 3.785411784 L
 *   1 bbl       = 42 US gal
 *   1 lb        = 0.45359237 kg
 *   1 long ton  = 2240 lb
 */

export type VolumeUnit = "L" | "m3" | "bbl" | "galUS";
export type MassUnit = "kg" | "t" | "lt" | "lb";

export const L_PER_GAL_US = 3.785411784;
export const L_PER_BBL = 42 * L_PER_GAL_US;
export const M3_PER_BBL = L_PER_BBL / 1000;
export const KG_PER_LB = 0.45359237;
export const KG_PER_LONG_TON = 2240 * KG_PER_LB;

const VOLUME_IN_L: Record<VolumeUnit, number> = {
  L: 1,
  m3: 1000,
  bbl: L_PER_BBL,
  galUS: L_PER_GAL_US,
};

const MASS_IN_KG: Record<MassUnit, number> = {
  kg: 1,
  t: 1000,
  lt: KG_PER_LONG_TON,
  lb: KG_PER_LB,
};

export function convertVolume(value: number, from: VolumeUnit, to: VolumeUnit): number {
  return (value * VOLUME_IN_L[from]) / VOLUME_IN_L[to];
}

export function convertMass(value: number, from: MassUnit, to: MassUnit): number {
  return (value * MASS_IN_KG[from]) / MASS_IN_KG[to];
}

export function fahrenheitToCelsius(f: number): number {
  return ((f - 32) * 5) / 9;
}

export function celsiusToFahrenheit(c: number): number {
  return (c * 9) / 5 + 32;
}

/** Litres → US barrels. */
export function litresToBbl(l: number): number {
  return l / L_PER_BBL;
}

/** Litres → US gallons. */
export function litresToGal(l: number): number {
  return l / L_PER_GAL_US;
}
