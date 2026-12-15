import { describe, expect, it } from "vitest";
import { money } from "../src/money.js";
import {
  allocateJointCost,
  assertDoi,
  distributeRevenue,
  leaseTotals,
  totalAllocated,
  type DivisionOfInterest,
  type ProductionMonth,
} from "../src/upstream.js";

const DOI: DivisionOfInterest[] = [
  { ownerId: "PRL", interest: 0.6 },
  { ownerId: "PARTNER-A", interest: 0.4 },
];

const TERMS = { oilPricePerBbl: 70, gasPricePerMcf: 3, royaltyRate: 0.125, severanceRate: 0.05 };

describe("division of interest", () => {
  it("accepts interests summing to 1", () => {
    expect(() => assertDoi(DOI)).not.toThrow();
  });

  it("rejects interests that do not sum to 1", () => {
    expect(() => assertDoi([{ ownerId: "A", interest: 0.6 }, { ownerId: "B", interest: 0.3 }])).toThrow(/sum to 1/);
  });

  it("rejects negative or empty interests", () => {
    expect(() => assertDoi([])).toThrow(/at least one owner/);
    expect(() => assertDoi([{ ownerId: "A", interest: 1.2 }, { ownerId: "B", interest: -0.2 }])).toThrow(
      /invalid interest/,
    );
  });
});

describe("production totals", () => {
  it("aggregates by lease", () => {
    const records: ProductionMonth[] = [
      { wellId: "W-1", leaseId: "L-1", month: "2026-01", oilBbl: 1000, gasMcf: 500, waterBbl: 100 },
      { wellId: "W-2", leaseId: "L-1", month: "2026-01", oilBbl: 250, gasMcf: 125, waterBbl: 40 },
      { wellId: "W-3", leaseId: "L-2", month: "2026-01", oilBbl: 900, gasMcf: 0, waterBbl: 0 },
    ];
    const totals = leaseTotals(records);
    expect(totals).toHaveLength(2);
    expect(totals[0]).toEqual({ leaseId: "L-1", oilBbl: 1250, gasMcf: 625, waterBbl: 140 });
    expect(totals[1]!.oilBbl).toBe(900);
  });
});

describe("revenue distribution", () => {
  it("applies severance, then royalty, then working interest", () => {
    const dist = distributeRevenue({ oilBbl: 1000, gasMcf: 500 }, DOI, TERMS, "USD");

    expect(dist.grossValue.minor).toBe(7_150_000);
    expect(dist.severance.minor).toBe(357_500);
    expect(dist.royalty.minor).toBe(849_063);
    expect(dist.distributable.minor).toBe(5_943_437);
  });

  it("distributes exactly, losing no cent to rounding", () => {
    const dist = distributeRevenue({ oilBbl: 1000, gasMcf: 500 }, DOI, TERMS, "USD");
    const sum = dist.ownerShares.reduce((s, o) => s + o.net.minor, 0);
    expect(sum).toBe(dist.distributable.minor);
  });

  it("gives each owner their interest share", () => {
    const dist = distributeRevenue({ oilBbl: 1000, gasMcf: 500 }, DOI, TERMS, "USD");
    const prl = dist.ownerShares.find((o) => o.ownerId === "PRL")!;
    expect(prl.net.minor / dist.distributable.minor).toBeCloseTo(0.6, 4);
  });

  it("rejects nonsensical fiscal rates", () => {
    expect(() => distributeRevenue({ oilBbl: 1, gasMcf: 0 }, DOI, { ...TERMS, royaltyRate: 1 }, "USD")).toThrow(
      /royaltyRate/,
    );
    expect(() => distributeRevenue({ oilBbl: 1, gasMcf: 0 }, DOI, { ...TERMS, severanceRate: -0.1 }, "USD")).toThrow(
      /severanceRate/,
    );
  });
});

describe("joint venture cost allocation", () => {
  it("splits cost by interest and reconciles to the cent", () => {
    const cost = money(100_000, "USD");
    const allocations = allocateJointCost(
      {
        id: "JV-1",
        partners: [
          { ownerId: "A", interest: 1 / 3 },
          { ownerId: "B", interest: 1 / 3 },
          { ownerId: "C", interest: 1 / 3 },
        ],
      },
      cost,
    );

    expect(allocations).toHaveLength(3);
    expect(totalAllocated(allocations).minor).toBe(cost.minor);
    expect(allocations.map((a) => a.share.minor).sort((x, y) => y - x)[0]).toBe(3_333_334);
  });

  it("refuses to allocate across an invalid partnership", () => {
    expect(() =>
      allocateJointCost({ id: "JV-2", partners: [{ ownerId: "A", interest: 0.5 }] }, money(1000, "USD")),
    ).toThrow(/sum to 1/);
  });
});
