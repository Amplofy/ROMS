/**
 * Loss and gain accounting.
 *
 * A period is closed by measuring four things — opening stock, receipts, issues and
 * closing stock — and the difference between what the book expects and what the
 * gauge reads is the total loss (positive) or gain (negative).
 *
 * The cause breakdown is *evidence*, not arithmetic: gauges, voyage reports, meter
 * tickets and lab results each contribute a measured component. The engine's job is
 * to reconcile those components against the measured total and expose whatever is
 * left unexplained, rather than to hide it in a plug figure.
 */

export type LossCause = "evaporative" | "ocean" | "pumping" | "shrinkage" | "unaccounted";

export interface StockEvidence {
  openingM3: number;
  receiptsM3: number;
  issuesM3: number;
  closingM3: number;
}

export interface LossCauses {
  /** Standing and breathing losses from storage. */
  evaporativeM3: number;
  /** In-transit loss on waterborne cargo. */
  oceanM3: number;
  /** Linefill, meter tolerance and transfer loss. */
  pumpingM3: number;
  /** Temperature / BS&W shrinkage recognised at the point of measurement. */
  shrinkageM3: number;
}

export interface LossLine {
  cause: LossCause;
  label: string;
  volumeM3: number;
  pctOfLoss: number;
  pctOfThroughput: number;
}

export interface LossReport {
  throughputM3: number;
  expectedClosingM3: number;
  totalLossM3: number;
  totalLossPct: number;
  accountedM3: number;
  unaccountedM3: number;
  unaccountedPct: number;
  lines: LossLine[];
  withinTolerance: boolean;
  tolerancePct: number;
  lossPerDayM3: number | null;
  flags: string[];
}

const LABELS: Record<LossCause, string> = {
  evaporative: "Evaporative (standing / breathing)",
  ocean: "Ocean (in-transit)",
  pumping: "Pumping / transfer / linefill",
  shrinkage: "Shrinkage (temperature, BS&W)",
  unaccounted: "Unaccounted",
};

function finite(name: string, value: number): number {
  if (!Number.isFinite(value)) throw new Error(`${name} must be a finite number`);
  return value;
}

function nonNegative(name: string, value: number): number {
  finite(name, value);
  if (value < 0) throw new Error(`${name} cannot be negative`);
  return value;
}

/**
 * Reconcile a period. `totalLossM3` is signed: positive is a loss, negative a gain.
 * Unaccounted is derived, so the breakdown always sums to the measured total.
 */
export function reconcileLoss(
  evidence: StockEvidence,
  causes: LossCauses,
  tolerancePct = 0.5,
  periodDays?: number,
): LossReport {
  const opening = nonNegative("openingM3", evidence.openingM3);
  const receipts = nonNegative("receiptsM3", evidence.receiptsM3);
  const issues = nonNegative("issuesM3", evidence.issuesM3);
  const closing = nonNegative("closingM3", evidence.closingM3);

  const evaporative = nonNegative("evaporativeM3", causes.evaporativeM3);
  const ocean = nonNegative("oceanM3", causes.oceanM3);
  const pumping = nonNegative("pumpingM3", causes.pumpingM3);
  const shrinkage = nonNegative("shrinkageM3", causes.shrinkageM3);

  const throughput = receipts + issues;
  const expectedClosing = opening + receipts - issues;
  const totalLoss = expectedClosing - closing;
  const accounted = evaporative + ocean + pumping + shrinkage;
  const unaccounted = totalLoss - accounted;

  const totalLossPct = throughput > 0 ? (totalLoss / throughput) * 100 : 0;
  const unaccountedPct = throughput > 0 ? (unaccounted / throughput) * 100 : 0;

  const lines: LossLine[] = (["evaporative", "ocean", "pumping", "shrinkage", "unaccounted"] as LossCause[]).map((cause) => {
    const volumeM3 =
      cause === "evaporative"
        ? evaporative
        : cause === "ocean"
          ? ocean
          : cause === "pumping"
            ? pumping
            : cause === "shrinkage"
              ? shrinkage
              : unaccounted;
    return {
      cause,
      label: LABELS[cause],
      volumeM3,
      pctOfLoss: totalLoss !== 0 ? (volumeM3 / totalLoss) * 100 : 0,
      pctOfThroughput: throughput > 0 ? (volumeM3 / throughput) * 100 : 0,
    };
  });

  const flags: string[] = [];
  if (totalLoss < 0) flags.push("net gain: closing stock exceeds book");
  if (unaccounted > accounted) flags.push("unaccounted volume exceeds explained causes");
  if (unaccounted < 0) flags.push("explained causes exceed the measured loss");
  if (Math.abs(totalLossPct) > tolerancePct) flags.push(`loss ${totalLossPct.toFixed(3)}% outside ±${tolerancePct}% tolerance`);
  if (throughput === 0 && totalLoss !== 0) flags.push("movement without throughput: stock changed with no receipts or issues");

  return {
    throughputM3: throughput,
    expectedClosingM3: expectedClosing,
    totalLossM3: totalLoss,
    totalLossPct,
    accountedM3: accounted,
    unaccountedM3: unaccounted,
    unaccountedPct,
    lines,
    withinTolerance: Math.abs(totalLossPct) <= tolerancePct,
    tolerancePct,
    lossPerDayM3: periodDays && periodDays > 0 ? totalLoss / periodDays : null,
    flags,
  };
}

/**
 * Split a known total loss across causes by weight, when only the total is measured.
 * The rounding residue goes to the largest weight so the parts sum exactly to the total.
 */
export function allocateLoss(totalLossM3: number, weights: Record<string, number>): Record<string, number> {
  finite("totalLossM3", totalLossM3);
  const entries = Object.entries(weights);
  if (entries.length === 0) throw new Error("at least one weight is required");
  for (const [key, weight] of entries) {
    finite(`weight ${key}`, weight);
    if (weight < 0) throw new Error(`weight ${key} cannot be negative`);
  }
  const totalWeight = entries.reduce((sum, [, w]) => sum + w, 0);
  if (totalWeight <= 0) throw new Error("weights must sum to a positive value");

  const result: Record<string, number> = {};
  let allocated = 0;
  for (const [key, weight] of entries) {
    const share = (totalLossM3 * weight) / totalWeight;
    result[key] = share;
    allocated += share;
  }

  const largest = entries.reduce((best, current) => (current[1] > best[1] ? current : best), entries[0]!)[0];
  result[largest] = result[largest]! + (totalLossM3 - allocated);
  return result;
}

/** Annualise a periodic loss rate for reporting. */
export function annualisedLossPct(totalLossM3: number, throughputM3: number, periodDays: number): number {
  if (throughputM3 <= 0 || periodDays <= 0) return 0;
  return (totalLossM3 / throughputM3) * (365 / periodDays) * 100;
}
