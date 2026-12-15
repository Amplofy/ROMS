import { describe, expect, it } from "vitest";
import { allocateLoss, annualisedLossPct, reconcileLoss } from "../src/losses.js";

const evidence = { openingM3: 40_000, receiptsM3: 12_000, issuesM3: 9_000, closingM3: 42_940 };

describe("reconcileLoss", () => {
  it("computes the total loss from the stock identity", () => {
    const report = reconcileLoss(evidence, { evaporativeM3: 20, oceanM3: 15, pumpingM3: 25, shrinkageM3: 0 }, 0.5);
    expect(report.expectedClosingM3).toBe(43_000);
    expect(report.totalLossM3).toBeCloseTo(60, 9);
    expect(report.throughputM3).toBe(21_000);
  });

  it("derives unaccounted so the breakdown sums exactly to the total", () => {
    const report = reconcileLoss(evidence, { evaporativeM3: 20, oceanM3: 15, pumpingM3: 25, shrinkageM3: 0 }, 0.5);
    const sum = report.lines.reduce((s, l) => s + l.volumeM3, 0);
    expect(sum).toBeCloseTo(report.totalLossM3, 9);
    expect(report.unaccountedM3).toBeCloseTo(0, 9);
    expect(report.accountedM3).toBe(60);
  });

  it("exposes a residual when causes do not explain the loss", () => {
    const report = reconcileLoss(evidence, { evaporativeM3: 10, oceanM3: 0, pumpingM3: 0, shrinkageM3: 0 }, 0.5);
    expect(report.unaccountedM3).toBeCloseTo(50, 9);
    expect(report.flags.some((f) => f.includes("unaccounted volume exceeds"))).toBe(true);
  });

  it("leaves a mostly explained loss unflagged", () => {
    const report = reconcileLoss(evidence, { evaporativeM3: 20, oceanM3: 15, pumpingM3: 20, shrinkageM3: 0 }, 0.5);
    expect(report.unaccountedM3).toBeCloseTo(5, 9);
    expect(report.flags.some((f) => f.includes("unaccounted volume exceeds"))).toBe(false);
  });

  it("treats a closing stock above book as a gain", () => {
    const report = reconcileLoss(
      { openingM3: 1_000, receiptsM3: 0, issuesM3: 0, closingM3: 1_010 },
      { evaporativeM3: 0, oceanM3: 0, pumpingM3: 0, shrinkageM3: 0 },
      0.5,
    );
    expect(report.totalLossM3).toBeCloseTo(-10, 9);
    expect(report.flags.some((f) => f.startsWith("net gain"))).toBe(true);
  });

  it("flags loss outside tolerance but reports the percentage either way", () => {
    const report = reconcileLoss(
      { openingM3: 0, receiptsM3: 1_000, issuesM3: 0, closingM3: 980 },
      { evaporativeM3: 0, oceanM3: 0, pumpingM3: 0, shrinkageM3: 0 },
      0.5,
    );
    expect(report.totalLossPct).toBeCloseTo(2, 9);
    expect(report.withinTolerance).toBe(false);
  });

  it("computes a per-day rate when the period is known", () => {
    const report = reconcileLoss(evidence, { evaporativeM3: 0, oceanM3: 0, pumpingM3: 0, shrinkageM3: 0 }, 0.5, 30);
    expect(report.lossPerDayM3).toBeCloseTo(2, 9);
  });

  it("rejects negative evidence", () => {
    expect(() =>
      reconcileLoss(
        { openingM3: -1, receiptsM3: 0, issuesM3: 0, closingM3: 0 },
        { evaporativeM3: 0, oceanM3: 0, pumpingM3: 0, shrinkageM3: 0 },
      ),
    ).toThrow(/cannot be negative/);
  });

  it("flags a stock change with no throughput", () => {
    const report = reconcileLoss(
      { openingM3: 500, receiptsM3: 0, issuesM3: 0, closingM3: 490 },
      { evaporativeM3: 0, oceanM3: 0, pumpingM3: 0, shrinkageM3: 0 },
      0.5,
    );
    expect(report.flags.some((f) => f.includes("no receipts or issues"))).toBe(true);
  });
});

describe("allocateLoss", () => {
  it("splits a total exactly across weighted causes", () => {
    const split = allocateLoss(100, { evaporative: 3, ocean: 1, pumping: 1 });
    expect(split.evaporative).toBeCloseTo(60, 9);
    expect(split.ocean).toBeCloseTo(20, 9);
    expect(split.pumping).toBeCloseTo(20, 9);
    expect(Object.values(split).reduce((a, b) => a + b, 0)).toBeCloseTo(100, 9);
  });

  it("keeps the sum exact with a repeating decimal", () => {
    const split = allocateLoss(1, { a: 1, b: 1, c: 1 });
    const sum = Object.values(split).reduce((x, y) => x + y, 0);
    expect(sum).toBe(1);
  });

  it("rejects empty or zero weights", () => {
    expect(() => allocateLoss(10, {})).toThrow(/at least one weight/);
    expect(() => allocateLoss(10, { a: 0 })).toThrow(/positive/);
  });
});

describe("annualisedLossPct", () => {
  it("scales a period rate to a year", () => {
    expect(annualisedLossPct(10, 1_000, 30)).toBeCloseTo((10 / 1_000) * (365 / 30) * 100, 9);
  });

  it("returns zero without throughput", () => {
    expect(annualisedLossPct(10, 0, 30)).toBe(0);
  });
});
