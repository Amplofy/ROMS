import { describe, expect, it } from "vitest";
import { requiresApproval, transferVariance } from "../src/approval.js";

describe("requiresApproval", () => {
  const base = { movementRequiresApproval: false, lossPct: 0, thresholdPct: 0.5 };

  it("lets a clean receipt post without a second signature", () => {
    const decision = requiresApproval({ ...base, movementCode: "Z01", lossPct: 0.1 });
    expect(decision.required).toBe(false);
    expect(decision.reason).toBeNull();
  });

  it("demands approval when the movement type says so, whatever the variance", () => {
    const decision = requiresApproval({ ...base, movementCode: "Z55", movementRequiresApproval: true, lossPct: 0 });
    expect(decision.required).toBe(true);
    expect(decision.reason).toContain("Z55");
  });

  it("demands approval when the variance passes the threshold, either sign", () => {
    expect(requiresApproval({ ...base, lossPct: 0.51 }).required).toBe(true);
    expect(requiresApproval({ ...base, lossPct: -0.51 }).required).toBe(true);
    expect(requiresApproval({ ...base, lossPct: 0.5 }).required).toBe(false);
  });

  it("treats a zero threshold as switched off", () => {
    expect(requiresApproval({ ...base, lossPct: 40, thresholdPct: 0 }).required).toBe(false);
  });

  it("always demands approval for an amendment", () => {
    const decision = requiresApproval({ ...base, amended: true, lossPct: 0 });
    expect(decision.required).toBe(true);
    expect(decision.reason).toContain("amendment");
  });

  it("explains the threshold in the reason", () => {
    const decision = requiresApproval({ ...base, lossPct: 1.234, thresholdPct: 0.5 });
    expect(decision.reason).toContain("1.23%");
    expect(decision.reason).toContain("0.5%");
  });
});

describe("transferVariance", () => {
  it("accepts a pair that balances inside tolerance", () => {
    const check = transferVariance(-100_000, 99_900, 0.5);
    expect(check.imbalanceL).toBeCloseTo(100, 6);
    expect(check.variancePct).toBeCloseTo(0.1, 6);
    expect(check.ok).toBe(true);
  });

  it("rejects a pair that loses more than the tolerance", () => {
    const check = transferVariance(-100_000, 95_000, 0.5);
    expect(check.imbalanceL).toBeCloseTo(5_000, 6);
    expect(check.variancePct).toBeCloseTo(5, 6);
    expect(check.ok).toBe(false);
  });

  it("works from either side of the movement", () => {
    expect(transferVariance(100_000, -100_000, 0.5).ok).toBe(true);
  });

  it("treats an empty pair as balanced instead of dividing by zero", () => {
    const check = transferVariance(0, 0, 0.5);
    expect(check.variancePct).toBe(0);
    expect(check.ok).toBe(true);
  });

  it("measures against the larger side, not the source", () => {
    // Source under-read by 2% of the destination's volume.
    const check = transferVariance(-98_000, 100_000, 1);
    expect(check.variancePct).toBeCloseTo(2, 6);
    expect(check.ok).toBe(false);
  });
});
