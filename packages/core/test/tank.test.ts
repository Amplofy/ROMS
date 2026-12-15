import { describe, expect, it } from "vitest";
import { density15FromApi } from "../src/hydrocarbon.js";
import { levelFromVolume, reconcileTank, tankSpec, tankStock, volumeFromLevel } from "../src/tank.js";

const SPEC = tankSpec("TANK-101", [
  { levelMm: 0, volumeM3: 0 },
  { levelMm: 1000, volumeM3: 100 },
  { levelMm: 2000, volumeM3: 210 },
  { levelMm: 3000, volumeM3: 330 },
]);

const DIESEL = density15FromApi(36.4);

describe("strapping tables", () => {
  it("interpolates level to volume", () => {
    expect(volumeFromLevel(SPEC, 0)).toBe(0);
    expect(volumeFromLevel(SPEC, 500)).toBeCloseTo(50, 9);
    expect(volumeFromLevel(SPEC, 1500)).toBeCloseTo(155, 9);
    expect(volumeFromLevel(SPEC, 3000)).toBeCloseTo(330, 9);
  });

  it("inverts volume to level", () => {
    expect(levelFromVolume(SPEC, 50)).toBeCloseTo(500, 9);
    expect(levelFromVolume(SPEC, 155)).toBeCloseTo(1500, 9);
  });

  it("round-trips level and volume", () => {
    for (const level of [0, 123, 999, 1000, 1777, 2999]) {
      expect(levelFromVolume(SPEC, volumeFromLevel(SPEC, level))).toBeCloseTo(level, 6);
    }
  });

  it("rejects readings outside the table", () => {
    expect(() => volumeFromLevel(SPEC, 3001)).toThrow(RangeError);
    expect(() => levelFromVolume(SPEC, 331)).toThrow(RangeError);
    expect(() => volumeFromLevel(SPEC, -1)).toThrow(RangeError);
  });

  it("rejects malformed strapping tables", () => {
    expect(() => tankSpec("X", [{ levelMm: 0, volumeM3: 0 }])).toThrow(/two points/);
    expect(() =>
      tankSpec("X", [
        { levelMm: 1000, volumeM3: 10 },
        { levelMm: 500, volumeM3: 20 },
      ]),
    ).toThrow(/ascending/);
  });
});

describe("gauge to stock", () => {
  it("subtracts free water before correcting to 15 °C", () => {
    const stock = tankStock(SPEC, { levelMm: 2000, freeWaterMm: 200, tempC: 30, density15KgM3: DIESEL });

    expect(stock.grossObservedM3).toBeCloseTo(210, 9);
    expect(stock.freeWaterM3).toBeCloseTo(20, 9);
    expect(stock.productObservedM3).toBeCloseTo(190, 9);
    expect(stock.ctl).toBeLessThan(1);
    expect(stock.volume15M3).toBeCloseTo(190 * stock.ctl, 9);
    expect(stock.massKg).toBeCloseTo(stock.volume15M3 * DIESEL, 6);
  });

  it("equals the observed volume at the reference temperature", () => {
    const stock = tankStock(SPEC, { levelMm: 1000, tempC: 15, density15KgM3: DIESEL });
    expect(stock.volume15M3).toBeCloseTo(100, 9);
    expect(stock.ctl).toBe(1);
  });

  it("rejects water above the product level", () => {
    expect(() => tankStock(SPEC, { levelMm: 1000, freeWaterMm: 1500, tempC: 20, density15KgM3: DIESEL })).toThrow(
      /free water/,
    );
  });
});

describe("period reconciliation", () => {
  it("computes variance against book", () => {
    const rec = reconcileTank({ openingBookM3: 100, receiptsM3: 50, issuesM3: 20, physicalM3: 129.5 });
    expect(rec.expectedClosingM3).toBeCloseTo(130, 9);
    expect(rec.varianceM3).toBeCloseTo(-0.5, 9);
    expect(rec.variancePct).toBeCloseTo(-0.3846, 4);
    expect(rec.withinTolerance).toBe(true);
  });

  it("flags variance outside tolerance", () => {
    const rec = reconcileTank({ openingBookM3: 100, receiptsM3: 50, issuesM3: 20, physicalM3: 129.5 }, 0.1);
    expect(rec.withinTolerance).toBe(false);
  });

  it("treats an empty tank as zero variance", () => {
    const rec = reconcileTank({ openingBookM3: 0, receiptsM3: 0, issuesM3: 0, physicalM3: 0 });
    expect(rec.variancePct).toBe(0);
    expect(rec.withinTolerance).toBe(true);
  });

  it("reports unbooked physical stock as a full variance, not a clean one", () => {
    const rec = reconcileTank({ openingBookM3: 0, receiptsM3: 0, issuesM3: 0, physicalM3: 15_000 });
    expect(rec.varianceM3).toBe(15_000);
    expect(rec.variancePct).toBe(100);
    expect(rec.withinTolerance).toBe(false);
  });
});
