import { describe, expect, it } from "vitest";
import { blendProperties, computePlantRun, forecastPlant, plantStockRollup, unitThroughput, validateDiet } from "../src/plant.js";
import { density15FromApi } from "../src/hydrocarbon.js";

const brent = { crudeId: "brent", name: "Brent", sharePct: 60, api: 38.2, sulphurPct: 0.37, costPerBbl: 82 };
const arab = { crudeId: "arab", name: "Arab Heavy", sharePct: 40, api: 27.7, sulphurPct: 2.9, costPerBbl: 76 };

describe("validateDiet", () => {
  it("accepts a diet totalling 100%", () => {
    const check = validateDiet([brent, arab]);
    expect(check.valid).toBe(true);
    expect(check.totalSharePct).toBeCloseTo(100, 9);
  });

  it("rejects a diet that does not total 100%", () => {
    const check = validateDiet([{ ...brent, sharePct: 50 }, arab]);
    expect(check.valid).toBe(false);
    expect(check.errors.join(" ")).toMatch(/must total 100/);
  });

  it("rejects an empty diet and bad properties", () => {
    expect(validateDiet([]).valid).toBe(false);
    expect(validateDiet([{ ...brent, sharePct: 100, api: 0 }]).valid).toBe(false);
    expect(validateDiet([{ ...brent, sharePct: 100, sulphurPct: -1 }]).valid).toBe(false);
  });
});

describe("blendProperties", () => {
  it("weights the blend by mass, not by volume", () => {
    // The heavy component carries more mass per barrel, so mass weighting pulls the
    // blend below the volumetric average of °API.
    const blend = blendProperties([brent, arab]);
    const volumetricApi = (38.2 * 60 + 27.7 * 40) / 100;
    expect(blend.api).toBeLessThan(volumetricApi);

    const heavy = density15FromApi(27.7);
    const light = density15FromApi(38.2);
    const expectedDensity = (heavy * heavy * 0.4 + light * light * 0.6) / (heavy * 0.4 + light * 0.6);
    expect(blend.density15KgM3).toBeCloseTo(expectedDensity, 6);
  });

  it("stays inside the component range", () => {
    const blend = blendProperties([brent, arab]);
    expect(blend.api).toBeGreaterThan(27.7);
    expect(blend.api).toBeLessThan(38.2);
    expect(blend.sulphurPct).toBeGreaterThan(0.37);
    expect(blend.sulphurPct).toBeLessThan(2.9);
  });

  it("reproduces a single component exactly", () => {
    const blend = blendProperties([{ ...brent, sharePct: 100 }]);
    expect(blend.api).toBeCloseTo(38.2, 6);
    expect(blend.density15KgM3).toBeCloseTo(density15FromApi(38.2), 6);
  });

  it("prices the diet on a volumetric basis", () => {
    const blend = blendProperties([brent, arab]);
    expect(blend.costPerBbl).toBeCloseTo(82 * 0.6 + 76 * 0.4, 9);
  });

  it("leaves cost null when a component is unpriced", () => {
    const blend = blendProperties([brent, { ...arab, costPerBbl: undefined }]);
    expect(blend.costPerBbl).toBeNull();
  });
});

describe("computePlantRun", () => {
  const yields = [
    { productId: "lpg", name: "LPG", volumePct: 3 },
    { productId: "naphtha", name: "Naphtha", volumePct: 18 },
    { productId: "jet", name: "Jet", volumePct: 11 },
    { productId: "diesel", name: "Diesel", volumePct: 27 },
    { productId: "vgo", name: "VGO", volumePct: 33 },
    { productId: "fuel", name: "Fuel & loss", volumePct: 8 },
  ];

  it("closes the volume balance at 100%", () => {
    const run = computePlantRun({ intakeM3: 30_000, components: [brent, arab], yields });
    expect(run.productVolumePct).toBeCloseTo(100, 9);
    expect(run.fuelLossPct).toBeCloseTo(0, 9);
    expect(run.balanced).toBe(true);
    expect(run.products.reduce((s, p) => s + p.volume15M3, 0)).toBeCloseTo(30_000, 6);
  });

  it("derives fuel and loss from the slate when not given", () => {
    const run = computePlantRun({
      intakeM3: 10_000,
      components: [{ ...brent, sharePct: 100 }],
      yields: yields.filter((y) => y.productId !== "fuel"),
    });
    expect(run.fuelLossPct).toBeCloseTo(8, 9);
    expect(run.fuelLossM3).toBeCloseTo(800, 9);
  });

  it("converts intake to barrels and mass using the blended density", () => {
    const run = computePlantRun({ intakeM3: 1_000, components: [brent, arab], yields });
    expect(run.intakeBbl).toBeCloseTo(6_289.81, 1);
    expect(run.intakeMassKg).toBeCloseTo(1_000 * run.diet.density15KgM3, 6);
  });

  it("flags a slate that exceeds 100%", () => {
    expect(() =>
      computePlantRun({ intakeM3: 1_000, components: [brent, arab], yields: [{ ...yields[0]!, volumePct: 120 }] }),
    ).toThrow(/cannot exceed 100/);
  });

  it("rejects a zero or negative intake", () => {
    expect(() => computePlantRun({ intakeM3: 0, components: [brent, arab], yields })).toThrow(/greater than zero/);
  });

  it("rejects an invalid diet before doing arithmetic", () => {
    expect(() =>
      computePlantRun({ intakeM3: 1_000, components: [{ ...brent, sharePct: 50 }], yields }),
    ).toThrow(/invalid crude diet/);
  });
});

describe("unitThroughput", () => {
  it("converts a run into daily and hourly rates", () => {
    const rate = unitThroughput(100_000, 24);
    expect(rate.bblPerHour).toBeCloseTo(4_166.667, 2);
    expect(rate.bblPerDay).toBeCloseTo(100_000, 6);
  });

  it("rejects zero hours", () => {
    expect(() => unitThroughput(1_000, 0)).toThrow(/greater than zero/);
  });
});

describe("plantStockRollup", () => {
  it("closes when closing stock matches the book", () => {
    const roll = plantStockRollup({ openingM3: 5_000, intakeM3: 20_000, salesM3: 18_000, closingM3: 7_000 });
    expect(roll.lossM3).toBeCloseTo(0, 9);
    expect(roll.closes).toBe(true);
  });

  it("reports the loss when closing stock is short", () => {
    const roll = plantStockRollup({ openingM3: 5_000, intakeM3: 20_000, salesM3: 18_000, closingM3: 6_950 });
    expect(roll.lossM3).toBeCloseTo(50, 9);
    expect(roll.lossPct).toBeCloseTo((50 / 38_000) * 100, 9);
  });
});

describe("forecastPlant", () => {
  const run = (intake: number, hours: number, api: number, hsd: number, fo: number) => ({
    intakeM3: intake,
    hours,
    blendApi: api,
    blendSulphurPct: 1.2,
    products: [
      { productId: "hsd", name: "High Speed Diesel", volumeM3: (intake * hsd) / 100, massKg: ((intake * hsd) / 100) * 845 },
      { productId: "fo", name: "Furnace Oil", volumeM3: (intake * fo) / 100, massKg: ((intake * fo) / 100) * 920 },
    ],
  });

  it("projects the observed rate and slate forward", () => {
    const forecast = forecastPlant({ runs: [run(4_200, 24, 35, 32, 38)], days: 30 });
    expect(forecast).not.toBeNull();
    expect(forecast!.rateM3PerDay).toBeCloseTo(4_200, 6);
    expect(forecast!.intakeM3).toBeCloseTo(126_000, 6);
    expect(forecast!.products.find((p) => p.productId === "hsd")!.volume15M3).toBeCloseTo(126_000 * 0.32, 6);
    expect(forecast!.fuelLossPct).toBeCloseTo(30, 6);
  });

  it("weights the slate by volume across runs", () => {
    const forecast = forecastPlant({
      runs: [run(1_000, 24, 35, 40, 40), run(3_000, 24, 35, 20, 20)],
      days: 1,
    });
    const hsd = forecast!.products.find((p) => p.productId === "hsd")!;
    expect(hsd.volumePct).toBeCloseTo(((1_000 * 0.4 + 3_000 * 0.2) / 4_000) * 100, 6);
  });

  it("honours an explicit rate and refuses to invent one from no runs", () => {
    const forecast = forecastPlant({ runs: [run(4_200, 24, 35, 32, 38)], days: 10, rateM3PerDay: 5_000 });
    expect(forecast!.rateM3PerDay).toBe(5_000);
    expect(forecast!.intakeM3).toBeCloseTo(50_000, 6);

    expect(forecastPlant({ runs: [], days: 30 })).toBeNull();
    expect(forecastPlant({ runs: [run(0, 24, 35, 32, 38)], days: 30 })).toBeNull();
  });
});
