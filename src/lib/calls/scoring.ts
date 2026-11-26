import type { CallType } from "./types";

/** Call types where a booking was a possible outcome (spec §7.5 "Booking conversion"). */
const CONVERSION_TYPES: ReadonlySet<CallType> = new Set<CallType>([
  "in_booking", "in_price", "in_consultation", "out_callback", "out_sales",
]);

/** Call types that get a short summary and no grade (spec §7.3). */
export const UNGRADED_TYPES: ReadonlySet<CallType> = new Set<CallType>(["out_reminder", "wrong_number"]);

export function isConversionEligible(t: CallType): boolean {
  return CONVERSION_TYPES.has(t);
}

/** Red-flag calls never score above this. */
export const RED_FLAG_CAP = 40;

/**
 * Weighted mean of the applicable criteria. Criteria with a null score or a weight of 0
 * (or no weight for this call type) drop out and the remaining weights are renormalised.
 * Returns null when nothing is gradable.
 */
export function computeScore(
  criteria: { key: string; score: number | null }[],
  weights: Record<string, number>,
  redFlag: boolean,
): number | null {
  let sum = 0;
  let wsum = 0;
  for (const c of criteria) {
    const w = weights[c.key] ?? 0;
    if (c.score === null || !Number.isFinite(c.score) || w <= 0) continue;
    sum += Math.min(100, Math.max(0, c.score)) * w;
    wsum += w;
  }
  if (wsum === 0) return null;
  const score = Math.round(sum / wsum);
  return redFlag ? Math.min(score, RED_FLAG_CAP) : score;
}
