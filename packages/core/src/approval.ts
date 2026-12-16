/**
 * Who has to sign off a dip document, and whether a transfer pair balances.
 *
 * Both rules live here because they are policy, not plumbing: the API asks this
 * module rather than re-deriving the answer in a route handler.
 */

export interface ApprovalInput {
  /** Movement code, used only to explain the decision. */
  readonly movementCode?: string;
  /** The movement type itself demands a supervisor (loss, gain, adjustment). */
  readonly movementRequiresApproval: boolean;
  /** Variance carried by the document, in percent. */
  readonly lossPct: number;
  /** Setting `approval_required_above_pct`; zero or less disables the threshold. */
  readonly thresholdPct: number;
  /** Amending a posted document always needs approval. */
  readonly amended?: boolean;
}

export interface ApprovalDecision {
  readonly required: boolean;
  /** Why approval is needed, in words an operator can act on. Null when not required. */
  readonly reason: string | null;
}

export function requiresApproval(input: ApprovalInput): ApprovalDecision {
  if (input.amended) {
    return { required: true, reason: "an amendment to a posted document needs a second pair of eyes" };
  }
  if (input.movementRequiresApproval) {
    const code = input.movementCode ? `${input.movementCode} ` : "this ";
    return { required: true, reason: `${code}movements always need a supervisor's approval` };
  }
  const variance = Math.abs(input.lossPct);
  if (input.thresholdPct > 0 && variance > input.thresholdPct) {
    return {
      required: true,
      reason: `variance ${variance.toFixed(2)}% is beyond the ${input.thresholdPct}% approval threshold`,
    };
  }
  return { required: false, reason: null };
}

export interface TransferCheck {
  /** Positive when more left the source than arrived at the destination. */
  readonly imbalanceL: number;
  /** Imbalance as a percentage of the larger side. */
  readonly variancePct: number;
  readonly ok: boolean;
}

/**
 * A transfer is one movement seen from two tanks: whatever leaves one must arrive
 * in the other. The two sides are recorded from their own dips, so they will never
 * match to the litre — this says whether the gap is small enough to accept.
 */
export function transferVariance(sourceL: number, destL: number, tolerancePct: number): TransferCheck {
  const out = Math.abs(sourceL);
  const into = Math.abs(destL);
  const imbalanceL = out - into;
  const base = Math.max(out, into);
  const variancePct = base > 0 ? (Math.abs(imbalanceL) / base) * 100 : 0;
  return { imbalanceL, variancePct, ok: variancePct <= Math.max(tolerancePct, 0) };
}
