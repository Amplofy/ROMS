import { describe, expect, it } from "vitest";
import { density15FromApi } from "../src/hydrocarbon.js";
import { demurrage, reconcileNomination, ticketVolume15, type Nomination, type Ticket } from "../src/logistics.js";

const DIESEL = density15FromApi(36.4);

const NOMINATION: Nomination = {
  id: "NOM-1",
  materialId: "DIESEL-10PPM",
  fromLocationId: "TANK-101",
  toLocationId: "VESSEL-ATLANTIC",
  counterpartyId: "CP-SHELL",
  nominatedVolume15M3: 1000,
  windowStart: "2026-01-10T00:00:00Z",
  windowEnd: "2026-01-11T00:00:00Z",
  tolerancePct: 2,
};

function ticket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    id: "T-1",
    nominationId: "NOM-1",
    measuredAt: "2026-01-10T06:00:00Z",
    grossObservedM3: 500,
    tempC: 15,
    density15KgM3: DIESEL,
    ...overrides,
  };
}

describe("tickets", () => {
  it("corrects observed volume to 15 °C and nets free water", () => {
    const v15 = ticketVolume15(ticket({ grossObservedM3: 1000, freeWaterM3: 10, tempC: 30 }));
    expect(v15).toBeCloseTo(990 * ticketVolume15(ticket({ grossObservedM3: 1, tempC: 30 })), 6);
    expect(v15).toBeLessThan(990);
  });

  it("rejects free water above gross", () => {
    expect(() => ticketVolume15(ticket({ grossObservedM3: 10, freeWaterM3: 20 }))).toThrow(/free water/);
  });
});

describe("nomination reconciliation", () => {
  it("is pending with no tickets", () => {
    const rec = reconcileNomination(NOMINATION, []);
    expect(rec.status).toBe("pending");
    expect(rec.deliveredM3).toBe(0);
    expect(rec.shortfallM3).toBe(1000);
  });

  it("matches when delivered equals nominated", () => {
    const rec = reconcileNomination(NOMINATION, [ticket({ id: "T-1" }), ticket({ id: "T-2" })]);
    expect(rec.deliveredM3).toBeCloseTo(1000, 9);
    expect(rec.status).toBe("match");
    expect(rec.withinTolerance).toBe(true);
  });

  it("reports a shortfall within tolerance when oil is warm", () => {
    const rec = reconcileNomination(NOMINATION, [
      ticket({ id: "T-1", tempC: 30 }),
      ticket({ id: "T-2", tempC: 30 }),
    ]);
    expect(rec.status).toBe("under");
    expect(rec.shortfallM3).toBeGreaterThan(0);
    expect(rec.excessM3).toBe(0);
    expect(rec.withinTolerance).toBe(true);
  });

  it("flags over-delivery outside tolerance", () => {
    const rec = reconcileNomination(NOMINATION, [
      ticket({ id: "T-1", grossObservedM3: 600 }),
      ticket({ id: "T-2", grossObservedM3: 600 }),
    ]);
    expect(rec.status).toBe("over");
    expect(rec.excessM3).toBeCloseTo(200, 6);
    expect(rec.withinTolerance).toBe(false);
  });

  it("ignores tickets belonging to other nominations", () => {
    const rec = reconcileNomination(NOMINATION, [ticket({ id: "T-9", nominationId: "NOM-OTHER" })]);
    expect(rec.status).toBe("pending");
    expect(rec.tickets).toBe(0);
  });

  it("counts tickets measured outside the delivery window", () => {
    const rec = reconcileNomination(NOMINATION, [
      ticket({ id: "T-1" }),
      ticket({ id: "T-2", measuredAt: "2026-01-12T06:00:00Z" }),
    ]);
    expect(rec.tickets).toBe(2);
    expect(rec.ticketsOutsideWindow).toBe(1);
  });
});

describe("demurrage", () => {
  it("charges only the excess over allowed laytime", () => {
    const result = demurrage({
      allowedHours: 24,
      commencedAt: "2026-01-10T00:00:00Z",
      completedAt: "2026-01-11T06:00:00Z",
      demurrageRatePerHour: 1000,
      currency: "USD",
    });
    expect(result.usedHours).toBeCloseTo(30, 9);
    expect(result.excessHours).toBeCloseTo(6, 9);
    expect(result.amount.minor).toBe(600_000);
  });

  it("charges nothing when the vessel completes inside laytime", () => {
    const result = demurrage({
      allowedHours: 24,
      commencedAt: "2026-01-10T00:00:00Z",
      completedAt: "2026-01-10T12:00:00Z",
      demurrageRatePerHour: 1000,
      currency: "USD",
    });
    expect(result.excessHours).toBe(0);
    expect(result.amount.minor).toBe(0);
  });

  it("rejects a reversed window", () => {
    expect(() =>
      demurrage({
        allowedHours: 24,
        commencedAt: "2026-01-11T00:00:00Z",
        completedAt: "2026-01-10T00:00:00Z",
        demurrageRatePerHour: 1000,
        currency: "USD",
      }),
    ).toThrow(/invalid laytime/);
  });
});
