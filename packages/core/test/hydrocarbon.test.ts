import { describe, expect, it } from "vitest";
import {
  alpha15,
  apiFromDensity15,
  ctl,
  density15FromApi,
  density15FromObserved,
  densityAtTemp,
  massKg,
  toVolume15,
} from "../src/hydrocarbon.js";
import { convertMass, convertVolume, M3_PER_BBL } from "../src/units.js";

describe("unit conversions", () => {
  it("uses exact barrel and gallon definitions", () => {
    expect(convertVolume(1, "bbl", "L")).toBeCloseTo(158.987294928, 9);
    expect(M3_PER_BBL).toBeCloseTo(0.158987294928, 12);
    expect(convertVolume(42, "galUS", "L")).toBeCloseTo(158.987294928, 9);
  });

  it("round-trips volume and mass", () => {
    const bbl = 12_345.678;
    const m3 = convertVolume(bbl, "bbl", "m3");
    expect(convertVolume(m3, "m3", "bbl")).toBeCloseTo(bbl, 9);

    const t = 987.654;
    const kg = convertMass(t, "t", "kg");
    expect(convertMass(kg, "kg", "t")).toBeCloseTo(t, 9);
    expect(convertMass(1, "lb", "kg")).toBeCloseTo(0.45359237, 12);
  });
});

describe("API gravity and density at 15 °C", () => {
  it("maps 10 °API to fresh water", () => {
    expect(density15FromApi(10)).toBeCloseTo(999.016, 9);
    expect(apiFromDensity15(999.016)).toBeCloseTo(10, 9);
  });

  it("maps 35 °API to ~849 kg/m³", () => {
    expect(density15FromApi(35)).toBeCloseTo(849.01, 1);
    expect(apiFromDensity15(849.01)).toBeCloseTo(35, 2);
  });

  it("is monotonic in API", () => {
    expect(density15FromApi(50)).toBeLessThan(density15FromApi(30));
  });
});

describe("thermal expansion coefficient", () => {
  it("is positive and continuous across table bands", () => {
    for (const d of [653.5, 700, 770.3, 780, 787.9, 800, 838.7, 900, 1100]) {
      expect(alpha15(d)).toBeGreaterThan(0);
    }
    const below = alpha15(838.69);
    const above = alpha15(838.71);
    expect(Math.abs(above - below) / below).toBeLessThan(0.01);
  });

  it("rejects densities outside the generalized table", () => {
    expect(() => alpha15(600)).toThrow(RangeError);
    expect(() => alpha15(1200)).toThrow(RangeError);
  });
});

describe("volume correction to 15 °C", () => {
  const crude = density15FromApi(35);

  it("is exactly 1 at the reference temperature", () => {
    expect(ctl(crude, 15)).toBe(1);
  });

  it("shrinks warm oil and expands cold oil", () => {
    expect(ctl(crude, 30)).toBeLessThan(1);
    expect(ctl(crude, 0)).toBeGreaterThan(1);
  });

  it("decreases monotonically with temperature", () => {
    const series = [0, 10, 20, 30, 40, 50].map((t) => ctl(crude, t));
    for (let i = 1; i < series.length; i++) expect(series[i]!).toBeLessThan(series[i - 1]!);
  });

  it("gives ~0.9875 CTL for 35 °API crude at 30 °C", () => {
    expect(ctl(crude, 30)).toBeGreaterThan(0.985);
    expect(ctl(crude, 30)).toBeLessThan(0.99);
  });

  it("conserves mass across the correction", () => {
    const observedM3 = convertVolume(1000, "bbl", "m3");
    const { volume15, ctl: factor } = toVolume15(observedM3, 30, crude);
    expect(volume15).toBeCloseTo(observedM3 * factor, 12);
    expect(volume15 * crude).toBeCloseTo(massKg(observedM3, 30, crude), 6);
  });

  it("prices 1000 bbl of 35 °API crude at 30 °C at ~133.3 t", () => {
    const tonnes = massKg(convertVolume(1000, "bbl", "m3"), 30, crude) / 1000;
    expect(tonnes).toBeGreaterThan(133.0);
    expect(tonnes).toBeLessThan(133.6);
  });
});

describe("density at temperature", () => {
  const crude = density15FromApi(35);

  it("round-trips through the fixed-point inversion", () => {
    for (const t of [-5, 0, 5, 15, 25, 40, 60]) {
      const observed = densityAtTemp(crude, t);
      expect(density15FromObserved(observed, t)).toBeCloseTo(crude, 6);
    }
  });

  it("is below ρ15 above the reference temperature", () => {
    expect(densityAtTemp(crude, 25)).toBeLessThan(crude);
  });
});
