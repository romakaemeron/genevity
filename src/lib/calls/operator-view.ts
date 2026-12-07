import { kyivDateStr, kyivMidnight, kyivWeekStartStr, type OperatorProfile } from "./metrics";

// Pure view helpers for the Оператор screen (no DB access).

export interface CalendarCell {
  date: string; // YYYY-MM-DD, Kyiv
  inPeriod: boolean;
  future: boolean;
  calls: number;
  introduced: number;
  /** introduced / calls; null on a day without calls. */
  rate: number | null;
}

const ymd = (s: string): [number, number, number] => s.split("-").map(Number) as [number, number, number];
const addDays = (s: string, n: number): string => {
  const [y, m, d] = ymd(s);
  return kyivDateStr(new Date(kyivMidnight(y, m, d + n).getTime() + 12 * 3_600_000));
};

/**
 * Monday-first weeks covering [range.from, range.to), one cell per calendar day, filled with this
 * operator's rows from getIntroCompliance (same numbers, no recomputation).
 */
export function complianceCalendar(
  range: { from: Date; to: Date },
  entries: { date: string; operatorId: string; calls: number; introduced: number }[],
  operatorId: string,
  now: Date,
): CalendarCell[][] {
  const first = kyivDateStr(range.from);
  const last = kyivDateStr(new Date(range.to.getTime() - 1));
  const today = kyivDateStr(now);
  const byDate = new Map(entries.filter((e) => e.operatorId === operatorId).map((e) => [e.date, e]));
  const weeks: CalendarCell[][] = [];
  let day = kyivWeekStartStr(range.from);
  while (day <= last) {
    const week: CalendarCell[] = [];
    for (let i = 0; i < 7; i++) {
      const e = byDate.get(day);
      const calls = e?.calls ?? 0;
      const introduced = e?.introduced ?? 0;
      week.push({
        date: day, inPeriod: day >= first && day <= last, future: day > today,
        calls, introduced, rate: calls ? introduced / calls : null,
      });
      day = addDays(day, 1);
    }
    weeks.push(week);
  }
  return weeks;
}

type TrendPoint = OperatorProfile["trend"][number];

/** First vs last week with a value (score or conversion); null with fewer than two such weeks. */
export function trendChange(trend: TrendPoint[], field: "avgScore" | "conversion"): { first: number; last: number; delta: number } | null {
  const vals = trend.map((t) => t[field]).filter((v): v is number => v !== null);
  if (vals.length < 2) return null;
  const first = vals[0];
  const last = vals[vals.length - 1];
  return { first, last, delta: last - first };
}

type CritRow = OperatorProfile["criteria"][number];

/** Strongest (above the team) and weakest (below the team) criterion by the gap to the team average. */
export function compareCriteria(rows: CritRow[]): { best: CritRow | null; worst: CritRow | null } {
  const withTeam = rows.filter((r) => r.teamAvg !== null);
  const gap = (r: CritRow) => r.operatorAvg - (r.teamAvg as number);
  const sorted = [...withTeam].sort((a, b) => gap(b) - gap(a));
  const best = sorted[0] && gap(sorted[0]) > 0 ? sorted[0] : null;
  const lastRow = sorted[sorted.length - 1];
  const worst = lastRow && gap(lastRow) < 0 ? lastRow : null;
  return { best, worst };
}

/** The profile's default period: the last 8 Kyiv weeks, from a Monday to today (inclusive). */
export function defaultProfileRange(now: Date): { from: string; to: string } {
  return { from: addDays(kyivWeekStartStr(now), -49), to: kyivDateStr(now) };
}
