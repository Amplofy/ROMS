/**
 * Upstream: production volumes, division of interest, royalty and severance
 * distribution (PRA-lite), and joint-venture cost allocation (JVA-lite).
 *
 * The distribution chain follows the order that matters for revenue
 * accounting: gross value → severance → royalty → working interest owners.
 */

import { addMoney, money, multiplyMoney, subMoney, type Money } from "./money.js";

export interface DivisionOfInterest {
  readonly ownerId: string;
  /** Fraction of the working interest, 0..1. */
  readonly interest: number;
}

export function assertDoi(doi: readonly DivisionOfInterest[], tolerance = 1e-6): void {
  if (doi.length === 0) throw new Error("division of interest needs at least one owner");
  for (const d of doi) {
    if (!Number.isFinite(d.interest) || d.interest < 0) {
      throw new Error(`owner ${d.ownerId} has invalid interest ${d.interest}`);
    }
  }
  const total = doi.reduce((sum, d) => sum + d.interest, 0);
  if (Math.abs(total - 1) > tolerance) {
    throw new Error(`division of interest must sum to 1, got ${total}`);
  }
}

export interface ProductionMonth {
  readonly wellId: string;
  readonly leaseId: string;
  readonly month: string;
  readonly oilBbl: number;
  readonly gasMcf: number;
  readonly waterBbl: number;
}

export interface LeaseTotals {
  readonly leaseId: string;
  readonly oilBbl: number;
  readonly gasMcf: number;
  readonly waterBbl: number;
}

export function leaseTotals(records: readonly ProductionMonth[]): LeaseTotals[] {
  const acc = new Map<string, { oilBbl: number; gasMcf: number; waterBbl: number }>();
  for (const r of records) {
    const row = acc.get(r.leaseId) ?? { oilBbl: 0, gasMcf: 0, waterBbl: 0 };
    row.oilBbl += r.oilBbl;
    row.gasMcf += r.gasMcf;
    row.waterBbl += r.waterBbl;
    acc.set(r.leaseId, row);
  }
  return [...acc.entries()]
    .map(([leaseId, t]) => ({ leaseId, ...t }))
    .sort((a, b) => a.leaseId.localeCompare(b.leaseId));
}

export interface RevenueTerms {
  readonly oilPricePerBbl: number;
  readonly gasPricePerMcf: number;
  readonly royaltyRate: number;
  readonly severanceRate: number;
}

export interface OwnerShare {
  readonly ownerId: string;
  readonly interest: number;
  readonly net: Money;
}

export interface RevenueDistribution {
  readonly grossValue: Money;
  readonly severance: Money;
  readonly royalty: Money;
  readonly distributable: Money;
  readonly ownerShares: readonly OwnerShare[];
}

export function distributeRevenue(
  production: { readonly oilBbl: number; readonly gasMcf: number },
  doi: readonly DivisionOfInterest[],
  terms: RevenueTerms,
  currency: string,
): RevenueDistribution {
  assertDoi(doi);
  if (terms.royaltyRate < 0 || terms.royaltyRate >= 1) throw new Error("royaltyRate must be in [0, 1)");
  if (terms.severanceRate < 0 || terms.severanceRate >= 1) throw new Error("severanceRate must be in [0, 1)");

  const grossValue = money(
    production.oilBbl * terms.oilPricePerBbl + production.gasMcf * terms.gasPricePerMcf,
    currency,
  );
  const severance = multiplyMoney(grossValue, terms.severanceRate);
  const afterSeverance = subMoney(grossValue, severance);
  const royalty = multiplyMoney(afterSeverance, terms.royaltyRate);
  const distributable = subMoney(afterSeverance, royalty);

  return {
    grossValue,
    severance,
    royalty,
    distributable,
    ownerShares: allocateWithRemainder(distributable, doi),
  };
}

/**
 * Split money by interest so the shares sum exactly to the total. Rounding
 * residue goes to the largest interest, which is where a human reviewer would
 * expect it.
 */
function allocateWithRemainder(total: Money, doi: readonly DivisionOfInterest[]): OwnerShare[] {
  const shares = doi.map((d) => ({
    ownerId: d.ownerId,
    interest: d.interest,
    net: multiplyMoney(total, d.interest),
  }));

  const allocated = shares.reduce((sum, s) => sum + s.net.minor, 0);
  const remainder = total.minor - allocated;
  if (remainder !== 0) {
    let largest = 0;
    for (let i = 1; i < shares.length; i++) {
      if (shares[i]!.interest > shares[largest]!.interest) largest = i;
    }
    const target = shares[largest]!;
    shares[largest] = { ...target, net: { currency: total.currency, minor: target.net.minor + remainder } };
  }
  return shares;
}

export interface JointVenture {
  readonly id: string;
  readonly partners: readonly DivisionOfInterest[];
}

export interface CostAllocation {
  readonly partnerId: string;
  readonly interest: number;
  readonly share: Money;
}

export function allocateJointCost(jv: JointVenture, cost: Money): CostAllocation[] {
  assertDoi(jv.partners);
  return allocateWithRemainder(cost, jv.partners).map((s) => ({
    partnerId: s.ownerId,
    interest: s.interest,
    share: s.net,
  }));
}

/** Sum of partner allocations, useful for asserting that nothing was lost. */
export function totalAllocated(allocations: readonly CostAllocation[]): Money {
  if (allocations.length === 0) throw new Error("no allocations to total");
  return allocations.map((a) => a.share).reduce((sum, m) => addMoney(sum, m));
}
