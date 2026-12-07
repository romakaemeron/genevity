import Link from "next/link";
import { requireCallsPage } from "@/lib/auth/calls-access";
import { getOverview, kyivDateStr, periodRange, type OperatorSummary, type Overview } from "@/lib/calls/metrics";
import { callListQuery, parseCallListFilter, type CallListFilter } from "@/lib/calls/list-filter";
import { loadCriteria } from "@/lib/calls/criteria";
import { cn } from "@/lib/utils";
import { getAdminLocale, getAdminStrings } from "../_i18n/server";
import type { AdminLocale, AdminStrings } from "../_i18n/strings";
import PeriodSwitch from "./_components/period-switch";
import { CallLine, fmtDateTime, fmtDay, Panel, pct, toneText } from "./_components/ui";

export const dynamic = "force-dynamic";

type S = AdminStrings["callsSection"];
type Search = Promise<Record<string, string | string[] | undefined>>;

/** Огляд: conclusion first — briefing, KPIs, operators side by side, reasons, best/worst calls. */
export default async function CallsOverviewPage({ searchParams }: { searchParams: Search }) {
  await requireCallsPage();
  const filter = parseCallListFilter(await searchParams);
  const range = periodRange(filter.period, new Date(), filter.from, filter.to);
  const [ov, criteria, t, locale] = await Promise.all([getOverview(range), loadCriteria(), getAdminStrings(), getAdminLocale()]);
  const s = t.callsSection;
  const o = s.overviewPage;
  const titles = new Map(criteria.map((c) => [c.key, c.title]));
  const lastDay = new Date(range.to.getTime() - 1);
  // Links into the list keep the period exactly (custom dates included).
  const periodOnly: CallListFilter = { ...filter, period: "custom", from: kyivDateStr(range.from), to: kyivDateStr(lastDay) };
  const listHref = (over: Partial<CallListFilter> = {}) => `/admin/calls/list?${callListQuery(periodOnly, over)}`;
  const periodQs = callListQuery(filter, {});

  return (
    <div className="mx-auto w-full max-w-6xl px-8 pb-16 pt-8">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-heading text-3xl text-ink">{o.title}</h1>
          <p className="mt-1 text-sm text-muted">
            {o.subtitle(fmtDay(range.from, locale), fmtDay(lastDay, locale, true))}
          </p>
        </div>
        <PeriodSwitch
          basePath="/admin/calls"
          filter={filter}
          s={s}
          defaultFrom={kyivDateStr(range.from)}
          defaultTo={kyivDateStr(lastDay)}
        />
      </header>

      <Briefing ov={ov} filter={filter} s={s} />

      <Kpis ov={ov} s={s} />

      <OperatorsCard ops={ov.operators} titles={titles} s={s} periodQs={periodQs} />

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Panel
          title={o.refusalsTitle}
          lead={ov.refusalReasons[0] ? o.refusalsLead(s.refusal[ov.refusalReasons[0].category] ?? ov.refusalReasons[0].category, ov.refusalReasons[0].count) : undefined}
        >
          {ov.refusalReasons.length === 0 ? (
            <p className="text-sm text-muted">{o.refusalsEmpty}</p>
          ) : (
            <CountList
              items={ov.refusalReasons.map((r) => ({
                key: r.category, label: s.refusal[r.category] ?? r.category, count: r.count,
                href: listHref({ refusal: r.category as CallListFilter["refusal"] }),
              }))}
            />
          )}
        </Panel>
        <Panel title={o.objectionsTitle} lead={objectionsLead(ov, o)}>
          {ov.objections.length === 0 ? (
            <p className="text-sm text-muted">{o.objectionsEmpty}</p>
          ) : (
            <CountList
              items={ov.objections.map((x) => ({
                key: x.category, label: s.objection[x.category] ?? x.category, count: x.count,
                note: o.handled(pct(x.handledPct)),
                href: listHref({ objection: x.category as CallListFilter["objection"] }),
              }))}
            />
          )}
        </Panel>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <CallsPanel title={o.bestTitle} calls={ov.best} s={s} locale={locale} />
        <CallsPanel title={o.worstTitle} calls={ov.worst} s={s} locale={locale} />
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 text-sm">
        {ov.unnamedUnknown > 0 ? (
          <Link href="/admin/calls/settings?tab=review" className="text-muted underline-offset-4 hover:text-ink hover:underline">
            {o.unnamed(ov.unnamedUnknown)}
          </Link>
        ) : <span />}
        <Link href={listHref()} className="font-medium text-main-dark underline-offset-4 hover:underline">
          {o.openList}
        </Link>
      </div>
    </div>
  );
}

function Briefing({ ov, filter, s }: { ov: Overview; filter: CallListFilter; s: S }) {
  const o = s.overviewPage;
  // No briefing: one muted line, so the KPI row is the first real insight.
  if (!ov.briefing) {
    return <p className="text-sm text-muted">{filter.period === "week" ? o.briefingEmpty : o.briefingNotWeek}</p>;
  }
  return (
    <section className="rounded-2xl bg-champagne-dark px-8 py-7" aria-labelledby="calls-briefing">
      <h2 id="calls-briefing" className="text-sm font-semibold text-main-dark">{o.briefingTitle}</h2>
      <p className="mt-3 max-w-[68ch] whitespace-pre-line font-heading text-xl leading-relaxed text-ink">{ov.briefing}</p>
    </section>
  );
}

type Trend = { phrase: string; tone: "good" | "bad" | "neutral" };

/** Direction of change in plain words; `higherIsBetter` null = neither direction is good or bad. */
function trend(cur: number | null, prev: number | null, o: S["overviewPage"], higherIsBetter: boolean | null, eps = 0): Trend {
  if (cur === null || prev === null) return { phrase: o.trendNone, tone: "neutral" };
  const d = cur - prev;
  if (Math.abs(d) <= eps) return { phrase: o.trendSame, tone: "neutral" };
  const up = d > 0;
  const tone = higherIsBetter === null ? "neutral" : up === higherIsBetter ? "good" : "bad";
  return { phrase: up ? o.trendUp : o.trendDown, tone };
}

function Kpis({ ov, s }: { ov: Overview; s: S }) {
  const o = s.overviewPage;
  const signed = (d: number, unit = "") => `${d > 0 ? "+" : d < 0 ? "−" : "±"}${Math.abs(d)}${unit}`;
  const convDelta = ov.conversion.all !== null && ov.prev.conversion.all !== null
    ? Math.round((ov.conversion.all - ov.prev.conversion.all) * 100) : null;
  const scoreDelta = ov.avgScore !== null && ov.prev.avgScore !== null ? Math.round(ov.avgScore - ov.prev.avgScore) : null;
  const tiles = [
    {
      key: "answered", label: o.kpiAnswered, value: String(ov.answered),
      trend: trend(ov.answered, ov.prev.answered, o, null),
      delta: signed(ov.answered - ov.prev.answered), was: String(ov.prev.answered),
      note: o.analysed(ov.analysed, ov.answered),
    },
    {
      key: "conversion", label: o.kpiConversion, value: pct(ov.conversion.all),
      trend: trend(ov.conversion.all, ov.prev.conversion.all, o, true, 0.005),
      delta: convDelta === null ? null : `${signed(convDelta)} ${o.pp}`, was: pct(ov.prev.conversion.all),
      note: ov.conversion.eligible ? o.eligible(ov.conversion.eligible) : null,
      valueClass: undefined,
    },
    {
      key: "score", label: o.kpiScore, value: ov.avgScore === null ? "—" : String(Math.round(ov.avgScore)),
      trend: trend(ov.avgScore, ov.prev.avgScore, o, true, 0.5),
      delta: scoreDelta === null ? null : signed(scoreDelta), was: ov.prev.avgScore === null ? "—" : String(Math.round(ov.prev.avgScore)),
      note: ov.callbackRate ? o.callbackRate(pct(ov.callbackRate)) : null,
      valueClass: toneText(ov.avgScore === null ? null : Math.round(ov.avgScore)),
    },
    {
      key: "missed", label: o.kpiMissed, value: String(ov.missed),
      trend: trend(ov.missed, ov.prev.missed, o, false),
      delta: signed(ov.missed - ov.prev.missed), was: String(ov.prev.missed), note: null,
    },
  ];
  const toneClass = { good: "text-success", bad: "text-error", neutral: "text-muted" } as const;
  return (
    <section className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line lg:grid-cols-4" aria-label={o.title}>
      {tiles.map((k) => (
        <div key={k.key} className="flex flex-col bg-white px-6 py-5">
          <h3 className="text-sm font-semibold text-ink">{k.label}</h3>
          <p className={cn("mt-1 text-xs", toneClass[k.trend.tone])}>{k.trend.phrase}</p>
          <p className={cn("mt-3 font-heading text-4xl tabular-nums text-ink", "valueClass" in k ? k.valueClass : undefined)}>{k.value}</p>
          <p className="mt-2 text-xs text-muted tabular-nums">
            {k.delta && <span className={cn("mr-2 font-medium", toneClass[k.trend.tone])}>{k.delta}</span>}
            {o.was(k.was)}
          </p>
          {k.note && <p className="mt-1 text-xs text-muted">{k.note}</p>}
        </div>
      ))}
    </section>
  );
}

function operatorsLead(ops: OperatorSummary[], o: S["overviewPage"]): string {
  const ranked = ops.filter((x) => x.conversion.all !== null).sort((a, b) => b.conversion.all! - a.conversion.all!);
  if (ranked.length < 2) return o.operatorsNoData;
  const [a, b] = ranked;
  if (Math.round(a.conversion.all! * 100) === Math.round(b.conversion.all! * 100)) return o.operatorsTie;
  return o.operatorsLead(a.name, pct(a.conversion.all), pct(b.conversion.all));
}

function OperatorsCard({ ops, titles, s, periodQs }: { ops: OperatorSummary[]; titles: Map<string, string>; s: S; periodQs: string }) {
  const o = s.overviewPage;
  const rows: { label: string; cell: (x: OperatorSummary) => React.ReactNode }[] = [
    { label: o.opConversion, cell: (x) => <span className="tabular-nums">{pct(x.conversion.all)}</span> },
    {
      label: o.opScore,
      cell: (x) => {
        const v = x.avgScore === null ? null : Math.round(x.avgScore);
        return <span className={cn("tabular-nums", toneText(v))}>{v ?? "—"}</span>;
      },
    },
    { label: o.opIntro, cell: (x) => <span className="tabular-nums">{pct(x.introRate)}</span> },
    { label: o.opWeakness, cell: (x) => (x.topWeakness ? titles.get(x.topWeakness) ?? x.topWeakness : "—") },
  ];
  return (
    <Panel title={o.operatorsTitle} lead={operatorsLead(ops, o)} className="mt-6">
      {ops.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[28rem] text-sm">
            <thead>
              <tr className="border-b border-line">
                <th className="w-40 py-2 text-left font-normal text-muted" scope="col"><span className="sr-only">—</span></th>
                {ops.map((x) => (
                  <th key={x.operatorId} scope="col" className="py-2 pr-4 text-left align-bottom">
                    <Link
                      href={`/admin/calls/operators/${x.operatorId}${periodQs ? `?${periodQs}` : ""}`}
                      className="font-heading text-lg font-normal text-ink underline-offset-4 hover:underline"
                    >
                      {x.name}
                    </Link>
                    <span className="block text-xs font-normal text-muted">{o.opCalls(x.calls)}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.label} className="border-b border-line/60 last:border-0">
                  <th scope="row" className="py-2.5 text-left font-normal text-muted">{r.label}</th>
                  {ops.map((x) => (
                    <td key={x.operatorId} className="py-2.5 pr-4 text-ink">{r.cell(x)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function objectionsLead(ov: Overview, o: S["overviewPage"]): string | undefined {
  const total = ov.objections.reduce((n, x) => n + x.count, 0);
  if (total === 0) return undefined;
  const handled = ov.objections.reduce((n, x) => n + x.handledPct * x.count, 0);
  return o.objectionsLead(total, pct(handled / total));
}

function CountList({ items }: { items: { key: string; label: string; count: number; note?: string; href: string }[] }) {
  const max = Math.max(...items.map((i) => i.count), 1);
  return (
    <ul className="flex flex-col">
      {items.map((i) => (
        <li key={i.key}>
          <Link
            href={i.href}
            className="group -mx-2 grid grid-cols-[1fr_auto] items-center gap-x-4 rounded-lg px-2 py-2 hover:bg-champagne focus-visible:outline-2 focus-visible:outline-main"
          >
            <span className="min-w-0">
              <span className="text-sm text-ink group-hover:underline">{i.label}</span>
              {i.note && <span className="ml-2 text-xs text-muted">{i.note}</span>}
              <span className="mt-1.5 block h-1 rounded-full bg-champagne-dark" aria-hidden>
                <span className="block h-1 rounded-full bg-main-light" style={{ width: `${(i.count / max) * 100}%` }} />
              </span>
            </span>
            <span className="font-heading text-xl tabular-nums text-ink">{i.count}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function CallsPanel({ title, calls, s, locale }: { title: string; calls: Overview["best"]; s: S; locale: AdminLocale }) {
  return (
    <Panel title={title}>
      {calls.length === 0 ? (
        <p className="text-sm text-muted">{s.overviewPage.callsEmpty}</p>
      ) : (
        <div className="flex flex-col">
          {calls.map((c) => (
            <CallLine
              key={c.id}
              href={`/admin/calls/${c.id}`}
              time={fmtDateTime(c.startedAt, locale)}
              operator={c.attributionMethod === "unknown" || !c.operatorName ? s.listPage.noOperator : c.operatorName}
              score={c.score}
              verdict={c.verdict}
            />
          ))}
        </div>
      )}
    </Panel>
  );
}
