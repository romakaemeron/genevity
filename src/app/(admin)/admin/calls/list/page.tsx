import Link from "next/link";
import { Download, X } from "lucide-react";
import { requireCallsPage } from "@/lib/auth/calls-access";
import { kyivDateStr, periodRange } from "@/lib/calls/metrics";
import { callListQuery, listConditions, PAGE_SIZE, parseCallListFilter, type CallListFilter } from "@/lib/calls/list-filter";
import { CALL_OUTCOMES, CALL_TYPES } from "@/lib/calls/analysis-schema";
import { listCallOperators, listCalls } from "@/lib/db/queries/calls";
import { cn } from "@/lib/utils";
import { getAdminLocale, getAdminStrings } from "../../_i18n/server";
import PeriodSwitch from "../_components/period-switch";
import ClickableRow from "../_components/clickable-row";
import {
  AttributionBadge, DirectionIcon, fmtDateTime, fmtDay, OutcomePill, RedFlagMark, ScoreBar,
} from "../_components/ui";

export const dynamic = "force-dynamic";

type Search = Promise<Record<string, string | string[] | undefined>>;

const field = "rounded-lg border border-line bg-white px-2.5 py-1.5 text-sm text-ink focus-visible:outline-2 focus-visible:outline-main";

/** Дзвінки: filterable list (all filters live in the URL), 50 per page, CSV of the same selection. */
export default async function CallsListPage({ searchParams }: { searchParams: Search }) {
  await requireCallsPage();
  // The list opens on the whole history, newest first; the overview keeps the week.
  const filter = parseCallListFilter(await searchParams, "all");
  const range = periodRange(filter.period, new Date(), filter.from, filter.to);
  const [{ rows, total }, operators, t, locale] = await Promise.all([
    listCalls(range.from, range.to, listConditions(filter), PAGE_SIZE, (filter.page - 1) * PAGE_SIZE),
    listCallOperators(),
    getAdminStrings(),
    getAdminLocale(),
  ]);
  const s = t.callsSection;
  const l = s.listPage;
  const lastDay = new Date(range.to.getTime() - 1);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const href = (over: Partial<CallListFilter>) => {
    const q = callListQuery(filter, over);
    return q ? `/admin/calls/list?${q}` : "/admin/calls/list";
  };
  // CSV: same filters, period pinned to the dates shown.
  const csvQs = filter.period === "all"
    ? callListQuery(filter, { page: 1 })
    : callListQuery(filter, { period: "custom", from: kyivDateStr(range.from), to: kyivDateStr(lastDay), page: 1 });
  // Hidden inputs keep what the filter form does not show (period, refusal/objection chips).
  const hidden = new URLSearchParams(callListQuery({ period: filter.period, from: filter.from, to: filter.to, refusal: filter.refusal, objection: filter.objection, redFlag: false, needsReview: false, all: false, page: 1 }));

  return (
    <div className="mx-auto w-full max-w-7xl px-8 pb-16 pt-8">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-heading text-3xl text-ink">{l.title}</h1>
          <p className="mt-1 text-sm text-muted">
            {filter.period === "all" ? s.period.all : s.overviewPage.subtitle(fmtDay(range.from, locale), fmtDay(lastDay, locale, true))}
            <span className="ml-3">{l.found(total)}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <PeriodSwitch basePath="/admin/calls/list" filter={filter} s={s} allowAll defaultFrom={filter.period === "all" ? kyivDateStr(new Date()) : kyivDateStr(range.from)} defaultTo={kyivDateStr(filter.period === "all" ? new Date() : lastDay)} />
          <a
            href={`/api/admin/calls/export?${csvQs}`}
            className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-3 py-1.5 text-sm text-ink hover:bg-champagne-dark"
          >
            <Download size={14} aria-hidden />
            {l.csv}
          </a>
        </div>
      </header>

      <form method="get" action="/admin/calls/list" className="mb-4 flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-white p-4">
        {[...hidden].map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <label className="flex flex-col gap-1 text-xs text-muted">
          {l.operator}
          <select name="operator" defaultValue={filter.operator ?? ""} className={field}>
            <option value="">{l.allOperators}</option>
            {operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            <option value="none">{l.noOperator}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          {l.type}
          <select name="type" defaultValue={filter.type ?? ""} className={field}>
            <option value="">{l.allTypes}</option>
            {CALL_TYPES.map((v) => <option key={v} value={v}>{s.type[v] ?? v}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted">
          {l.outcome}
          <select name="outcome" defaultValue={filter.outcome ?? ""} className={field}>
            <option value="">{l.allOutcomes}</option>
            {CALL_OUTCOMES.filter((v) => v !== "na").map((v) => <option key={v} value={v}>{s.outcome[v] ?? v}</option>)}
          </select>
        </label>
        <fieldset className="flex flex-col gap-1 text-xs text-muted">
          <legend className="mb-1">{l.score}</legend>
          <div className="flex items-center gap-1.5">
            <input type="number" name="scoreMin" min={0} max={100} defaultValue={filter.scoreMin} placeholder={l.scoreFrom} aria-label={`${l.score} ${l.scoreFrom}`} className={cn(field, "w-20")} />
            <span aria-hidden>–</span>
            <input type="number" name="scoreMax" min={0} max={100} defaultValue={filter.scoreMax} placeholder={l.scoreTo} aria-label={`${l.score} ${l.scoreTo}`} className={cn(field, "w-20")} />
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-4 pb-1.5 text-sm text-ink">
          {([["redFlag", l.redFlag], ["needsReview", l.needsReview], ["all", l.showAll]] as const).map(([name, label]) => (
            <label key={name} className="inline-flex items-center gap-2">
              <input type="checkbox" name={name} value="1" defaultChecked={filter[name]} className="size-4 accent-[#8B7B6B]" />
              {label}
            </label>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-3">
          <Link href={href({ operator: undefined, type: undefined, outcome: undefined, refusal: undefined, objection: undefined, scoreMin: undefined, scoreMax: undefined, redFlag: false, needsReview: false, all: false })} className="text-sm text-muted hover:text-ink hover:underline">
            {l.reset}
          </Link>
          <button type="submit" className="rounded-xl bg-main px-4 py-1.5 text-sm text-champagne hover:bg-main-dark">{l.apply}</button>
        </div>
      </form>

      {(filter.refusal || filter.objection) && (
        <div className="mb-4 flex flex-wrap gap-2">
          {filter.refusal && (
            <Chip label={l.refusalChip(s.refusal[filter.refusal] ?? filter.refusal)} href={href({ refusal: undefined })} remove={l.removeChip} />
          )}
          {filter.objection && (
            <Chip label={l.objectionChip(s.objection[filter.objection] ?? filter.objection)} href={href({ objection: undefined })} remove={l.removeChip} />
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-line bg-white">
        {rows.length === 0 ? (
          total > 0 ? (
            // A page past the end (the selection shrank): offer the last page instead of "nothing found".
            <p className="px-6 py-12 text-center text-sm">
              <Link href={href({ page: pages })} className="text-main-dark underline-offset-4 hover:underline">{l.page(pages, pages)}</Link>
            </p>
          ) : (
            <p className="px-6 py-12 text-center text-sm text-muted">{l.empty}</p>
          )
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] text-sm">
              <thead className="bg-champagne text-left text-xs text-muted">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-medium">{l.colTime}</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">{l.colOperator}</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">{l.colType}</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">{l.colOutcome}</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">{l.colScore}</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">{l.colVerdict}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map((c) => {
                  const callHref = `/admin/calls/${c.id}`;
                  const unknown = c.attributionMethod === "unknown" || !c.operatorName;
                  return (
                    <ClickableRow key={c.id} href={callHref} className="group cursor-pointer hover:bg-champagne">
                      <td className="whitespace-nowrap px-4 py-3">
                        <Link href={callHref} className="inline-flex items-center gap-2 text-ink underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-main">
                          <DirectionIcon direction={c.direction} s={s} />
                          <span className="tabular-nums">{fmtDateTime(c.startedAt, locale)}</span>
                        </Link>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        {c.status === "done" ? (
                          <span className="inline-flex items-center gap-2">
                            <span className={unknown ? "text-muted" : "text-ink"}>{unknown ? l.noOperator : c.operatorName}</span>
                            <AttributionBadge method={c.attributionMethod} s={s} />
                          </span>
                        ) : <span className="text-muted">—</span>}
                      </td>
                      <td className="px-4 py-3 text-ink">{c.callType ? s.type[c.callType] ?? c.callType : "—"}</td>
                      <td className="px-4 py-3"><OutcomePill outcome={c.outcome} s={s} /></td>
                      <td className="px-4 py-3"><ScoreBar score={c.score} /></td>
                      <td className="w-[38%] px-4 py-3">
                        <span className="flex items-start gap-2">
                          {c.redFlag && <RedFlagMark label={l.redFlag} />}
                          {c.status === "done" ? (
                            <span className="line-clamp-1 text-ink" title={c.verdict ?? undefined}>{c.verdict ?? "—"}</span>
                          ) : (
                            <span className="text-muted">{s.status[c.status] ?? c.status}</span>
                          )}
                          {c.needsReview && (
                            <span className="ml-auto shrink-0 rounded-full bg-warning-light px-2 py-px text-[11px] text-warning">{l.needsReview}</span>
                          )}
                        </span>
                      </td>
                    </ClickableRow>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {pages > 1 && (
        <nav className="mt-4 flex items-center justify-between text-sm" aria-label={l.page(filter.page, pages)}>
          <PageLink href={filter.page > 1 ? href({ page: filter.page - 1 }) : null} label={l.prev} />
          <span className="text-muted tabular-nums">{l.page(Math.min(filter.page, pages), pages)}</span>
          <PageLink href={filter.page < pages ? href({ page: filter.page + 1 }) : null} label={l.next} />
        </nav>
      )}
    </div>
  );
}

function Chip({ label, href, remove }: { label: string; href: string; remove: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-main-subtle py-1 pl-3 pr-1 text-sm text-ink">
      {label}
      <Link href={href} aria-label={`${remove}: ${label}`} className="rounded-full p-1 hover:bg-main-lighter">
        <X size={12} aria-hidden />
      </Link>
    </span>
  );
}

function PageLink({ href, label }: { href: string | null; label: string }) {
  if (!href) return <span className="rounded-xl px-3 py-1.5 text-muted/50">{label}</span>;
  return <Link href={href} className="rounded-xl border border-line bg-white px-3 py-1.5 text-ink hover:bg-champagne-dark">{label}</Link>;
}
