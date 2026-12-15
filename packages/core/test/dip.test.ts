import { describe, expect, it } from "vitest";
import { computeDip } from "../src/dip.js";
import { rebalance, canLock, type SplitLine } from "../src/allocation.js";

const references = [
  { key: "v15", label: "15 °C", tempC: 15 },
  { key: "v60", label: "60 °F", tempC: 15.5556 },
  { key: "v85", label: "85 °F", tempC: 29.4444 },
];

const input = {
  calibration: { method: "litres_per_mm" as const, litresPerMm: 1000 },
  capacityL: 9_000_000,
  before: { oilMm: 7744, waterMm: 375, tempC: 33.5, density15: 806 },
  after: { oilMm: 7738, waterMm: 375, tempC: 32.9, density15: 806 },
  references,
};

describe("computeDip", () => {
  it("nets the after reading against the before reading", () => {
    const result = computeDip(input);
    expect(result.before.grossL).toBeCloseTo(7_744_000, 3);
    expect(result.after.grossL).toBeCloseTo(7_738_000, 3);
    expect(result.grossChangeL).toBeCloseTo(-6_000, 3);
    expect(result.waterChangeL).toBeCloseTo(0, 6);
    expect(result.netProductL).toBeCloseTo(-6_000, 3);
  });

  it("expands the volume as the reference temperature rises", () => {
    const result = computeDip(input);
    const v60 = result.after.quantities.v60!.volumeL;
    const v85 = result.after.quantities.v85!.volumeL;
    expect(v85).toBeGreaterThan(v60);
  });

  it("keeps mass consistent between reference bases", () => {
    const result = computeDip(input);
    const a = result.after.quantities;
    const mass60 = a.v60!.massKg;
    const mass85 = a.v85!.massKg;
    expect(mass60).toBeCloseTo(mass85, 0);
  });

  it("derives mass from volume and density at the same base", () => {
    const result = computeDip(input);
    const q = result.after.quantities.v15!;
    expect(q.mt).toBeCloseTo((q.volumeL / 1000) * q.density / 1000, 6);
    expect(q.lt).toBeCloseTo(q.massKg / 1016.0469088, 6);
    expect(q.bbl).toBeCloseTo(q.volumeL / 158.987294928, 6);
  });

  it("reports a loss as a negative net", () => {
    const result = computeDip(input);
    expect(result.net.v15!.volumeL).toBeLessThan(0);
    expect(result.net.v15!.mt).toBeLessThan(0);
  });
});

const line = (id: string, volumeL: number, locked = false): SplitLine => ({ id, volumeL, locked });

describe("rebalance", () => {
  it("gives the whole movement to a single line", () => {
    const result = rebalance([line("a", 0)], 5_000);
    expect(result.lines[0]!.volumeL).toBe(5_000);
    expect(result.ok).toBe(true);
  });

  it("puts the remainder on the other line when there are two", () => {
    const result = rebalance([line("a", 1_000), line("b", 0)], 5_000, "a");
    expect(result.lines[0]!.volumeL).toBe(1_000);
    expect(result.lines[1]!.volumeL).toBe(4_000);
    expect(result.remainderL).toBe(0);
  });

  it("keeps locked lines and shares the rest", () => {
    const result = rebalance([line("a", 1_000, true), line("b", 2_000), line("c", 2_000)], 10_000);
    expect(result.lines[0]!.volumeL).toBe(1_000);
    expect(result.lines[1]!.volumeL).toBe(4_500);
    expect(result.lines[2]!.volumeL).toBe(4_500);
    expect(result.ok).toBe(true);
  });

  it("refuses to lock the last editable line", () => {
    expect(canLock([line("a", 1, true), line("b", 1)])).toBe(false);
    expect(canLock([line("a", 1), line("b", 1), line("c", 1)])).toBe(true);
  });
});
