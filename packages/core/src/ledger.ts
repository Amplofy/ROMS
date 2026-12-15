/**
 * Immutable hydrocarbon movement ledger.
 *
 * Every physical movement is an append-only record carrying the observed
 * quantity (volume at measured temperature + density) and the quantities
 * derived from it at reference conditions. Records are chained by SHA-256 so
 * that any edit to history is detectable, and balances are always a fold over
 * the chain rather than a mutable stored total.
 */

import { createHash } from "node:crypto";
import { toVolume15 } from "./hydrocarbon.js";

export type MovementKind = "receipt" | "issue" | "transfer" | "adjustment";

export interface MovementInput {
  readonly id: string;
  readonly kind: MovementKind;
  readonly materialId: string;
  readonly occurredAt: string;
  /** Required for `receipt`, `transfer`, `adjustment`. */
  readonly toLocation?: string;
  /** Required for `issue`, `transfer`. */
  readonly fromLocation?: string;
  /** Observed volume, m³. Signed for `adjustment` only. */
  readonly observedVolumeM3: number;
  readonly observedTempC: number;
  readonly density15KgM3: number;
  readonly reference?: string;
}

export interface Movement extends MovementInput {
  readonly volume15M3: number;
  readonly massKg: number;
  readonly ctl: number;
  readonly prevHash: string;
  readonly hash: string;
}

export const GENESIS_HASH = "0".repeat(64);

function canonical(value: Record<string, unknown>): string {
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return JSON.stringify(keys.map((k) => [k, value[k]]));
}

export function hashMovement(movement: Omit<Movement, "hash">): string {
  return createHash("sha256").update(canonical(movement as unknown as Record<string, unknown>)).digest("hex");
}

function validate(input: MovementInput): void {
  const needsTo = input.kind === "receipt" || input.kind === "transfer" || input.kind === "adjustment";
  const needsFrom = input.kind === "issue" || input.kind === "transfer";

  if (needsTo && !input.toLocation) throw new Error(`${input.kind} requires toLocation`);
  if (needsFrom && !input.fromLocation) throw new Error(`${input.kind} requires fromLocation`);
  if (input.kind === "transfer" && input.fromLocation === input.toLocation) {
    throw new Error("transfer requires distinct fromLocation and toLocation");
  }
  if (!Number.isFinite(input.observedVolumeM3) || input.observedVolumeM3 === 0) {
    throw new Error("observedVolumeM3 must be a non-zero finite number");
  }
  if (input.kind !== "adjustment" && input.observedVolumeM3 < 0) {
    throw new Error("only adjustments may carry a negative observed volume");
  }
}

/** Append a movement to a chain, returning the sealed record. */
export function appendMovement(chain: readonly Movement[], input: MovementInput): Movement {
  validate(input);
  const { volume15, ctl } = toVolume15(input.observedVolumeM3, input.observedTempC, input.density15KgM3);
  const body = {
    ...input,
    volume15M3: volume15,
    massKg: volume15 * input.density15KgM3,
    ctl,
    prevHash: chain.length > 0 ? chain[chain.length - 1]!.hash : GENESIS_HASH,
  };
  return { ...body, hash: hashMovement(body) };
}

/** Recompute the whole chain and report the first index whose link or hash is broken. */
export function verifyChain(chain: readonly Movement[]): { valid: boolean; brokenAt?: number } {
  let prev = GENESIS_HASH;
  for (let i = 0; i < chain.length; i++) {
    const m = chain[i]!;
    if (m.prevHash !== prev) return { valid: false, brokenAt: i };
    const { hash, ...body } = m;
    if (hashMovement(body) !== hash) return { valid: false, brokenAt: i };
    prev = hash;
  }
  return { valid: true };
}

export interface Balance {
  readonly materialId: string;
  readonly locationId: string;
  readonly volume15M3: number;
  readonly massKg: number;
}

/** Fold the chain into stock on hand per (material, location). */
export function balances(chain: readonly Movement[]): Balance[] {
  const acc = new Map<string, { materialId: string; locationId: string; volume15M3: number; massKg: number }>();

  const add = (materialId: string, locationId: string, volume15M3: number, massKg: number) => {
    const key = `${materialId}\u0000${locationId}`;
    const row = acc.get(key) ?? { materialId, locationId, volume15M3: 0, massKg: 0 };
    row.volume15M3 += volume15M3;
    row.massKg += massKg;
    acc.set(key, row);
  };

  for (const m of chain) {
    switch (m.kind) {
      case "receipt":
        add(m.materialId, m.toLocation!, m.volume15M3, m.massKg);
        break;
      case "issue":
        add(m.materialId, m.fromLocation!, -m.volume15M3, -m.massKg);
        break;
      case "transfer":
        add(m.materialId, m.fromLocation!, -m.volume15M3, -m.massKg);
        add(m.materialId, m.toLocation!, m.volume15M3, m.massKg);
        break;
      case "adjustment":
        add(m.materialId, m.toLocation!, m.volume15M3, m.massKg);
        break;
    }
  }

  return [...acc.values()].sort((a, b) =>
    a.materialId === b.materialId ? a.locationId.localeCompare(b.locationId) : a.materialId.localeCompare(b.materialId),
  );
}
