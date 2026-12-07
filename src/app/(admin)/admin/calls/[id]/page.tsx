import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import { requireCallsPage } from "@/lib/auth/calls-access";
import { getCallDetail, getCallVotes, getTranscript, listCallOperators } from "@/lib/db/queries/calls";
import { loadCriteria } from "@/lib/calls/criteria";
import { cn } from "@/lib/utils";
import { getAdminLocale, getAdminStrings } from "../../_i18n/server";
import type { AdminStrings } from "../../_i18n/strings";
import { AudioBar, CallPlayer, SeekSegment, Transcript } from "../_components/call-player";
import { OperatorSelect, ReanalyzeButton, Vote } from "../_components/call-actions";
import { AttributionBadge, clock, DirectionIcon, fmtDateTime, OutcomePill, RedFlagMark, toneText } from "../_components/ui";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type C = AdminStrings["callsSection"]["callPage"];

/** Дзвінок: verdict and score first, then the turning point and coaching, then audio + transcript, details collapsed. */
export default async function CallPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireCallsPage();
  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const [call, transcript, operators, criteria, t, locale] = await Promise.all([
    getCallDetail(id),
    getTranscript(id),
    listCallOperators(),
    loadCriteria(),
    getAdminStrings(),
    getAdminLocale(),
  ]);
  if (!call) notFound();
  // Votes belong to one analysis: only the latest one's are shown (a re-analysis starts clean).
  const votes = call.analysis ? await getCallVotes(id, call.analysis.id, session.name || session.email) : {};
  const analysisId = call.analysis?.id ?? "";

  const s = t.callsSection;
  const c = s.callPage;
  const a = call.analysis?.result ?? null;
  const done = call.status === "done" && a !== null;
  const segments = transcript?.segments ?? [];
  const defs = new Map(criteria.map((d) => [d.key, d]));
  const graded = done && call.score !== null;
  const unknownOp = call.attributionMethod === "unknown" || !call.operatorId;

  return (
    <CallPlayer src={`/api/admin/calls/${call.id}/audio`} segments={segments} operatorSpeaker={a?.operatorSpeaker ?? null}>
      <div className="mx-auto w-full max-w-5xl px-8 pb-16 pt-6">
        <Link href="/admin/calls/list" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
          <ArrowLeft size={14} aria-hidden />
          {c.back}
        </Link>

        {/* ── Header: score, verdict, outcome; operator and re-analyse on the side ── */}
        <header className="mt-4 grid gap-8 rounded-2xl border border-line bg-white p-6 md:grid-cols-[1fr_auto]">
          <div className="flex gap-6">
            <div className="flex w-24 shrink-0 flex-col items-center justify-center rounded-xl bg-champagne py-3 text-center">
              {graded ? (
                <>
                  <span className={cn("font-heading text-5xl leading-none tabular-nums", toneText(call.score))}>{call.score}</span>
                  <span className="mt-1 text-[11px] text-muted">{c.outOf}</span>
                </>
              ) : (
                <span className="px-2 text-xs text-muted" title={done ? c.notGradedHint : undefined}>{done ? c.notGraded : "—"}</span>
              )}
            </div>
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                <span className="inline-flex items-center gap-1">
                  <DirectionIcon direction={call.direction} s={s} />
                  {s.direction[call.direction]}
                </span>
                <span className="tabular-nums">{fmtDateTime(call.startedAt, locale)}</span>
                <span className="tabular-nums">{c.duration} {clock(call.billsec)}</span>
                {call.callType && <span>{s.type[call.callType] ?? call.callType}</span>}
                <span>{call.isNewCaller ? c.newCaller : c.returningCaller}</span>
              </p>
              <h1 className="mt-2 max-w-[60ch] font-heading text-xl leading-snug text-ink">
                {done ? call.verdict ?? "—" : c.notAnalysed}
              </h1>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {done && <OutcomePill outcome={call.outcome} s={s} />}
                {!done && <span className="rounded-full bg-champagne-dark px-2.5 py-0.5 text-xs text-ink">{s.status[call.status] ?? call.status}</span>}
                {call.redFlag && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-error-light px-2.5 py-0.5 text-xs text-error">
                    <RedFlagMark label={s.listPage.redFlag} /> {s.listPage.redFlag}
                  </span>
                )}
                {call.needsReview && (
                  <span className="rounded-full bg-warning-light px-2.5 py-0.5 text-xs text-warning">
                    {c.reviewReason}{call.reviewReason ? `: ${s.reviewReason[call.reviewReason] ?? call.reviewReason}` : ""}
                  </span>
                )}
              </div>
              {a?.patient?.intent && (
                <p className="mt-3 text-sm text-muted">
                  {c.patientIntent}: <span className="text-ink">{a.patient.intent}</span>
                  {a.patient.readiness && <span className="ml-2">({c.readiness[a.patient.readiness] ?? a.patient.readiness})</span>}
                </p>
              )}
              {call.status === "queued" && <p className="mt-3 text-sm text-muted">{c.queuedNote}</p>}
            </div>
          </div>
          <div className="flex flex-col gap-4 md:w-56">
            <div className="flex flex-col gap-1.5">
              <OperatorSelect callId={call.id} operatorId={unknownOp ? null : call.operatorId} operators={operators} />
              <span className="self-start"><AttributionBadge method={call.attributionMethod} s={s} /></span>
            </div>
            <ReanalyzeButton callId={call.id} />
          </div>
        </header>

        {/* ── Turning point ── */}
        {a?.turningPoint && (
          <section className="mt-6 rounded-2xl bg-champagne-dark p-6" aria-labelledby="tp-title">
            <div className="flex items-center justify-between gap-3">
              <h2 id="tp-title" className="text-sm font-semibold text-main-dark">{c.turningTitle}</h2>
              <Vote callId={call.id} analysisId={analysisId} target="turningPoint" initial={votes.turningPoint} />
            </div>
            <blockquote className="mt-3 flex items-start gap-3">
              <SeekSegment index={a.turningPoint.at} className="mt-1.5 shrink-0 text-xs" />
              <p className="font-heading text-xl leading-snug text-ink">«{a.turningPoint.quote}»</p>
            </blockquote>
            <div className="mt-5 grid gap-5 md:grid-cols-2">
              <div>
                <h3 className="text-xs font-semibold text-muted">{c.whyItMattered}</h3>
                <p className="mt-1 text-sm leading-relaxed text-ink">{a.turningPoint.whyItMattered}</p>
              </div>
              <div className="rounded-xl bg-white p-4">
                <h3 className="text-xs font-semibold text-success">{c.betterPhrase}</h3>
                <p className="mt-1 text-sm leading-relaxed text-ink">«{a.turningPoint.betterPhrase}»</p>
              </div>
            </div>
          </section>
        )}

        {/* ── Coaching ── */}
        {done && (
          <div className="mt-6 grid gap-6 md:grid-cols-[3fr_2fr]">
            <section className="rounded-2xl border border-line bg-white p-6">
              <h2 className="text-sm font-semibold text-ink">{c.improveTitle}</h2>
              {a.improvements.length === 0 ? (
                <p className="mt-3 text-sm text-muted">{c.improveEmpty}</p>
              ) : (
                <ol className="mt-3 flex flex-col divide-y divide-line">
                  {a.improvements.slice(0, 3).map((x, i) => (
                    <li key={i} className="py-3 first:pt-0 last:pb-0">
                      <p className="text-sm text-ink">{x.issue}</p>
                      <p className="mt-1.5 border-l-2 border-main-light pl-3 text-sm italic text-main-darker">«{x.phrase}»</p>
                      <p className={cn("mt-1 text-[11px]", x.impact === "high" ? "text-error" : "text-muted")}>{c.impact[x.impact] ?? x.impact}</p>
                    </li>
                  ))}
                </ol>
              )}
            </section>
            <section className="rounded-2xl border border-line bg-white p-6">
              <h2 className="text-sm font-semibold text-ink">{c.strengthsTitle}</h2>
              {a.strengths.length === 0 ? (
                <p className="mt-3 text-sm text-muted">{c.strengthsEmpty}</p>
              ) : (
                <ul className="mt-3 flex flex-col gap-2">
                  {a.strengths.slice(0, 2).map((x, i) => (
                    <li key={i} className="border-l-2 border-success pl-3 text-sm text-ink">{x}</li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        {/* ── Player + transcript ── */}
        <section className="mt-6 rounded-2xl border border-line bg-white p-6" aria-labelledby="conv-title">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="conv-title" className="text-sm font-semibold text-ink">{c.conversationTitle}</h2>
            {segments.length > 0 && (
              <span className="flex gap-3 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-main-dark"><span className="size-2 rounded-full bg-main-light" aria-hidden />{c.speakerOperator}</span>
                <span className="inline-flex items-center gap-1.5 text-ice-darker"><span className="size-2 rounded-full bg-ice" aria-hidden />{c.speakerPatient}</span>
              </span>
            )}
          </div>
          <div className="mt-4"><AudioBar /></div>
          <Transcript />
        </section>

        {/* ── Details, collapsed ── */}
        {done && (
          <div className="mt-6 flex flex-col gap-3">
            <Details title={c.criteriaTitle} summary={c.criteriaSummary(a.criteria.length)}>
              <ul className="flex flex-col divide-y divide-line">
                {[...a.criteria]
                  .sort((x, y) => (defs.get(x.key)?.sortOrder ?? 999) - (defs.get(y.key)?.sortOrder ?? 999))
                  .map((cr) => {
                    const def = defs.get(cr.key);
                    return (
                      <li key={cr.key} className="py-4 first:pt-0 last:pb-0">
                        <div className="flex items-start justify-between gap-3">
                          <h3 className="text-sm font-semibold text-ink">{def?.title ?? cr.key}</h3>
                          <span className="flex items-center gap-3">
                            <span className={cn("text-sm font-semibold tabular-nums", cr.score === null ? "text-muted" : toneText(cr.score))}>
                              {cr.score === null ? c.notApplicable : cr.score}
                            </span>
                            <Vote callId={call.id} analysisId={analysisId} target={`criterion:${cr.key}`} initial={votes[`criterion:${cr.key}`]} />
                          </span>
                        </div>
                        {cr.comment && <p className="mt-1 text-sm leading-relaxed text-muted">{cr.comment}</p>}
                        {cr.steps && cr.steps.length > 0 && (
                          <ul className="mt-2 flex flex-wrap gap-2">
                            {cr.steps.map((st, i) => (
                              <li
                                key={i}
                                className={cn(
                                  "rounded-full px-2.5 py-0.5 text-xs",
                                  st.done === true ? "bg-success-light text-success" : st.done === false ? "bg-error-light text-error" : "bg-champagne-dark text-muted",
                                )}
                              >
                                {st.label}: {st.done === true ? c.stepDone : st.done === false ? c.stepMissed : c.stepNa}
                              </li>
                            ))}
                          </ul>
                        )}
                        {cr.evidence.length > 0 && (
                          <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                            {c.evidence}:
                            {[...new Set(cr.evidence)].map((ix) => <SeekSegment key={ix} index={ix} className="text-xs" />)}
                          </p>
                        )}
                      </li>
                    );
                  })}
              </ul>
            </Details>

            <Details
              title={c.objectionsTitle}
              summary={a.objections.length ? c.objectionsSummary(a.objections.length, a.objections.filter((o) => o.handled).length) : c.emptySection}
            >
              {a.objections.length === 0 ? <p className="text-sm text-muted">{c.emptySection}</p> : (
                <ul className="flex flex-col divide-y divide-line">
                  {a.objections.map((o, i) => (
                    <li key={i} className="py-4 first:pt-0 last:pb-0">
                      <div className="flex items-start justify-between gap-3">
                        <h3 className="text-sm font-semibold text-ink">{s.objection[o.category] ?? o.category}</h3>
                        <span className="flex items-center gap-3">
                          <span className={cn("text-xs", o.handled ? "text-success" : "text-error")}>{o.handled ? c.handled : c.notHandled}</span>
                          <Vote callId={call.id} analysisId={analysisId} target={`objection:${i}`} initial={votes[`objection:${i}`]} />
                        </span>
                      </div>
                      <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted">
                        {c.patientAt} <SeekSegment index={o.patientAt} className="text-xs" />
                        {o.operatorAt !== null && <>{c.operatorAt} <SeekSegment index={o.operatorAt} className="text-xs" /></>}
                        <span className="ml-2">{c.quality}: <span className={cn("font-semibold", toneText(o.quality))}>{o.quality}</span></span>
                      </p>
                      <p className="mt-2 border-l-2 border-main-light pl-3 text-sm text-ink">
                        <span className="text-xs text-muted">{c.betterAnswer}: </span>«{o.betterAnswer}»
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Details>

            <Details title={c.missedTitle} summary={a.missedRevenue.length ? String(a.missedRevenue.length) : c.emptySection}>
              {a.missedRevenue.length === 0 ? <p className="text-sm text-muted">{c.emptySection}</p> : (
                <ul className="flex flex-col gap-3">
                  {a.missedRevenue.map((m, i) => (
                    <li key={i}>
                      <h3 className="text-sm font-semibold text-ink">{c.missedKind[m.kind] ?? m.kind}</h3>
                      <p className="mt-0.5 text-sm text-muted">{m.detail}</p>
                      <p className="mt-1 border-l-2 border-main-light pl-3 text-sm text-ink">{m.suggestion}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Details>

            <Details
              title={c.factsTitle}
              summary={a.facts.length ? `${a.facts.length}${a.facts.some((f) => f.status === "wrong") ? `, ${c.factStatus.wrong.toLowerCase()}` : ""}` : c.emptySection}
            >
              {a.facts.length === 0 ? <p className="text-sm text-muted">{c.emptySection}</p> : (
                <ul className="flex flex-col gap-3">
                  {a.facts.map((f, i) => (
                    <li key={i} className="flex items-start gap-3">
                      <span
                        className={cn(
                          "mt-0.5 shrink-0 rounded-full px-2 py-px text-[11px]",
                          f.status === "correct" ? "bg-success-light text-success" : f.status === "wrong" ? "bg-error-light text-error" : "bg-champagne-dark text-muted",
                        )}
                      >
                        {c.factStatus[f.status] ?? f.status}
                      </span>
                      <div className="min-w-0 text-sm">
                        <p className="text-ink">{f.claim} <SeekSegment index={f.at} className="ml-1 text-xs" /></p>
                        {f.note && <p className="mt-0.5 text-muted">{f.note}</p>}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Details>

            {a.redFlags.length > 0 && (
              <Details title={c.redFlags} summary={String(a.redFlags.length)}>
                <ul className="flex flex-col gap-3">
                  {a.redFlags.map((r, i) => (
                    <li key={i} className="text-sm">
                      <p className="flex items-center gap-2 font-semibold text-error">{r.kind} <SeekSegment index={r.at} className="text-xs" /></p>
                      <p className="mt-0.5 text-ink">{r.detail}</p>
                    </li>
                  ))}
                </ul>
              </Details>
            )}

            <Details title={c.technicalTitle} summary={call.analysis?.model ?? ""}>
              <Technical call={call} c={c} s={t.callsSection} locale={locale} />
            </Details>
          </div>
        )}
      </div>
    </CallPlayer>
  );
}

function Details({ title, summary, children }: { title: string; summary: string; children: ReactNode }) {
  return (
    <details className="group rounded-2xl border border-line bg-white">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-6 py-4 hover:bg-champagne focus-visible:outline-2 focus-visible:outline-main [&::-webkit-details-marker]:hidden">
        <span className="text-sm font-semibold text-ink">{title}</span>
        <span className="flex items-center gap-3 text-xs text-muted">
          {summary}
          <ChevronDown size={16} className="transition-transform group-open:rotate-180" aria-hidden />
        </span>
      </summary>
      <div className="px-6 pb-6 pt-2">{children}</div>
    </details>
  );
}

function Technical({
  call, c, s, locale,
}: {
  call: NonNullable<Awaited<ReturnType<typeof getCallDetail>>>;
  c: C;
  s: AdminStrings["callsSection"];
  locale: Parameters<typeof fmtDateTime>[1];
}) {
  const an = call.analysis;
  const rows: [string, ReactNode][] = [
    [c.model, an?.model ?? "—"],
    [c.promptVersion, an?.promptVersion ?? "—"],
    [c.tokens, an ? `${an.inputTokens ?? "—"} / ${an.outputTokens ?? "—"}` : "—"],
    [c.cost, an?.costUsd !== null && an?.costUsd !== undefined ? `$${an.costUsd.toFixed(4)}` : "—"],
    [c.method, s.method[call.attributionMethod] ?? call.attributionMethod],
    [c.heardName, call.heardName ?? "—"],
    [c.reviewReason, call.reviewReason ? s.reviewReason[call.reviewReason] ?? call.reviewReason : "—"],
    [c.analysedAt, an ? fmtDateTime(an.createdAt, locale) : "—"],
    [c.line, call.line],
  ];
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-8 gap-y-2 text-sm">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="text-ink tabular-nums">{v}</dd>
        </div>
      ))}
    </dl>
  );
}
