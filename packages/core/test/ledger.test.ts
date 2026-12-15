import { describe, expect, it } from "vitest";
import { density15FromApi } from "../src/hydrocarbon.js";
import { appendMovement, balances, verifyChain, type Movement, type MovementInput } from "../src/ledger.js";
import { convertVolume } from "../src/units.js";

const CRUDE = density15FromApi(35);
const DIESEL = density15FromApi(40);

function move(overrides: Partial<MovementInput> = {}): MovementInput {
  return {
    id: "M-1",
    kind: "receipt",
    materialId: "CRUDE-35",
    occurredAt: "2026-01-05T08:00:00Z",
    toLocation: "TANK-101",
    observedVolumeM3: convertVolume(50_000, "bbl", "m3"),
    observedTempC: 28,
    density15KgM3: CRUDE,
    ...overrides,
  };
}

function build(...inputs: MovementInput[]): Movement[] {
  const chain: Movement[] = [];
  for (const input of inputs) chain.push(appendMovement(chain, input));
  return chain;
}

describe("movement sealing", () => {
  it("derives reference volume, mass and CTL", () => {
    const [m] = build(move());
    expect(m!.volume15M3).toBeLessThan(m!.observedVolumeM3);
    expect(m!.ctl).toBeGreaterThan(0.98);
    expect(m!.massKg).toBeCloseTo(m!.volume15M3 * CRUDE, 6);
  });

  it("links each record to the previous hash", () => {
    const chain = build(move(), move({ id: "M-2", observedVolumeM3: 100 }));
    expect(chain[0]!.prevHash).toBe("0".repeat(64));
    expect(chain[1]!.prevHash).toBe(chain[0]!.hash);
  });

  it("detects a tampered record", () => {
    const chain = build(move(), move({ id: "M-2" }));
    expect(verifyChain(chain).valid).toBe(true);

    const tampered = chain.map((m, i) => (i === 0 ? { ...m, massKg: m.massKg * 0.99 } : m));
    expect(verifyChain(tampered)).toEqual({ valid: false, brokenAt: 0 });
  });

  it("detects a re-hashed record whose link was broken", () => {
    const chain = build(move(), move({ id: "M-2" }));
    const spliced = [chain[0]!, { ...chain[1]!, prevHash: "f".repeat(64) }];
    expect(verifyChain(spliced)).toEqual({ valid: false, brokenAt: 1 });
  });
});

describe("movement validation", () => {
  it("requires a destination for receipts", () => {
    expect(() => appendMovement([], move({ toLocation: undefined }))).toThrow(/toLocation/);
  });

  it("requires a source for issues", () => {
    expect(() => appendMovement([], move({ kind: "issue", toLocation: undefined }))).toThrow(/fromLocation/);
  });

  it("rejects transfers within the same location", () => {
    expect(() =>
      appendMovement([], move({ kind: "transfer", toLocation: "TANK-101", fromLocation: "TANK-101" })),
    ).toThrow(/distinct/);
  });

  it("rejects negative volumes outside adjustments", () => {
    expect(() => appendMovement([], move({ observedVolumeM3: -5 }))).toThrow(/negative/);
  });

  it("rejects zero volumes", () => {
    expect(() => appendMovement([], move({ observedVolumeM3: 0 }))).toThrow(/non-zero/);
  });
});

describe("balances", () => {
  it("accumulates receipts and issues per location", () => {
    const chain = build(
      move({ id: "M-1" }),
      move({ id: "M-2", kind: "issue", toLocation: undefined, fromLocation: "TANK-101", observedVolumeM3: 1000 }),
    );
    const [row] = balances(chain);
    expect(row!.materialId).toBe("CRUDE-35");
    expect(row!.locationId).toBe("TANK-101");
    expect(row!.volume15M3).toBeCloseTo(chain[0]!.volume15M3 - chain[1]!.volume15M3, 9);
    expect(row!.massKg).toBeCloseTo(chain[0]!.massKg - chain[1]!.massKg, 6);
  });

  it("nets to zero across a transfer", () => {
    const chain = build(
      move({ id: "M-1" }),
      move({ id: "M-2", kind: "transfer", toLocation: "TANK-202", fromLocation: "TANK-101", observedVolumeM3: 5000 }),
    );
    const total = balances(chain).reduce((s, b) => s + b.volume15M3, 0);
    expect(total).toBeCloseTo(chain[0]!.volume15M3, 6);
  });

  it("keeps materials separate", () => {
    const chain = build(
      move({ id: "M-1" }),
      move({ id: "M-2", materialId: "DIESEL-40", density15KgM3: DIESEL, observedVolumeM3: 800 }),
    );
    const rows = balances(chain);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.materialId)).toEqual(["CRUDE-35", "DIESEL-40"]);
  });

  it("applies signed adjustments", () => {
    const chain = build(
      move({ id: "M-1" }),
      move({ id: "M-2", kind: "adjustment", observedVolumeM3: -12.5 }),
    );
    const [row] = balances(chain);
    expect(row!.volume15M3).toBeLessThan(chain[0]!.volume15M3);
    expect(row!.volume15M3).toBeGreaterThan(chain[0]!.volume15M3 - 13);
  });

  it("returns an empty book for an empty chain", () => {
    expect(balances([])).toEqual([]);
  });
});
