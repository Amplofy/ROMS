import { describe, expect, it } from "vitest";
import { dipVolumes, levelForVolume, volumeAtLevel } from "../src/calibration.js";

const uniform = { method: "litres_per_mm" as const, litresPerMm: 1000 };
const strapped = {
  method: "strapping" as const,
  points: [
    { levelMm: 0, volumeL: 0 },
    { levelMm: 1000, volumeL: 1_000_000 },
    { levelMm: 2000, volumeL: 2_050_000 },
  ],
};

describe("calibration", () => {
  it("converts a uniform shell dip to litres", () => {
    expect(volumeAtLevel(uniform, 7744)).toBeCloseTo(7_744_000, 6);
  });

  it("interpolates a strapping table between points", () => {
    expect(volumeAtLevel(strapped, 1500)).toBeCloseTo(1_525_000, 6);
  });

  it("extrapolates above the last strapping point using the top slope", () => {
    expect(volumeAtLevel(strapped, 2100)).toBeCloseTo(2_155_000, 6);
  });

  it("round-trips volume and level", () => {
    expect(levelForVolume(strapped, 1_525_000)).toBeCloseTo(1500, 6);
  });

  it("deducts water and the floating roof from the product volume", () => {
    const volumes = dipVolumes(
      { method: "litres_per_mm", litresPerMm: 1000, floatingRoofL: 5_583.13, roofLandingMm: 500 },
      { oilMm: 7744, waterMm: 375 },
      9_000_000,
    );
    expect(volumes.grossL).toBeCloseTo(7_744_000, 3);
    expect(volumes.waterL).toBeCloseTo(375_000, 3);
    expect(volumes.roofL).toBeCloseTo(5_583.13, 3);
    expect(volumes.productL).toBeCloseTo(7_744_000 - 375_000 - 5_583.13, 3);
    expect(volumes.ullageL).toBeCloseTo(1_256_000, 3);
  });

  it("does not deduct the roof when it is resting on its legs", () => {
    const volumes = dipVolumes(
      { method: "litres_per_mm", litresPerMm: 1000, floatingRoofL: 5_583.13, roofLandingMm: 900 },
      { oilMm: 400, waterMm: 0 },
      9_000_000,
    );
    expect(volumes.roofL).toBe(0);
  });

  it("rejects a negative dip", () => {
    expect(() => volumeAtLevel(uniform, -1)).toThrow(/non-negative/);
  });
});
