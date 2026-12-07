import { CALL_OUTCOMES, CALL_TYPES, OBJECTION_CATEGORIES, REFUSAL_CATEGORIES } from "./analysis-schema";
import type { CallOutcome, CallType } from "./types";
import type { CallListConditions } from "./list-sql";

/** Filters of the Дзвінки list (and the overview period), all carried in the URL query. */
export interface CallListFilter {
  /** "all" = whole history (the list's default); the overview defaults to "week". */
  period: "all" | "week" | "month" | "custom";
  /** YYYY-MM-DD (Kyiv), only with period = custom; `to` is inclusive. */
  from?: string;
  to?: string;
  /** Operator uuid, or "none" for calls without an individual operator. */
  operator?: string;
  type?: CallType;
  outcome?: CallOutcome;
  refusal?: (typeof REFUSAL_CATEGORIES)[number];
  objection?: (typeof OBJECTION_CATEGORIES)[number];
  scoreMin?: number;
  scoreMax?: number;
  redFlag: boolean;
  needsReview: boolean;
  /** Also show calls that were not analysed (metadata only, queued, skipped). */
  all: boolean;
  page: number;
}

export const PAGE_SIZE = 50;

type Params = Record<string, string | string[] | undefined>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v) || undefined;

function oneOf<T extends string>(list: readonly T[], v: string | undefined): T | undefined {
  return v !== undefined && (list as readonly string[]).includes(v) ? (v as T) : undefined;
}

function score(v: string | undefined): number | undefined {
  if (v === undefined || !/^-?\d{1,4}$/.test(v)) return undefined;
  return Math.min(100, Math.max(0, Number(v)));
}

export function parseCallListFilter(p: Params, defaultPeriod: "week" | "all" = "week"): CallListFilter {
  const from = first(p.from);
  const to = first(p.to);
  const rawPeriod = first(p.period) ?? (from || to ? "custom" : defaultPeriod);
  const f: CallListFilter = { period: defaultPeriod, redFlag: false, needsReview: false, all: false, page: 1 };

  if (rawPeriod === "month" || rawPeriod === "week" || rawPeriod === "all") f.period = rawPeriod;
  if (rawPeriod === "custom" && from && to && YMD_RE.test(from) && YMD_RE.test(to) && from <= to) {
    Object.assign(f, { period: "custom", from, to });
  }

  const op = first(p.operator);
  if (op && (op === "none" || UUID_RE.test(op))) f.operator = op;
  const type = oneOf(CALL_TYPES, first(p.type));
  if (type) f.type = type;
  const outcome = oneOf(CALL_OUTCOMES, first(p.outcome));
  if (outcome) f.outcome = outcome;
  const refusal = oneOf(REFUSAL_CATEGORIES, first(p.refusal));
  if (refusal) f.refusal = refusal;
  const objection = oneOf(OBJECTION_CATEGORIES, first(p.objection));
  if (objection) f.objection = objection;

  let lo = score(first(p.scoreMin));
  let hi = score(first(p.scoreMax));
  if (lo !== undefined && hi !== undefined && lo > hi) [lo, hi] = [hi, lo];
  if (lo !== undefined) f.scoreMin = lo;
  if (hi !== undefined) f.scoreMax = hi;

  f.redFlag = first(p.redFlag) === "1";
  f.needsReview = first(p.needsReview) === "1";
  f.all = first(p.all) === "1";
  const page = Number(first(p.page));
  f.page = Number.isInteger(page) && page >= 1 ? Math.min(page, 10_000) : 1;
  return f;
}

/**
 * Query string (no leading "?") for the filter with `overrides` applied. Defaults are omitted, except
 * `period`: it is always written, because the list and the overview default to different periods.
 * Overriding any filter (without an explicit `page`) resets the page, since the result set changes.
 */
export function callListQuery(f: CallListFilter, overrides: Partial<CallListFilter> = {}): string {
  const next: CallListFilter = { ...f, ...overrides };
  const changesResults = Object.keys(overrides).some((k) => k !== "page");
  if (changesResults && !("page" in overrides)) next.page = 1;
  const q = new URLSearchParams();
  q.set("period", next.period);
  if (next.period === "custom" && next.from && next.to) {
    q.set("from", next.from);
    q.set("to", next.to);
  }
  for (const k of ["operator", "type", "outcome", "refusal", "objection"] as const) {
    if (next[k]) q.set(k, next[k] as string);
  }
  if (next.scoreMin !== undefined) q.set("scoreMin", String(next.scoreMin));
  if (next.scoreMax !== undefined) q.set("scoreMax", String(next.scoreMax));
  if (next.redFlag) q.set("redFlag", "1");
  if (next.needsReview) q.set("needsReview", "1");
  if (next.all) q.set("all", "1");
  if (next.page > 1) q.set("page", String(next.page));
  return q.toString();
}

/** Row conditions for listCalls / fetchCallsForExport (the period is resolved separately via periodRange). */
export function listConditions(f: CallListFilter): CallListConditions {
  return {
    onlyDone: !f.all, operator: f.operator, type: f.type, outcome: f.outcome, refusal: f.refusal, objection: f.objection,
    scoreMin: f.scoreMin, scoreMax: f.scoreMax, redFlag: f.redFlag, needsReview: f.needsReview,
  };
}
