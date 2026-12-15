/**
 * Logistics: the TSW pattern of nomination → ticket → reconciliation,
 * plus laytime/demurrage.
 */

import { ctl } from "./hydrocarbon.js";
import { money, type Money } from "./money.js";

export interface Nomination {
  readonly id: string;
  readonly materialId: string;
  readonly fromLocationId: string;
  readonly toLocationId: string;
  readonly counterpartyId: string;
  /** Volume at 15 °C, m³. */
  readonly nominatedVolume15M3: number;
  readonly windowStart: string;
  readonly windowEnd: string;
  readonly tolerancePct?: number;
}

export interface Ticket {
  readonly id: string;
  readonly nominationId: string;
  readonly measuredAt: string;
  readonly grossObservedM3: number;
  readonly freeWaterM3?: number;
  readonly tempC: number;
  readonly density15KgM3: number;
}

export function ticketVolume15(ticket: Ticket): number {
  const product = ticket.grossObservedM3 - (ticket.freeWaterM3 ?? 0);
  if (product < 0) throw new Error(`ticket ${ticket.id}: free water exceeds gross volume`);
  return product * ctl(ticket.density15KgM3, ticket.tempC);
}

export type NominationStatus = "pending" | "match" | "over" | "under";

export interface NominationReconciliation {
  readonly nominationId: string;
  readonly nominatedM3: number;
  readonly deliveredM3: number;
  readonly varianceM3: number;
  readonly variancePct: number;
  readonly withinTolerance: boolean;
  readonly shortfallM3: number;
  readonly excessM3: number;
  readonly tickets: number;
  readonly ticketsOutsideWindow: number;
  readonly status: NominationStatus;
}

export function reconcileNomination(
  nomination: Nomination,
  tickets: readonly Ticket[],
  tolerancePct = nomination.tolerancePct ?? 2,
): NominationReconciliation {
  const relevant = tickets.filter((t) => t.nominationId === nomination.id);
  const windowStart = Date.parse(nomination.windowStart);
  const windowEnd = Date.parse(nomination.windowEnd);
  const outside = relevant.filter((t) => {
    const at = Date.parse(t.measuredAt);
    return at < windowStart || at > windowEnd;
  }).length;

  const delivered = relevant.reduce((sum, t) => sum + ticketVolume15(t), 0);
  const nominated = nomination.nominatedVolume15M3;
  const variance = delivered - nominated;
  const variancePct = nominated === 0 ? 0 : (variance / nominated) * 100;
  const within = Math.abs(variancePct) <= tolerancePct;

  const status: NominationStatus =
    relevant.length === 0 ? "pending" : variance === 0 ? "match" : variance > 0 ? "over" : "under";

  return {
    nominationId: nomination.id,
    nominatedM3: nominated,
    deliveredM3: delivered,
    varianceM3: variance,
    variancePct,
    withinTolerance: within,
    shortfallM3: Math.max(0, -variance),
    excessM3: Math.max(0, variance),
    tickets: relevant.length,
    ticketsOutsideWindow: outside,
    status,
  };
}

export interface Laytime {
  readonly allowedHours: number;
  readonly commencedAt: string;
  readonly completedAt: string;
  readonly demurrageRatePerHour: number;
  readonly currency: string;
}

export interface DemurrageResult {
  readonly usedHours: number;
  readonly excessHours: number;
  readonly amount: Money;
}

export function demurrage(laytime: Laytime): DemurrageResult {
  const usedHours = (Date.parse(laytime.completedAt) - Date.parse(laytime.commencedAt)) / 3_600_000;
  if (!Number.isFinite(usedHours) || usedHours < 0) throw new Error("invalid laytime window");
  const excessHours = Math.max(0, usedHours - laytime.allowedHours);
  return {
    usedHours,
    excessHours,
    amount: money(excessHours * laytime.demurrageRatePerHour, laytime.currency),
  };
}
