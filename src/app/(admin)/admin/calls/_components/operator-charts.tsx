import { cn } from "@/lib/utils";
import type { CalendarCell } from "@/lib/calls/operator-view";
import type { OperatorProfile } from "@/lib/calls/metrics";
import type { AdminLocale, AdminStrings } from "../../_i18n/strings";
import { intlLocale, scoreTone } from "./ui";

// Plain inline-SVG / CSS charts for the Оператор screen (no chart dependency). Server-safe.

type O = AdminStrings["callsSection"]["operatorPage"];

const dayFmt = (l: AdminLocale) =>
  new Intl.DateTimeFormat(intlLocale(l), { timeZone: "UTC", day: "numeric", month: "short" });
const ymdUtc = (s: string) => new Date(`${s}T12:00:00Z`);

const CELL_TONE = {
  good: "bg-success-light text-success",
  warn: "bg-warning-light text-warning",
  bad: "bg-error-light text-error",
  none: "bg-champagne text-muted",
} as const;

/** One cell per day, Monday-first rows; coloured by the share of calls where she said her name. */
export function ComplianceCalendar({ weeks, o, locale }: { weeks: CalendarCell[][]; o: O; locale: AdminLocale }) {
  const fmt = dayFmt(locale);
  return (
    <div>
      <div className="grid grid-cols-7 gap-1.5" role="table" aria-label={o.calendarTitle}>
        <div role="row" className="contents">
          {o.weekdays.map((d) => (
            <span key={d} role="columnheader" className="pb-1 text-center text-[11px] text-muted">{d}</span>
          ))}
        </div>
        {weeks.map((week) => (
          <div key={week[0].date} role="row" className="contents">
            {week.map((c) => {
              const tone = c.rate === null ? "none" : scoreTone(Math.round(c.rate * 100));
              const dayNum = Number(c.date.slice(8));
              const label = `${fmt.format(ymdUtc(c.date))}: ${c.calls ? o.calendarCell(c.introduced, c.calls) : o.calendarNoCalls}`;
              if (!c.inPeriod) return <span key={c.date} role="cell" aria-hidden className="aspect-[4/3] rounded-lg" />;
              return (
                <span
                  key={c.date}
                  role="cell"
                  title={label}
                  aria-label={label}
                  data-date={c.date}
                  data-calls={c.calls}
                  data-introduced={c.introduced}
                  className={cn(
                    "relative flex aspect-[4/3] flex-col justify-between rounded-lg px-1.5 py-1",
                    CELL_TONE[tone],
                    c.future && "border border-dashed border-line bg-transparent",
                  )}
                >
                  <span className="text-[10px] leading-none opacity-70 tabular-nums">{dayNum}</span>
                  {c.calls > 0 && (
                    <span className="self-end text-xs font-semibold leading-none tabular-nums">
                      {c.introduced}<span className="font-normal opacity-70">/{c.calls}</span>
                    </span>
                  )}
                </span>
              );
            })}
          </div>
        ))}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
        {([["good", o.calendarHigh], ["warn", o.calendarMid], ["bad", o.calendarLow], ["none", o.calendarNoCalls]] as const).map(([t, l]) => (
          <li key={t} className="inline-flex items-center gap-1.5">
            <span className={cn("size-2.5 rounded-sm", CELL_TONE[t].split(" ")[0])} aria-hidden />
            {l}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Weekly average score (solid) and conversion % (dashed) on one 0–100 axis; 50 and 75 are the tone thresholds. */
export function TrendChart({ trend, o, locale }: { trend: OperatorProfile["trend"]; o: O; locale: AdminLocale }) {
  const W = 640;
  const H = 220;
  const pad = { l: 28, r: 12, t: 12, b: 26 };
  const fmt = dayFmt(locale);
  const n = trend.length;
  const x = (i: number) => pad.l + (n === 1 ? (W - pad.l - pad.r) / 2 : (i * (W - pad.l - pad.r)) / (n - 1));
  const y = (v: number) => pad.t + ((100 - v) * (H - pad.t - pad.b)) / 100;
  const path = (vals: (number | null)[]) => {
    let d = "";
    let pen = false;
    vals.forEach((v, i) => {
      if (v === null) { pen = false; return; }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const score = trend.map((t) => (t.avgScore === null ? null : Math.round(t.avgScore)));
  const conv = trend.map((t) => (t.conversion === null ? null : Math.round(t.conversion * 100)));
  const labelEvery = Math.max(1, Math.ceil(n / 8));

  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={o.trendTitle}>
        {[0, 50, 75, 100].map((g) => (
          <g key={g}>
            <line x1={pad.l} x2={W - pad.r} y1={y(g)} y2={y(g)} className={g === 0 ? "stroke-line" : "stroke-line/60"} strokeDasharray={g === 0 ? undefined : "2 4"} />
            <text x={pad.l - 6} y={y(g) + 3} textAnchor="end" className="fill-muted text-[12px] tabular-nums">{g}</text>
          </g>
        ))}
        <path d={path(conv)} fill="none" className="stroke-main-light" strokeWidth={1.5} strokeDasharray="5 4" />
        <path d={path(score)} fill="none" className="stroke-main" strokeWidth={2} strokeLinejoin="round" />
        {trend.map((t, i) => (
          <g key={t.weekStart}>
            {conv[i] !== null && (
              <circle cx={x(i)} cy={y(conv[i]!)} r={3} className="fill-white stroke-main-light" strokeWidth={1.5}>
                <title>{`${o.weekOf(fmt.format(ymdUtc(t.weekStart)))}: ${o.legendConversion} ${conv[i]}`}</title>
              </circle>
            )}
            {score[i] !== null && (
              <circle cx={x(i)} cy={y(score[i]!)} r={3.5} className="fill-main">
                <title>{`${o.weekOf(fmt.format(ymdUtc(t.weekStart)))}: ${o.legendScore} ${score[i]} · ${t.calls}`}</title>
              </circle>
            )}
            {i % labelEvery === 0 && (
              <text x={x(i)} y={H - 8} textAnchor="middle" className="fill-muted text-[12px]">{fmt.format(ymdUtc(t.weekStart))}</text>
            )}
          </g>
        ))}
      </svg>
      <figcaption className="mt-2 flex gap-5 text-xs text-muted">
        <span className="inline-flex items-center gap-2"><span className="h-0.5 w-5 bg-main" aria-hidden />{o.legendScore}</span>
        <span className="inline-flex items-center gap-2"><span className="h-0 w-5 border-t-[1.5px] border-dashed border-main-light" aria-hidden />{o.legendConversion}</span>
      </figcaption>
    </figure>
  );
}

/** Operator average as a bar with a tick at the team average. */
export function CriteriaCompare({
  rows, titles, o,
}: { rows: OperatorProfile["criteria"]; titles: Map<string, string>; o: O }) {
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r) => {
        const v = Math.round(r.operatorAvg);
        const team = r.teamAvg === null ? null : Math.round(r.teamAvg);
        const diff = team === null ? null : v - team;
        const tone = scoreTone(v);
        return (
          <li key={r.key} className="grid grid-cols-[minmax(0,12rem)_1fr_auto] items-center gap-x-4">
            <span className="truncate text-sm text-ink" title={titles.get(r.key) ?? r.key}>{titles.get(r.key) ?? r.key}</span>
            <span className="relative h-2 rounded-full bg-champagne-darker" aria-hidden>
              <span
                className={cn("absolute inset-y-0 left-0 rounded-full", { good: "bg-success", warn: "bg-warning", bad: "bg-error", none: "bg-line" }[tone])}
                style={{ width: `${v}%` }}
              />
              {team !== null && (
                <span className="absolute -inset-y-1 w-0.5 rounded bg-ink" style={{ left: `calc(${team}% - 1px)` }} title={o.teamMark(String(team))} />
              )}
            </span>
            <span className="w-24 text-right text-sm tabular-nums">
              <span className="font-semibold text-ink">{v}</span>
              {diff !== null && (
                <span className={cn("ml-2 text-xs", diff > 0 ? "text-success" : diff < 0 ? "text-error" : "text-muted")} title={o.teamMark(String(team))}>
                  {diff > 0 ? "+" : diff < 0 ? "−" : "±"}{Math.abs(diff)}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
