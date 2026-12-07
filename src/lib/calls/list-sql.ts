import { REFUSAL_OUTCOMES } from "./refusal";
import type { CallOutcome, CallType } from "./types";

/** Row-level filters of the Дзвінки list and its CSV (the period is passed separately as [from, to)). */
export interface CallListConditions {
  /** Only analysed (status = done) calls. */
  onlyDone: boolean;
  /** Operator uuid, or "none" for calls without an individual operator. */
  operator?: string;
  type?: CallType;
  outcome?: CallOutcome;
  refusal?: string;
  objection?: string;
  scoreMin?: number;
  scoreMax?: number;
  redFlag?: boolean;
  needsReview?: boolean;
}

/** Joins every list/export query uses; the WHERE refers to `c` (calls) and `a` (latest analysis). */
const FROM_JOINS = `FROM calls c
LEFT JOIN call_operators o ON o.id = c.operator_id
LEFT JOIN call_analyses a ON a.call_id = c.id AND a.is_latest`;

/**
 * The one WHERE clause shared by the list and the CSV export, fully parameterised ($1..$n).
 * Optional filters use `$n IS NULL OR …`, so the text is the same for every filter object.
 */
export function callFilterWhere(from: Date, to: Date, f: CallListConditions): { clause: string; params: unknown[] } {
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  const op = p(f.operator ?? null);
  const refusal = p(f.refusal ?? null);
  const clause = [
    `c.started_at >= ${p(from.toISOString())}::timestamptz AND c.started_at < ${p(to.toISOString())}::timestamptz`,
    `(${p(f.onlyDone)}::boolean = false OR c.status = 'done')`,
    `(${op}::text IS NULL
      OR (${op}::text = 'none' AND (c.operator_id IS NULL OR c.attribution_method = 'unknown'))
      OR (${op}::text <> 'none' AND c.operator_id::text = ${op}::text AND c.attribution_method <> 'unknown'))`,
    `(${p(f.type ?? null)}::text IS NULL OR c.call_type = $${params.length}::text)`,
    `(${p(f.outcome ?? null)}::text IS NULL OR c.outcome = $${params.length}::text)`,
    // Same predicate as the overview's "Чому не записались" count (refusal.ts).
    `(${refusal}::text IS NULL OR (c.outcome = ANY(${p([...REFUSAL_OUTCOMES])}::text[])
      AND a.result->'refusalReason'->>'category' = ${refusal}::text))`,
    `(${p(f.objection ?? null)}::text IS NULL OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(COALESCE(a.result->'objections', '[]'::jsonb)) x
      WHERE x->>'category' = $${params.length}::text))`,
    `(${p(f.scoreMin ?? null)}::int IS NULL OR c.score >= $${params.length}::int)`,
    `(${p(f.scoreMax ?? null)}::int IS NULL OR c.score <= $${params.length}::int)`,
    `(${p(f.redFlag ?? false)}::boolean = false OR c.red_flag)`,
    `(${p(f.needsReview ?? false)}::boolean = false OR c.needs_review)`,
  ].join("\n  AND ");
  return { clause, params };
}

export function listCallsQuery(from: Date, to: Date, f: CallListConditions, limit: number, offset: number) {
  const w = callFilterWhere(from, to, f);
  const n = w.params.length;
  return {
    text: `SELECT c.id, c.started_at, c.direction, c.billsec, c.status, c.operator_id, o.name AS operator_name,
  c.attribution_method, c.call_type, c.outcome, c.score, c.verdict, c.red_flag, c.needs_review,
  count(*) OVER() AS total
${FROM_JOINS}
WHERE ${w.clause}
ORDER BY c.started_at DESC
LIMIT $${n + 1} OFFSET $${n + 2}`,
    params: [...w.params, limit, offset],
  };
}

/** Same selection as the list (same WHERE), as many rows as `limit`, with the CSV columns. */
export function exportCallsQuery(from: Date, to: Date, f: CallListConditions, limit: number) {
  const w = callFilterWhere(from, to, f);
  return {
    text: `SELECT c.started_at, c.direction, o.name AS operator_name, c.attribution_method, c.call_type, c.outcome, c.score,
  c.introduced_name, c.verdict, c.external_number
${FROM_JOINS}
WHERE ${w.clause}
ORDER BY c.started_at DESC
LIMIT $${w.params.length + 1}`,
    params: [...w.params, limit],
  };
}

/** Count only (for a page past the end, where the windowed count has no row to ride on). */
export function countCallsQuery(from: Date, to: Date, f: CallListConditions) {
  const w = callFilterWhere(from, to, f);
  return { text: `SELECT count(*) AS total\n${FROM_JOINS}\nWHERE ${w.clause}`, params: w.params };
}
