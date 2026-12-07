import {
  fetchCallAggRows, fetchLineCounts, getWeeklyBriefing, type CallAggRow,
} from "@/lib/db/queries/calls";
import { loadCriteria } from "./criteria";
import { isConversionEligible } from "./scoring";
import { countsAsRefusal } from "./refusal";
import { getCallsSettings } from "./settings";
import type { CallOutcome, CallType } from "./types";

// ---------------------------------------------------------------------------
// Kyiv-aligned time helpers
// ---------------------------------------------------------------------------

const TZ = "Europe/Kyiv";
const partsFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function kyivParts(d: Date) {
  const p = Object.fromEntries(partsFmt.formatToParts(d).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}

function offsetMs(d: Date): number {
  const p = kyivParts(d);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(d.getTime() / 1000) * 1000;
}

/** Instant of 00:00 Kyiv on the given calendar date (month/day may overflow, Date.UTC normalises). */
export function kyivMidnight(y: number, m: number, d: number): Date {
  const guess = Date.UTC(y, m - 1, d);
  const first = guess - offsetMs(new Date(guess));
  return new Date(guess - offsetMs(new Date(first)));
}

const pad = (n: number) => String(n).padStart(2, "0");

/** YYYY-MM-DD of the Kyiv calendar day containing `d`. */
export function kyivDateStr(d: Date): string {
  const p = kyivParts(d);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
}

/** Monday (YYYY-MM-DD, Kyiv) of the week containing `d`. */
export function kyivWeekStartStr(d: Date): string {
  const p = kyivParts(d);
  const wd = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay(); // 0=Sun
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d - ((wd + 6) % 7)));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}

export interface PeriodRange { from: Date; to: Date; prevFrom: Date; prevTo: Date }

function parseYmd(s: string | undefined): [number, number, number] | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s ?? "");
  return m ? [+m[1], +m[2], +m[3]] : null;
}

/** Kyiv-aligned period [from, to) plus the equally long period right before it. Custom `to` is inclusive. */
export function periodRange(kind: "all" | "week" | "month" | "custom", now: Date, from?: string, to?: string): PeriodRange {
  if (kind === "all") {
    // Whole history: from before the first synced call up to tomorrow; no previous period to compare.
    const start = new Date("2020-01-01T00:00:00Z");
    return { from: start, to: new Date(now.getTime() + 86_400_000), prevFrom: start, prevTo: start };
  }
  if (kind === "custom") {
    const f = parseYmd(from);
    const t = parseYmd(to);
    if (f && t) {
      const days = Math.round((Date.UTC(t[0], t[1] - 1, t[2]) - Date.UTC(f[0], f[1] - 1, f[2])) / 86_400_000) + 1;
      if (days >= 1) {
        const start = kyivMidnight(f[0], f[1], f[2]);
        return {
          from: start,
          to: kyivMidnight(t[0], t[1], t[2] + 1),
          prevFrom: kyivMidnight(f[0], f[1], f[2] - days),
          prevTo: start,
        };
      }
    }
    kind = "week";
  }
  const p = kyivParts(now);
  if (kind === "month") {
    const start = kyivMidnight(p.y, p.m, 1);
    return { from: start, to: kyivMidnight(p.y, p.m + 1, 1), prevFrom: kyivMidnight(p.y, p.m - 1, 1), prevTo: start };
  }
  const wd = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
  const mon = p.d - ((wd + 6) % 7);
  const start = kyivMidnight(p.y, p.m, mon);
  return { from: start, to: kyivMidnight(p.y, p.m, mon + 7), prevFrom: kyivMidnight(p.y, p.m, mon - 7), prevTo: start };
}

// ---------------------------------------------------------------------------
// Pure aggregation
// ---------------------------------------------------------------------------

export interface Conversion { all: number | null; in: number | null; out: number | null; eligible: number }
type ConvRow = { callType: CallType | null; graded: boolean; outcome: CallOutcome | null };

const ratio = (num: number, den: number): number | null => (den === 0 ? null : num / den);
const mean = (xs: number[]): number | null => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length);

const eligibleRows = (rows: ConvRow[]) =>
  rows.filter((r) => r.callType !== null && r.graded && isConversionEligible(r.callType));

/** booked / (conversion-eligible AND graded), overall and per direction (direction from the type prefix). */
export function summariseConversion(rows: ConvRow[]): Conversion {
  const el = eligibleRows(rows);
  const booked = (xs: ConvRow[]) => xs.filter((r) => r.outcome === "booked").length;
  const ins = el.filter((r) => !r.callType!.startsWith("out_"));
  const outs = el.filter((r) => r.callType!.startsWith("out_"));
  return {
    all: ratio(booked(el), el.length),
    in: ratio(booked(ins), ins.length),
    out: ratio(booked(outs), outs.length),
    eligible: el.length,
  };
}

function callbackRate(rows: ConvRow[]): number | null {
  const el = eligibleRows(rows);
  return ratio(el.filter((r) => r.outcome === "callback_agreed").length, el.length);
}

export interface CallListItem {
  id: string; startedAt: Date; operatorId: string | null; operatorName: string | null;
  attributionMethod: CallRowAttr; callType: CallType | null; outcome: CallOutcome | null;
  score: number | null; verdict: string | null; redFlag: boolean; needsReview: boolean;
}
type CallRowAttr = CallAggRow["attributionMethod"];

function toItem(r: CallAggRow): CallListItem {
  return {
    id: r.id, startedAt: r.startedAt, operatorId: r.operatorId, operatorName: r.operatorName,
    attributionMethod: r.attributionMethod, callType: r.callType, outcome: r.outcome, score: r.score,
    verdict: r.verdict, redFlag: r.redFlag, needsReview: r.needsReview,
  };
}

export interface Summary {
  calls: number; conversion: Conversion; callbackRate: number | null; avgScore: number | null; introRate: number | null;
}

/**
 * One definition of "introduced" for the Overview and the calendar. A call counts for the operator whose
 * greeting it was: `missed_intro_by` when set (the shift owner who stayed silent), else the attributed operator.
 * Calls without an operator are excluded; introduced = introduced_name === true.
 */
const introTarget = (r: CallAggRow): string | null =>
  r.attributionMethod === "unknown" ? null : (r.missedIntroBy ?? r.operatorId);

function introRateFor(rows: CallAggRow[], operatorId: string | null): number | null {
  const mine = rows.filter((r) => {
    const t = introTarget(r);
    return t !== null && (operatorId === null || t === operatorId);
  });
  return ratio(mine.filter((r) => r.introducedName === true).length, mine.length);
}

function summarise(rows: CallAggRow[], introRate: number | null = introRateFor(rows, null)): Summary {
  return {
    calls: rows.length,
    conversion: summariseConversion(rows),
    callbackRate: callbackRate(rows),
    avgScore: mean(rows.filter((r) => r.graded && r.score !== null).map((r) => r.score as number)),
    introRate,
  };
}

export interface OperatorSummary extends Summary {
  operatorId: string; name: string;
  /** Criterion key with the lowest average score for this operator (null when nothing was scored). */
  topWeakness: string | null;
}

const individual = (rows: CallAggRow[]) => rows.filter((r) => r.attributionMethod !== "unknown" && r.operatorId !== null);

function criteriaAvgs(rows: CallAggRow[]): Map<string, number> {
  const acc = new Map<string, number[]>();
  for (const r of rows) for (const c of r.criteria) if (c.score !== null) (acc.get(c.key) ?? acc.set(c.key, []).get(c.key)!).push(c.score);
  return new Map([...acc].map(([k, v]) => [k, mean(v) as number]));
}

function operatorSummaries(rows: CallAggRow[]): OperatorSummary[] {
  const by = new Map<string, CallAggRow[]>();
  for (const r of individual(rows)) (by.get(r.operatorId!) ?? by.set(r.operatorId!, []).get(r.operatorId!)!).push(r);
  return [...by].map(([operatorId, rs]) => {
    const avgs = [...criteriaAvgs(rs)].sort((a, b) => a[1] - b[1]);
    return { operatorId, name: rs[0].operatorName ?? "—", ...summarise(rs, introRateFor(individual(rows), operatorId)), topWeakness: avgs[0]?.[0] ?? null };
  }).sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name));
}

function groupIds<T extends string>(pairs: [T, string][]): { category: T; count: number; callIds: string[] }[] {
  const m = new Map<T, string[]>();
  for (const [k, id] of pairs) (m.get(k) ?? m.set(k, []).get(k)!).push(id);
  return [...m].map(([category, callIds]) => ({ category, count: callIds.length, callIds }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));
}

const byScore = (dir: 1 | -1) => (a: CallAggRow, b: CallAggRow) =>
  dir * ((a.score as number) - (b.score as number)) || b.startedAt.getTime() - a.startedAt.getTime();

export interface PeriodTotals {
  answered: number; analysed: number; conversion: Conversion; callbackRate: number | null; avgScore: number | null; missed: number;
}

export interface Overview extends PeriodTotals {
  prev: PeriodTotals;
  operators: OperatorSummary[];
  refusalReasons: { category: string; count: number; callIds: string[] }[];
  objections: { category: string; count: number; handledPct: number; callIds: string[] }[];
  best: CallListItem[];
  worst: CallListItem[];
  unnamedUnknown: number;
  briefing: string | null;
}

function totals(rows: CallAggRow[], counts: { answered: number; missed: number }): PeriodTotals {
  const s = summarise(rows);
  return {
    answered: counts.answered, analysed: rows.length, conversion: s.conversion,
    callbackRate: s.callbackRate, avgScore: s.avgScore, missed: counts.missed,
  };
}

export function shapeOverview(
  rows: CallAggRow[], prevRows: CallAggRow[],
  counts: { answered: number; missed: number }, prevCounts: { answered: number; missed: number },
  briefing: string | null,
): Overview {
  const refusals = groupIds(
    rows.filter((r) => countsAsRefusal(r.outcome, r.refusalCategory))
      .map((r) => [r.refusalCategory as string, r.id] as [string, string]),
  );
  const handled = new Map<string, number>();
  const obj = groupIds(rows.flatMap((r) => r.objections.map((o) => {
    if (o.handled) handled.set(o.category, (handled.get(o.category) ?? 0) + 1);
    return [o.category, r.id] as [string, string];
  })));
  const scored = rows.filter((r) => r.graded && r.score !== null);
  const best = [...scored].sort(byScore(-1)).slice(0, 3);
  const bestIds = new Set(best.map((r) => r.id));
  const worst = [...scored].filter((r) => !bestIds.has(r.id)).sort(byScore(1)).slice(0, 3);
  return {
    ...totals(rows, counts),
    prev: totals(prevRows, prevCounts),
    operators: operatorSummaries(rows),
    refusalReasons: refusals,
    // callIds may repeat when one call has two objections of a category: dedupe, count stays per objection.
    objections: obj.map((o) => ({
      category: o.category, count: o.count, handledPct: (handled.get(o.category) ?? 0) / o.count,
      callIds: [...new Set(o.callIds)],
    })),
    best: best.map(toItem),
    worst: worst.map(toItem),
    unnamedUnknown: rows.filter((r) => r.attributionMethod === "unknown").length,
    briefing,
  };
}

/** The briefing belongs to a full Mon..Mon Kyiv week only. Returns that Monday (YYYY-MM-DD) or null. */
function briefingWeek(r: PeriodRange): string | null {
  const mon = kyivWeekStartStr(r.from);
  if (kyivDateStr(r.from) !== mon) return null;
  const [y, m, d] = parseYmd(mon)!;
  return kyivMidnight(y, m, d + 7).getTime() === r.to.getTime() ? mon : null;
}

export async function getOverview(r: PeriodRange): Promise<Overview> {
  const settings = await getCallsSettings();
  const week = briefingWeek(r);
  const [rows, prevRows, counts, prevCounts, briefing] = await Promise.all([
    fetchCallAggRows(r.from, r.to),
    fetchCallAggRows(r.prevFrom, r.prevTo),
    fetchLineCounts(settings.lines, r.from, r.to),
    fetchLineCounts(settings.lines, r.prevFrom, r.prevTo),
    week ? getWeeklyBriefing(week) : Promise.resolve(null),
  ]);
  return shapeOverview(rows, prevRows, counts, prevCounts, briefing);
}

// ---------------------------------------------------------------------------
// Operator profile
// ---------------------------------------------------------------------------

export interface Habit { key: string; title: string; count: number; total: number; callIds: string[]; example?: string }
const HABIT_BELOW = 60;
const HABIT_MIN_COUNT = 2;

/** Criteria the operator repeatedly scores low on (< 60, at least 2 calls), most frequent first. */
function deriveHabits(mine: CallAggRow[], titles: Map<string, string>): Habit[] {
  const per = new Map<string, { total: number; low: { id: string; score: number }[] }>();
  for (const r of mine) {
    if (!r.graded) continue;
    for (const c of r.criteria) {
      if (c.score === null) continue;
      const e = per.get(c.key) ?? { total: 0, low: [] };
      e.total++;
      if (c.score < HABIT_BELOW) e.low.push({ id: r.id, score: c.score });
      per.set(c.key, e);
    }
  }
  return [...per].filter(([, e]) => e.low.length >= HABIT_MIN_COUNT)
    .sort((a, b) => b[1].low.length - a[1].low.length || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([key, e]) => ({
      key, title: titles.get(key) ?? key, count: e.low.length, total: e.total,
      callIds: [...e.low].sort((x, y) => x.score - y.score).slice(0, 3).map((x) => x.id),
    }));
}

export interface OperatorProfile {
  summary: OperatorSummary | null;
  trend: { weekStart: string; calls: number; avgScore: number | null; conversion: number | null }[];
  criteria: { key: string; operatorAvg: number; teamAvg: number | null }[];
  habits: Habit[];
  calls: CallListItem[];
}

export function shapeOperatorProfile(operatorId: string, all: CallAggRow[], titles: Map<string, string> = new Map()): OperatorProfile {
  const mine = individual(all).filter((r) => r.operatorId === operatorId);
  const summary = operatorSummaries(mine)[0] ?? null;

  const weeks = new Map<string, CallAggRow[]>();
  for (const r of mine) {
    const w = kyivWeekStartStr(r.startedAt);
    (weeks.get(w) ?? weeks.set(w, []).get(w)!).push(r);
  }
  const trend = [...weeks].sort((a, b) => a[0].localeCompare(b[0])).map(([weekStart, rs]) => {
    const s = summarise(rs);
    return { weekStart, calls: rs.length, avgScore: s.avgScore, conversion: s.conversion.all };
  });

  const mineAvg = criteriaAvgs(mine);
  const teamAvg = criteriaAvgs(all);
  const criteria = [...mineAvg].map(([key, operatorAvg]) => ({ key, operatorAvg, teamAvg: teamAvg.get(key) ?? null }))
    .sort((a, b) => a.key.localeCompare(b.key));

  const habits = deriveHabits(mine, titles);

  const calls = [...mine].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime()).map(toItem);
  return { summary, trend, criteria, habits, calls };
}

export async function getOperatorProfile(operatorId: string, r: PeriodRange): Promise<OperatorProfile> {
  const [rows, defs] = await Promise.all([fetchCallAggRows(r.from, r.to), loadCriteria()]);
  return shapeOperatorProfile(operatorId, rows, new Map(defs.map((d) => [d.key, d.title])));
}

// ---------------------------------------------------------------------------
// Introduction compliance
// ---------------------------------------------------------------------------

export function shapeIntroCompliance(
  operatorId: string | null, rows: CallAggRow[],
): { date: string; operatorId: string; calls: number; introduced: number }[] {
  const m = new Map<string, { date: string; operatorId: string; calls: number; introduced: number }>();
  for (const r of rows) {
    const target = introTarget(r);
    if (target === null || (operatorId && target !== operatorId)) continue;
    const date = kyivDateStr(r.startedAt);
    const key = `${date}|${target}`;
    const e = m.get(key) ?? { date, operatorId: target, calls: 0, introduced: 0 };
    e.calls++;
    if (r.introducedName === true) e.introduced++;
    m.set(key, e);
  }
  return [...m.values()].sort((a, b) => a.date.localeCompare(b.date) || a.operatorId.localeCompare(b.operatorId));
}

export async function getIntroCompliance(operatorId: string | null, r: PeriodRange) {
  return shapeIntroCompliance(operatorId, await fetchCallAggRows(r.from, r.to));
}
