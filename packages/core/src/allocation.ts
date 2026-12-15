/**
 * Splitting a tank movement across the grades (and vendors/OMCs) that share it.
 *
 * Operators should not retype quantities: the movement total is known, so the
 * split is derived. Rules:
 *   - one line  → it takes the whole movement;
 *   - two lines → editing one sets the other to the remainder;
 *   - many      → locked lines keep their value, unlocked lines share the
 *                 remainder in proportion to their current values.
 * At least two lines must stay unlocked, otherwise there is nothing left to
 * absorb a change.
 */

export interface SplitLine {
  readonly id: string;
  readonly volumeL: number;
  readonly locked: boolean;
}

export interface SplitResult {
  readonly lines: readonly SplitLine[];
  readonly allocatedL: number;
  readonly remainderL: number;
  readonly ok: boolean;
}

function round(value: number, decimals = 3): number {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}

export function rebalance(lines: readonly SplitLine[], totalL: number, changedId?: string): SplitResult {
  if (lines.length === 0) {
    return { lines: [], allocatedL: 0, remainderL: totalL, ok: totalL === 0 };
  }

  if (lines.length === 1) {
    const only = lines[0]!;
    return { lines: [{ ...only, volumeL: round(totalL) }], allocatedL: totalL, remainderL: 0, ok: true };
  }

  const unlocked = lines.filter((l) => !l.locked && l.id !== changedId);
  const lockedTotal = lines.filter((l) => l.locked).reduce((s, l) => s + l.volumeL, 0);
  const changed = changedId ? lines.find((l) => l.id === changedId) : undefined;

  let pool: SplitLine[];
  let poolTotal: number;

  if (changed) {
    pool = unlocked;
    poolTotal = totalL - lockedTotal - changed.volumeL;
  } else if (unlocked.length > 0) {
    pool = unlocked;
    poolTotal = totalL - lockedTotal;
  } else {
    pool = [];
    poolTotal = 0;
  }

  const next = new Map<string, number>();
  if (pool.length === 0) {
    if (changed) next.set(changed.id, changed.volumeL);
  } else if (pool.length === 1) {
    next.set(pool[0]!.id, round(poolTotal));
  } else {
    const weight = pool.reduce((s, l) => s + Math.max(0, l.volumeL), 0);
    let assigned = 0;
    pool.forEach((line, index) => {
      const share =
        weight > 0
          ? (Math.max(0, line.volumeL) / weight) * poolTotal
          : poolTotal / pool.length;
      const value = index === pool.length - 1 ? poolTotal - assigned : round(share);
      assigned += value;
      next.set(line.id, round(value));
    });
  }

  const result = lines.map((line) => ({ ...line, volumeL: next.get(line.id) ?? line.volumeL }));
  const allocatedL = result.reduce((s, l) => s + l.volumeL, 0);
  return {
    lines: result,
    allocatedL,
    remainderL: round(totalL - allocatedL),
    ok: Math.abs(totalL - allocatedL) <= 0.01,
  };
}

/** True when enough lines are editable to absorb a change. */
export function canLock(lines: readonly SplitLine[]): boolean {
  return lines.filter((l) => !l.locked).length > 2;
}
