import { describe, expect, it } from "vitest";
import { evaluatePrice, invoiceDelivery, proRateInvoice, type Contract, type Quote } from "../src/commercial.js";
import { convertVolume } from "../src/units.js";

const QUOTES: Quote[] = [
  { index: "BRENT", date: "2026-01-01", pricePerBbl: 80 },
  { index: "BRENT", date: "2026-01-02", pricePerBbl: 82 },
  { index: "BRENT", date: "2026-01-03", pricePerBbl: 84 },
];

const THOUSAND_BBL_M3 = convertVolume(1000, "bbl", "m3");

const CONTRACT: Contract = {
  id: "CTR-1",
  type: "sale",
  counterpartyId: "CP-SHELL",
  materialId: "CRUDE-35",
  volume15M3: THOUSAND_BBL_M3,
  pricing: { kind: "fixed", pricePerBbl: 80 },
  incoterm: "FOB",
  currency: "USD",
  tolerancePct: 2,
};

describe("price formulas", () => {
  it("resolves fixed prices", () => {
    expect(evaluatePrice({ kind: "fixed", pricePerBbl: 77.5 }, QUOTES, "2026-01-03")).toBe(77.5);
  });

  it("resolves an index quote plus premium", () => {
    const price = evaluatePrice({ kind: "index", index: "BRENT", premiumPerBbl: 1.25 }, QUOTES, "2026-01-02");
    expect(price).toBe(83.25);
  });

  it("resolves a trailing average plus premium", () => {
    const price = evaluatePrice(
      { kind: "indexAverage", index: "BRENT", premiumPerBbl: 1, days: 3 },
      QUOTES,
      "2026-01-03",
    );
    expect(price).toBeCloseTo(83, 9);
  });

  it("fails loudly when the index has no quote", () => {
    expect(() => evaluatePrice({ kind: "index", index: "WTI", premiumPerBbl: 0 }, QUOTES, "2026-01-02")).toThrow(
      /no WTI quote/,
    );
    expect(() =>
      evaluatePrice({ kind: "indexAverage", index: "BRENT", premiumPerBbl: 0, days: 5 }, QUOTES, "2025-01-01"),
    ).toThrow(/no BRENT quotes/);
  });

  it("rejects a non-positive averaging window", () => {
    expect(() =>
      evaluatePrice({ kind: "indexAverage", index: "BRENT", premiumPerBbl: 0, days: 0 }, QUOTES, "2026-01-03"),
    ).toThrow(/positive whole number/);
  });
});

describe("delivery invoicing", () => {
  it("prices 1000 bbl at the contract price", () => {
    const invoice = invoiceDelivery(CONTRACT, THOUSAND_BBL_M3, QUOTES, "2026-01-03");
    expect(invoice.volumeBbl).toBeCloseTo(1000, 6);
    expect(invoice.amount.minor).toBe(8_000_000);
    expect(invoice.withinTolerance).toBe(true);
  });

  it("flags a delivery outside the tolerance band", () => {
    const invoice = invoiceDelivery(CONTRACT, THOUSAND_BBL_M3 * 1.05, QUOTES, "2026-01-03");
    expect(invoice.variancePct).toBeCloseTo(5, 6);
    expect(invoice.withinTolerance).toBe(false);
  });

  it("rejects a zero or negative delivery", () => {
    expect(() => invoiceDelivery(CONTRACT, 0, QUOTES, "2026-01-03")).toThrow(/positive/);
  });

  it("pro-rates an invoice for a partial lifting", () => {
    const invoice = invoiceDelivery(CONTRACT, THOUSAND_BBL_M3, QUOTES, "2026-01-03");
    expect(proRateInvoice(invoice, 0.5).minor).toBe(4_000_000);
    expect(() => proRateInvoice(invoice, 1.5)).toThrow(/between 0 and 1/);
  });
});
