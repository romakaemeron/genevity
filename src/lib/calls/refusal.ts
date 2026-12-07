import type { CallOutcome } from "./types";

/**
 * "Чому не записались": a call counts under its refusal category only when it ended without a booking.
 * The single definition for the overview count (metrics.ts) and the list's `refusal=` filter (list-sql.ts).
 */
export const REFUSAL_OUTCOMES = ["not_booked", "callback_agreed"] as const satisfies readonly CallOutcome[];

export function countsAsRefusal(outcome: CallOutcome | null, category: string | null): boolean {
  return !!category && outcome !== null && (REFUSAL_OUTCOMES as readonly string[]).includes(outcome);
}
