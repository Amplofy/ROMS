/**
 * Hydrocarbon quantity conversions: relative density (SG 60/60 °F), API gravity,
 * density at 15 °C, and volume correction to 15 °C.
 *
 * Implements the generalized-products correction of
 *   API MPMS Chapter 11.1 (2004) / ASTM D1250-04, Table 54B (CTL, volume at 15 °C)
 * using the thermal expansion model
 *
 *   α15 = (K0 + K1 · ρ15) / ρ15²            [1/°C], ρ15 in kg/m³
 *   CTL = exp(−α15 · ΔT · (1 + 0.8 · α15 · ΔT)),  ΔT = t_obs − 15 °C
 *
 * Pressure correction (CPL) and the lubricating-oil / special-product tables
 * (54A/54D) are out of scope here; see README roadmap.
 */

export const REF_TEMP_C = 15;
/** Relative density 60/60 °F → density at 15 °C. 999.016 kg/m³ = density of pure water at 15 °C. */
export const KG_PER_M3_PER_SG60 = 999.016;

const API_RATIO = 141.5;
const API_OFFSET = 131.5;

/** Relative density (SG 60/60 °F) from API gravity. */
export function sg60FromApi(api: number): number {
  return API_RATIO / (api + API_OFFSET);
}

/** API gravity from relative density (SG 60/60 °F). */
export function apiFromSg60(sg60: number): number {
  return API_RATIO / sg60 - API_OFFSET;
}

export function density15FromSg60(sg60: number): number {
  return sg60 * KG_PER_M3_PER_SG60;
}

export function sg60FromDensity15(density15: number): number {
  return density15 / KG_PER_M3_PER_SG60;
}

export function density15FromApi(api: number): number {
  return density15FromSg60(sg60FromApi(api));
}

export function apiFromDensity15(density15: number): number {
  return apiFromSg60(sg60FromDensity15(density15));
}

interface Band {
  readonly min: number;
  readonly max: number;
  readonly k0: number;
  readonly k1: number;
}

/** Table 54B coefficient bands, kg/m³ at 15 °C. */
const BANDS: readonly Band[] = [
  { min: 653.5, max: 770.3, k0: 346.4228, k1: 0.4388 },
  { min: 770.3, max: 787.9, k0: 2680.3206, k1: 0.00336312 },
  { min: 787.9, max: 838.7, k0: 594.5418, k1: 0 },
  { min: 838.7, max: 1163.5, k0: 186.9696, k1: 0.4862 },
];

export const DENSITY15_RANGE = { min: 653.5, max: 1163.5 } as const;

/** Cubic thermal expansion coefficient at 15 °C, 1/°C. */
export function alpha15(density15: number): number {
  const band = BANDS.find((b) => density15 >= b.min && density15 <= b.max);
  if (!band) {
    throw new RangeError(
      `density15 ${density15} kg/m3 outside supported range ${DENSITY15_RANGE.min}-${DENSITY15_RANGE.max}`,
    );
  }
  return (band.k0 + band.k1 * density15) / (density15 * density15);
}

/** Volume correction factor to 15 °C (CTL). V15 = V_obs · CTL. */
export function ctl(density15: number, tempC: number): number {
  const dt = tempC - REF_TEMP_C;
  if (dt === 0) return 1;
  const a = alpha15(density15);
  return Math.exp(-a * dt * (1 + 0.8 * a * dt));
}

export interface StandardVolume {
  /** Volume corrected to 15 °C, same unit as input. */
  readonly volume15: number;
  readonly ctl: number;
}

export function toVolume15(volume: number, tempC: number, density15: number): StandardVolume {
  const factor = ctl(density15, tempC);
  return { volume15: volume * factor, ctl: factor };
}

/** Mass in kg for an observed volume at tempC with density15 in kg/m³ (volume in m³). */
export function massKg(volumeM3: number, tempC: number, density15: number): number {
  return toVolume15(volumeM3, tempC, density15).volume15 * density15;
}

/** Density at an arbitrary temperature, kg/m³. ρT = ρ15 · CTL. */
export function densityAtTemp(density15: number, tempC: number): number {
  return density15 * ctl(density15, tempC);
}

/**
 * Recover density at 15 °C from a density measured at another temperature.
 * CTL depends on ρ15, so this solves the fixed point ρ15 = ρ_obs / CTL(ρ15, T).
 */
export function density15FromObserved(densityObs: number, tempC: number, tol = 1e-9, maxIter = 100): number {
  let d15 = densityObs;
  for (let i = 0; i < maxIter; i++) {
    const next = densityObs / ctl(d15, tempC);
    if (Math.abs(next - d15) < tol) return next;
    d15 = next;
  }
  throw new Error(`density15FromObserved did not converge after ${maxIter} iterations`);
}

/**
 * Volume correction between two arbitrary temperatures.
 * V_to = V_from · CTL(from→15) / CTL(to→15).
 *
 * Reference bases other than 15 °C (60 °F and 85 °F are both used in refinery
 * dip registers) go through the same expansion model rather than a separate table.
 */
export function vcfBetween(density15: number, tempFromC: number, tempToC: number): number {
  if (tempFromC === tempToC) return 1;
  return ctl(density15, tempFromC) / ctl(density15, tempToC);
}

/** Volume at a reference temperature. */
export function volumeAtTemp(volume: number, density15: number, tempObsC: number, tempRefC: number): number {
  return volume * vcfBetween(density15, tempObsC, tempRefC);
}
