import Link from "next/link";
import { notFound } from "next/navigation";
import { requireCallsPage } from "@/lib/auth/calls-access";
import {
  getIntroCompliance, getOperatorProfile, kyivDateStr, periodRange, type CallListItem, type OperatorProfile,
} from "@/lib/calls/metrics";
import { callListQuery, parseCallListFilter, type CallListFilter } from "@/lib/calls/list-filter";
import { complianceCalendar, compareCriteria, defaultProfileRange, trendChange } from "@/lib/calls/operator-view";
import { loadCriteria } from "@/lib/calls/criteria";
import { getCallOperator } from "@/lib/db/queries/calls";
import { cn } from "@/lib/utils";
import { getAdminLocale, getAdminStrings } from "../../../_i18n/server";
import type { AdminLocale, AdminStrings } from "../../../_i18n/strings";
import { BreadcrumbLabel } from "../../../_components/breadcrumb-labels";
import PeriodSwitch from "../../_components/period-switch";
import { ComplianceCalendar, CriteriaCompare, TrendChart } from "../../_components/operator-charts";
import {
  AttributionBadge, fmtDateTime, fmtDay, OutcomePill, Panel, pct, RedFlagMark, ScoreBar, toneText,
} from "../../_components/ui";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CALLS_SHOWN = 30;

type S = AdminStrings["callsSection"];
type Search = Promise<Record<string, string | string[] | undefined>>;

/** Оператор: coaching plan first, then trend, introduction calendar, criteria vs team, their calls. */
export default async function OperatorPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Search }) {
  await requireCallsPage();
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const sp = await searchParams;
  const now = new Date();
  // A trend needs more than one week: without an explicit period the profile shows the last 8 weeks.
  const explicit = sp.period !== undefined || sp.from !== undefined || sp.to !== undefined;
  const filter: CallListFilter = explicit
    ? parseCallListFilter(sp)
    : { ...parseCallListFilter({}), period: "custom", ...defaultProfileRange(now) };
  const range = periodRange(filter.period, now, filter.from, filter.to);

  const [operator, profile, compliance, criteria, t, locale] = await Promise.all([
    getCallOperator(id),
    getOperatorProfile(id, range),
    getIntroCompliance(id, range),
    loadCriteria(),
    getAdminStrings(),
    getAdminLocale(),
  ]);
  if (!operator) notFound();

  const s = t.callsSection;
  const o = s.operatorPage;
  const titles = new Map(criteria.map((c) => [c.key, c.title]));
  const lastDay = new Date(range.to.getTime() - 1);
  const periodOnly: CallListFilter = { ...filter, period: "custom", from: kyivDateStr(range.from), to: kyivDateStr(lastDay) };
  const listHref = `/admin/calls/list?${callListQuery(periodOnly, { operator: id })}`;
  const sum = profile.summary;
  const weeks = complianceCalendar(range, compliance, id, now);
  const introCalls = compliance.reduce((n, e) => n + e.calls, 0);
  const introduced = compliance.reduce((n, e) => n + e.introduced, 0);
  const lead = !sum ? o.leadNoData : profile.habits[0]
    ? o.leadHabit(profile.habits[0].title, profile.habits[0].count, profile.habits[0].total)
    : o.leadGood;

  return (
    <div className="mx-auto w-full max-w-6xl px-8 pb-16 pt-8">
      <BreadcrumbLabel segment={id} label={operator.name} />
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-heading text-3xl text-ink">
            {operator.name}
            {!operator.active && <span className="ml-3 align-middle text-sm text-muted">{o.archived}</span>}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {s.role[operator.role] ?? operator.role}
            <span className="ml-4">{s.overviewPage.subtitle(fmtDay(range.from, locale), fmtDay(lastDay, locale, true))}</span>
          </p>
        </div>
        <PeriodSwitch
          basePath={`/admin/calls/operators/${id}`}
          filter={filter}
          s={s}
          defaultFrom={kyivDateStr(range.from)}
          defaultTo={kyivDateStr(lastDay)}
        />
      </header>

      {/* ── Conclusion + coaching plan ── */}
      <section className="rounded-2xl bg-champagne-dark px-8 py-7" aria-labelledby="op-coaching">
        <h2 id="op-coaching" className="text-sm font-semibold text-main-dark">{o.coachingTitle}</h2>
        <p className="mt-3 max-w-[68ch] font-heading text-xl leading-relaxed text-ink">{lead}</p>
        {sum && (
          profile.habits.length === 0 ? (
            <p className="mt-3 text-sm text-muted">{o.coachingEmpty}</p>
          ) : (
            <ol className="mt-6 grid gap-4 lg:grid-cols-3">
              {profile.habits.map((h, i) => (
                <li key={h.key} className="flex flex-col rounded-xl bg-white p-5">
                  <span className="text-xs text-muted tabular-nums">{i + 1}</span>
                  <h3 className="mt-1 font-heading text-lg leading-snug text-ink">{h.title}</h3>
                  <p className="mt-1 text-xs text-error">{o.habitStat(h.count, h.total)}</p>
                  <div className="mt-3 flex flex-col">
                    {h.callIds.map((cid) => {
                      const c = profile.calls.find((x) => x.id === cid);
                      // The overall call score would mislead next to a weak criterion: time and verdict only.
                      return c ? (
                        <Link
                          key={cid}
                          href={`/admin/calls/${cid}`}
                          className="group -mx-2 rounded-lg px-2 py-2 hover:bg-champagne focus-visible:outline-2 focus-visible:outline-main"
                        >
                          <span className="block text-xs text-muted tabular-nums">{fmtDateTime(c.startedAt, locale)}</span>
                          <span className="line-clamp-2 text-sm text-ink group-hover:underline">{c.verdict ?? "—"}</span>
                        </Link>
                      ) : null;
                    })}
                  </div>
                </li>
              ))}
            </ol>
          )
        )}
      </section>

      {sum && <Kpis sum={sum} introCalls={introCalls} introduced={introduced} o={o} />}

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[3fr_2fr]">
        <Panel title={o.trendTitle} lead={trendLead(profile, o)}>
          {profile.trend.length > 0 && <TrendChart trend={profile.trend} o={o} locale={locale} />}
        </Panel>
        <Panel
          title={o.calendarTitle}
          lead={introCalls ? o.calendarLead(introduced, introCalls, pct(introduced / introCalls)) : undefined}
        >
          {introCalls === 0 ? <p className="text-sm text-muted">{o.calendarEmpty}</p> : <ComplianceCalendar weeks={weeks} o={o} locale={locale} />}
        </Panel>
      </div>

      <Panel title={o.criteriaTitle} lead={criteriaLead(profile, titles, o)} className="mt-6">
        {profile.criteria.length === 0 ? (
          <p className="text-sm text-muted">{o.criteriaEmpty}</p>
        ) : (
          <CriteriaCompare rows={profile.criteria} titles={titles} o={o} />
        )}
      </Panel>

      <Panel
        title={o.callsTitle}
        className="mt-6"
        action={profile.calls.length > 0 ? (
          <Link href={listHref} className="text-sm font-medium text-main-dark underline-offset-4 hover:underline">{o.callsAll}</Link>
        ) : undefined}
      >
        {profile.calls.length === 0 ? (
          <p className="text-sm text-muted">{o.callsEmpty}</p>
        ) : (
          <>
            <CallsTable calls={profile.calls.slice(0, CALLS_SHOWN)} s={s} locale={locale} />
            {profile.calls.length > CALLS_SHOWN && (
              <p className="mt-3 text-xs text-muted">{o.callsMore(CALLS_SHOWN, profile.calls.length)}</p>
            )}
          </>
        )}
      </Panel>
    </div>
  );
}

function Kpis({ sum, introCalls, introduced, o }: {
  sum: NonNullable<OperatorProfile["summary"]>; introCalls: number; introduced: number; o: S["operatorPage"];
}) {
  const score = sum.avgScore === null ? null : Math.round(sum.avgScore);
  const tiles = [
    { key: "calls", label: o.kpiCalls, value: String(sum.calls), cls: undefined },
    { key: "conv", label: o.kpiConversion, value: pct(sum.conversion.all), cls: undefined },
    { key: "score", label: o.kpiScore, value: score === null ? "—" : String(score), cls: toneText(score) },
    { key: "intro", label: o.kpiIntro, value: introCalls ? pct(introduced / introCalls) : "—", cls: undefined },
  ];
  return (
    <section className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line lg:grid-cols-4">
      {tiles.map((k) => (
        <div key={k.key} className="bg-white px-6 py-5">
          <h3 className="text-sm font-semibold text-ink">{k.label}</h3>
          <p className={cn("mt-2 font-heading text-4xl tabular-nums text-ink", k.cls)}>{k.value}</p>
        </div>
      ))}
    </section>
  );
}

function trendLead(p: OperatorProfile, o: S["operatorPage"]): string {
  const ch = trendChange(p.trend, "avgScore");
  if (!ch) return o.trendNone;
  const a = String(Math.round(ch.first));
  const b = String(Math.round(ch.last));
  if (a === b) return o.trendSame(b);
  return ch.delta > 0 ? o.trendUp(a, b) : o.trendDown(a, b);
}

function criteriaLead(p: OperatorProfile, titles: Map<string, string>, o: S["operatorPage"]): string | undefined {
  if (p.criteria.length === 0) return undefined;
  const { best, worst } = compareCriteria(p.criteria);
  const t = (k: string) => titles.get(k) ?? k;
  if (best && worst) return o.critBoth(t(best.key), t(worst.key));
  if (best) return o.critBest(t(best.key));
  if (worst) return o.critWorst(t(worst.key));
  return o.critEven;
}

function CallsTable({ calls, s, locale }: { calls: CallListItem[]; s: S; locale: AdminLocale }) {
  const l = s.listPage;
  return (
    <div className="-mx-6 overflow-x-auto">
      <table className="w-full min-w-[48rem] text-sm">
        <thead className="bg-champagne text-left text-xs text-muted">
          <tr>
            <th scope="col" className="px-6 py-2.5 font-medium">{l.colTime}</th>
            <th scope="col" className="px-4 py-2.5 font-medium">{l.colType}</th>
            <th scope="col" className="px-4 py-2.5 font-medium">{l.colOutcome}</th>
            <th scope="col" className="px-4 py-2.5 font-medium">{l.colScore}</th>
            <th scope="col" className="px-4 py-2.5 pr-6 font-medium">{l.colVerdict}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {calls.map((c) => (
            <tr key={c.id} className="hover:bg-champagne">
              <td className="whitespace-nowrap px-6 py-3">
                <span className="flex items-center gap-2">
                  <Link href={`/admin/calls/${c.id}`} className="tabular-nums text-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-main">
                    {fmtDateTime(c.startedAt, locale)}
                  </Link>
                  <AttributionBadge method={c.attributionMethod} s={s} />
                </span>
              </td>
              <td className="px-4 py-3 text-ink">{c.callType ? s.type[c.callType] ?? c.callType : "—"}</td>
              <td className="px-4 py-3"><OutcomePill outcome={c.outcome} s={s} /></td>
              <td className="px-4 py-3"><ScoreBar score={c.score} /></td>
              <td className="w-[40%] px-4 py-3 pr-6">
                <span className="flex items-start gap-2">
                  {c.redFlag && <RedFlagMark label={l.redFlag} />}
                  <span className="line-clamp-1 text-ink" title={c.verdict ?? undefined}>{c.verdict ?? "—"}</span>
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
