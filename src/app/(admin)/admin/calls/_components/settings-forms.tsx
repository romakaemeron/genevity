"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { Archive, Plus, RotateCcw, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { CallsActionMap, CallsActionName } from "@/lib/calls/admin-actions";
import type { CriterionDef } from "@/lib/calls/criteria";
import type { CallsSettings } from "@/lib/calls/settings";
import type { Operator } from "@/lib/calls/types";
import type { LineAssignmentRow, ReviewQueueRow, ShiftOverrideRow, ShiftRow } from "@/lib/db/queries/calls";
import { useAdminLocale } from "../../_i18n/context";
import { callsAction } from "./calls-action";
import { AttributionBadge, fmtDateTime, ScoreBar } from "./ui";

// Налаштування editors. Every write goes through callsAction() (POST /api/admin/calls/action), then router.refresh().

const field =
  "rounded-lg border border-line bg-white px-2.5 py-1.5 text-sm text-ink focus-visible:outline-2 focus-visible:outline-main disabled:opacity-60";
const primaryBtn =
  "inline-flex items-center gap-2 rounded-xl bg-main px-4 py-1.5 text-sm text-champagne hover:bg-main-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-main disabled:opacity-50";
const secondaryBtn =
  "inline-flex items-center gap-2 rounded-xl border border-line bg-white px-3 py-1.5 text-sm text-ink hover:bg-champagne-dark focus-visible:outline-2 focus-visible:outline-main disabled:opacity-50";
const iconBtn =
  "rounded-md p-1 text-muted hover:bg-champagne-dark hover:text-error focus-visible:outline-2 focus-visible:outline-main disabled:opacity-50";

/** Runs one calls action: toast on success, the action's own Ukrainian error otherwise, then refresh. */
function useAction() {
  const { t } = useAdminLocale();
  const p = t.callsSection.settingsPage;
  const router = useRouter();
  const [pending, start] = useTransition();
  function run<N extends CallsActionName>(
    name: N, input: CallsActionMap[N]["input"], ok: string, after?: (r: CallsActionMap[N]["result"]) => void,
  ) {
    start(async () => {
      try {
        const res = await callsAction(name, input);
        if ("ok" in res && !res.ok) {
          toast.error("error" in res && res.error ? res.error : p.saveFailed);
          return;
        }
        toast.success(ok);
        after?.(res);
        router.refresh();
      } catch {
        toast.error(p.saveFailed);
      }
    });
  }
  return { pending, run };
}

function Label({ text, hint, children, className }: { text: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cn("flex flex-col gap-1 text-xs text-muted", className)}>
      {text}
      {children}
      {hint && <span className="text-[11px] leading-snug text-muted">{hint}</span>}
    </label>
  );
}

/* ───────────────────────── Оператори ───────────────────────── */

export function OperatorsEditor({ operators }: { operators: Operator[] }) {
  const { t } = useAdminLocale();
  const p = t.callsSection.settingsPage;
  return (
    <div className="flex flex-col gap-4">
      {operators.map((o) => <OperatorForm key={o.id} op={o} />)}
      <section className="rounded-2xl border border-dashed border-main-lighter bg-champagne p-6">
        <h3 className="font-heading text-lg text-ink">{p.newTitle}</h3>
        <p className="mt-1 text-sm text-muted">{p.newHint}</p>
        <OperatorForm />
      </section>
    </div>
  );
}

function OperatorForm({ op }: { op?: Operator }) {
  const { t } = useAdminLocale();
  const s = t.callsSection;
  const p = s.settingsPage;
  const { pending, run } = useAction();
  const initial = { name: op?.name ?? "", aliases: op?.aliases.join(", ") ?? "", role: op?.role ?? "admin" };
  const [v, setV] = useState(initial);
  const dirty = v.name !== initial.name || v.aliases !== initial.aliases || v.role !== initial.role;

  function save(e: React.FormEvent) {
    e.preventDefault();
    run("saveOperator", { id: op?.id, name: v.name, aliases: v.aliases, role: v.role, active: op?.active ?? true },
      op ? p.saved : p.created, () => { if (!op) setV({ name: "", aliases: "", role: "admin" }); });
  }

  const formEl = (
    <form onSubmit={save} className="mt-4 grid gap-4 md:grid-cols-[12rem_1fr_11rem_auto] md:items-start">
      <Label text={p.name}>
        <input required maxLength={80} value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} className={field} disabled={pending} />
      </Label>
      <Label text={p.aliases} hint={p.aliasesHint}>
        <input value={v.aliases} onChange={(e) => setV({ ...v, aliases: e.target.value })} className={field} disabled={pending} />
      </Label>
      <Label text={p.role}>
        <select value={v.role} onChange={(e) => setV({ ...v, role: e.target.value as Operator["role"] })} className={field} disabled={pending}>
          {(["admin", "nurse", "other"] as const).map((r) => <option key={r} value={r}>{s.role[r]}</option>)}
        </select>
      </Label>
      <div className="flex items-center gap-2 md:pt-5">
        <button type="submit" disabled={pending || !dirty || !v.name.trim()} className={primaryBtn}>
          {op ? (pending ? p.saving : p.save) : <><Plus size={14} aria-hidden />{p.create}</>}
        </button>
      </div>
    </form>
  );
  if (!op) return formEl;

  return (
    <section className={cn("rounded-2xl border border-line bg-white p-6", !op.active && "opacity-70")}>
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 className="font-heading text-xl text-ink">
          {op.name}
          {!op.active && <span className="ml-3 rounded-full bg-champagne-dark px-2 py-0.5 align-middle font-body text-xs text-muted">{p.archivedBadge}</span>}
        </h3>
        <div className="flex items-center gap-3 text-sm">
          <Link href={`/admin/calls/operators/${op.id}`} className="text-main-dark underline-offset-4 hover:underline">{p.profile}</Link>
          {op.active ? (
            <button type="button" disabled={pending} className={secondaryBtn} onClick={() => run("archiveOperator", { id: op.id }, p.archivedToast)}>
              <Archive size={14} aria-hidden />{p.archive}
            </button>
          ) : (
            <button type="button" disabled={pending} className={secondaryBtn}
              onClick={() => run("saveOperator", { id: op.id, name: op.name, aliases: op.aliases, role: op.role, active: true }, p.saved)}>
              <RotateCcw size={14} aria-hidden />{p.restore}
            </button>
          )}
        </div>
      </div>
      {formEl}
    </section>
  );
}

/* ───────────────────────── Графік ───────────────────────── */

export function ScheduleEditor({ operators, shifts, overrides }: { operators: Operator[]; shifts: ShiftRow[]; overrides: ShiftOverrideRow[] }) {
  const { t } = useAdminLocale();
  const p = t.callsSection.settingsPage;
  const days = t.callsSection.operatorPage.weekdays;
  const active = operators.filter((o) => o.active);
  const name = new Map(operators.map((o) => [o.id, o.name]));
  if (active.length === 0) return <p className="text-sm text-muted">{p.noOperators}</p>;

  return (
    <div className="flex flex-col gap-6">
      <section className="rounded-2xl border border-line bg-white p-6">
        <h3 className="text-sm font-semibold text-ink">{p.weekTitle}</h3>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[52rem] table-fixed text-sm">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th scope="col" className="w-36 pb-2 font-normal"><span className="sr-only">{p.operator}</span></th>
                {days.map((d) => <th key={d} scope="col" className="pb-2 font-normal">{d}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {active.map((o) => (
                <tr key={o.id} className="align-top">
                  <th scope="row" className="py-3 pr-3 text-left font-heading text-base font-normal text-ink">{o.name}</th>
                  {days.map((d, i) => (
                    <td key={d} className="py-3 pr-2">
                      <ShiftCell operatorId={o.id} weekday={i + 1} shifts={shifts.filter((x) => x.operatorId === o.id && x.weekday === i + 1)} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-white p-6">
        <h3 className="text-sm font-semibold text-ink">{p.overridesTitle}</h3>
        <p className="mt-1 text-sm text-muted">{p.overridesLead}</p>
        {overrides.length === 0 ? (
          <p className="mt-4 text-sm text-muted">{p.overridesEmpty}</p>
        ) : (
          <ul className="mt-4 divide-y divide-line">
            {overrides.map((x) => <OverrideRow key={x.id} row={x} name={name.get(x.operatorId) ?? "—"} />)}
          </ul>
        )}
        <OverrideForm operators={active} />
      </section>
    </div>
  );
}

function ShiftCell({ operatorId, weekday, shifts }: { operatorId: string; weekday: number; shifts: ShiftRow[] }) {
  const { t } = useAdminLocale();
  const p = t.callsSection.settingsPage;
  const { pending, run } = useAction();
  const [open, setOpen] = useState(false);
  const [range, setRange] = useState({ start: "09:00", end: "18:00" });
  return (
    <div className="flex flex-col items-start gap-1">
      {shifts.length === 0 && !open && <span className="text-xs text-muted" aria-label={p.noShift} title={p.noShift}>—</span>}
      {shifts.map((x) => (
        <span key={x.id} className="inline-flex items-center gap-0.5 rounded-full bg-main-subtle py-0.5 pl-2 pr-0.5 text-xs tabular-nums text-ink">
          {x.start}–{x.end}
          <button type="button" disabled={pending} aria-label={`${p.remove} ${x.start}–${x.end}`} className="rounded-full p-0.5 hover:bg-main-lighter"
            onClick={() => run("deleteShift", { id: x.id }, p.removed)}>
            <X size={11} aria-hidden />
          </button>
        </span>
      ))}
      {open ? (
        <form
          className="flex flex-col gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            run("saveShift", { operatorId, weekday, start: range.start, end: range.end }, p.saved, () => setOpen(false));
          }}
        >
          <input type="time" aria-label={p.start} required value={range.start} onChange={(e) => setRange({ ...range, start: e.target.value })} className={cn(field, "w-full px-1.5 py-1 text-xs")} />
          <input type="time" aria-label={p.end} required value={range.end} onChange={(e) => setRange({ ...range, end: e.target.value })} className={cn(field, "w-full px-1.5 py-1 text-xs")} />
          <span className="flex gap-1">
            <button type="submit" disabled={pending} className="rounded-lg bg-main px-2 py-1 text-xs text-champagne hover:bg-main-dark">{p.add}</button>
            <button type="button" onClick={() => setOpen(false)} aria-label={t.common.cancel} className="rounded-lg px-1.5 text-muted hover:text-ink"><X size={12} aria-hidden /></button>
          </span>
        </form>
      ) : (
        <button type="button" onClick={() => setOpen(true)} aria-label={p.addShift} title={p.addShift}
          className="rounded-md p-0.5 text-muted hover:bg-champagne-dark hover:text-ink focus-visible:outline-2 focus-visible:outline-main">
          <Plus size={13} aria-hidden />
        </button>
      )}
    </div>
  );
}

function OverrideRow({ row, name }: { row: ShiftOverrideRow; name: string }) {
  const { t, locale } = useAdminLocale();
  const p = t.callsSection.settingsPage;
  const { pending, run } = useAction();
  const date = new Intl.DateTimeFormat(locale === "uk" ? "uk-UA" : locale === "ru" ? "ru-RU" : "en-GB", {
    timeZone: "UTC", weekday: "short", day: "numeric", month: "long",
  }).format(new Date(`${row.date}T12:00:00Z`));
  return (
    <li className="flex items-center gap-4 py-2.5 text-sm">
      <span className="w-44 text-ink">{date}</span>
      <span className="w-32 text-ink">{name}</span>
      <span className={cn("tabular-nums", row.start ? "text-ink" : "text-warning")}>{row.start ? `${row.start}–${row.end}` : p.dayOff}</span>
      <button type="button" disabled={pending} aria-label={p.remove} title={p.remove} className={cn(iconBtn, "ml-auto")}
        onClick={() => run("deleteShiftOverride", { id: row.id }, p.removed)}>
        <Trash2 size={14} aria-hidden />
      </button>
    </li>
  );
}

function OverrideForm({ operators }: { operators: Operator[] }) {
  const { t } = useAdminLocale();
  const p = t.callsSection.settingsPage;
  const { pending, run } = useAction();
  const [v, setV] = useState({ operatorId: operators[0]?.id ?? "", date: "", off: true, start: "09:00", end: "18:00" });
  return (
    <form
      className="mt-5 flex flex-wrap items-end gap-3 border-t border-line pt-5"
      onSubmit={(e) => {
        e.preventDefault();
        run("saveShiftOverride", {
          operatorId: v.operatorId, date: v.date, start: v.off ? null : v.start, end: v.off ? null : v.end,
        }, p.saved, () => setV({ ...v, date: "" }));
      }}
    >
      <Label text={p.operator}>
        <select value={v.operatorId} onChange={(e) => setV({ ...v, operatorId: e.target.value })} className={field}>
          {operators.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
      </Label>
      <Label text={p.date}>
        <input type="date" required value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} className={field} />
      </Label>
      <label className="inline-flex items-center gap-2 pb-2 text-sm text-ink">
        <input type="checkbox" checked={v.off} onChange={(e) => setV({ ...v, off: e.target.checked })} className="size-4 accent-[#8B7B6B]" />
        {p.dayOff}
      </label>
      <Label text={p.start}>
        <input type="time" disabled={v.off} required={!v.off} value={v.start} onChange={(e) => setV({ ...v, start: e.target.value })} className={field} />
      </Label>
      <Label text={p.end}>
        <input type="time" disabled={v.off} required={!v.off} value={v.end} onChange={(e) => setV({ ...v, end: e.target.value })} className={field} />
      </Label>
      <button type="submit" disabled={pending || !v.date} className={primaryBtn}><Plus size={14} aria-hidden />{p.add}</button>
    </form>
  );
}

/* ───────────────────────── Лінії ───────────────────────── */

export function LinesEditor({ operators, assignments, allowedLines }: { operators: Operator[]; assignments: LineAssignmentRow[]; allowedLines: string[] }) {
  const { t } = useAdminLocale();
  const p = t.callsSection.settingsPage;
  const { pending, run } = useAction();
  const active = operators.filter((o) => o.active);
  const name = new Map(operators.map((o) => [o.id, o.name]));
  const [v, setV] = useState({ line: allowedLines[0] ?? "", operatorId: active[0]?.id ?? "", fromDate: "", toDate: "" });

  return (
    <section className="rounded-2xl border border-line bg-white p-6">
      {assignments.length === 0 ? (
        <p className="text-sm text-muted">{p.assignmentsEmpty}</p>
      ) : (
        <ul className="divide-y divide-line">
          {assignments.map((a) => (
            <li key={a.id} className="flex items-center gap-4 py-2.5 text-sm">
              <span className="w-20 font-semibold tabular-nums text-ink">{a.line}</span>
              <span className="w-32 text-ink">{name.get(a.operatorId) ?? "—"}</span>
              <span className="tabular-nums text-muted">{a.fromDate} — {a.toDate ?? p.openEnded}</span>
              <button type="button" disabled={pending} aria-label={p.remove} title={p.remove} className={cn(iconBtn, "ml-auto")}
                onClick={() => run("deleteLineAssignment", { id: a.id }, p.removed)}>
                <Trash2 size={14} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {active.length === 0 ? (
        <p className="mt-4 text-sm text-muted">{p.noOperators}</p>
      ) : (
        <form
          className="mt-5 flex flex-wrap items-end gap-3 border-t border-line pt-5"
          onSubmit={(e) => {
            e.preventDefault();
            run("saveLineAssignment", { line: v.line, operatorId: v.operatorId, fromDate: v.fromDate, toDate: v.toDate || null }, p.saved,
              () => setV({ ...v, fromDate: "", toDate: "" }));
          }}
        >
          <Label text={p.line}>
            <select value={v.line} onChange={(e) => setV({ ...v, line: e.target.value })} className={field}>
              {allowedLines.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
          </Label>
          <Label text={p.operator}>
            <select value={v.operatorId} onChange={(e) => setV({ ...v, operatorId: e.target.value })} className={field}>
              {active.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </Label>
          <Label text={p.fromDate}>
            <input type="date" required value={v.fromDate} onChange={(e) => setV({ ...v, fromDate: e.target.value })} className={field} />
          </Label>
          <Label text={p.toDate}>
            <input type="date" value={v.toDate} onChange={(e) => setV({ ...v, toDate: e.target.value })} className={field} />
          </Label>
          <button type="submit" disabled={pending || !v.fromDate || !v.line} className={primaryBtn}><Plus size={14} aria-hidden />{p.add}</button>
        </form>
      )}
    </section>
  );
}

/* ───────────────────────── Пайплайн ───────────────────────── */

export function PipelineForm({ settings, allowedLines }: { settings: CallsSettings; allowedLines: string[] }) {
  const { t } = useAdminLocale();
  const p = t.callsSection.settingsPage;
  const { pending, run } = useAction();
  const [v, setV] = useState(settings);
  const [saved, setSaved] = useState(false);
  const lineOptions = [...new Set([...allowedLines, ...settings.lines])];
  const toggle = <T,>(list: T[], x: T, on: boolean) => (on ? [...list, x] : list.filter((y) => y !== x));
  const dirty = JSON.stringify(v) !== JSON.stringify(settings);

  return (
    <div className="flex flex-col gap-6">
      <form
        className="flex flex-col gap-6 rounded-2xl border border-line bg-white p-6"
        onSubmit={(e) => {
          e.preventDefault();
          run("saveCallsSettingsAction", v, p.saved, () => setSaved(true));
        }}
      >
        <fieldset>
          <legend className="text-xs text-muted">{p.linesField}</legend>
          <div className="mt-2 flex flex-wrap gap-4">
            {lineOptions.map((l) => (
              <label key={l} className="inline-flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" checked={v.lines.includes(l)} onChange={(e) => setV({ ...v, lines: toggle(v.lines, l, e.target.checked) })} className="size-4 accent-[#8B7B6B]" />
                <span className="tabular-nums">{l}</span>
              </label>
            ))}
          </div>
          <p className="mt-1 text-[11px] text-muted">{p.linesHint(allowedLines.join(", ") || "—")}</p>
        </fieldset>
        <Label text={p.minSeconds} hint={p.minSecondsHint} className="w-full max-w-sm">
          <input type="number" min={0} max={600} required value={v.minSeconds}
            onChange={(e) => setV({ ...v, minSeconds: Number(e.target.value) })} className={cn(field, "w-28")} />
        </Label>
        <fieldset>
          <legend className="text-xs text-muted">{p.directions}</legend>
          <div className="mt-2 flex gap-5">
            {([["in", p.dirIn], ["out", p.dirOut]] as const).map(([d, l]) => (
              <label key={d} className="inline-flex items-center gap-2 text-sm text-ink">
                <input type="checkbox" checked={v.analyzeDirections.includes(d)}
                  onChange={(e) => setV({ ...v, analyzeDirections: toggle(v.analyzeDirections, d, e.target.checked) })} className="size-4 accent-[#8B7B6B]" />
                {l}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex items-start gap-2 text-sm text-ink">
          <input type="checkbox" checked={v.autoPoll} onChange={(e) => setV({ ...v, autoPoll: e.target.checked })} className="mt-0.5 size-4 accent-[#8B7B6B]" />
          <span>
            {p.autoPoll}
            <span className="block text-[11px] text-muted">{p.autoPollHint}</span>
          </span>
        </label>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
          <p className="text-xs text-muted">{p.noAudio}</p>
          <button type="submit" disabled={pending || !dirty} className={primaryBtn}>{pending ? p.saving : p.save}</button>
        </div>
      </form>
      {saved && <ReanalyzePeriod />}
    </div>
  );
}

/* ───────────────────────── Критерії ───────────────────────── */

export function CriteriaEditor({ criteria, callTypes }: { criteria: CriterionDef[]; callTypes: string[] }) {
  return (
    <div className="flex flex-col gap-3">
      {criteria.map((c) => <CriterionForm key={c.key} c={c} callTypes={callTypes} />)}
    </div>
  );
}

type StepDraft = { label: string; done: string; na: string };

function CriterionForm({ c, callTypes }: { c: CriterionDef; callTypes: string[] }) {
  const { t } = useAdminLocale();
  const s = t.callsSection;
  const p = s.settingsPage;
  const { pending, run } = useAction();
  const initial = {
    title: c.title, description: c.description, kind: c.kind, active: c.active,
    weights: { ...c.weights } as Record<string, number>, steps: c.steps.map((x) => ({ ...x })) as StepDraft[],
  };
  const [v, setV] = useState(initial);
  const [saved, setSaved] = useState(false);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  const setStep = (i: number, patch: Partial<StepDraft>) => setV({ ...v, steps: v.steps.map((x, j) => (j === i ? { ...x, ...patch } : x)) });

  return (
    <details className="group rounded-2xl border border-line bg-white">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl px-6 py-4 hover:bg-champagne focus-visible:outline-2 focus-visible:outline-main [&::-webkit-details-marker]:hidden">
        <span className="font-heading text-lg text-ink">{c.title}</span>
        <span className="text-xs text-muted">{p.kinds[c.kind]}</span>
        {c.kind === "checklist" && <span className="text-xs text-muted">{p.stepsCount(c.steps.length)}</span>}
        {!c.active && <span className="rounded-full bg-champagne-dark px-2 py-0.5 text-xs text-muted">{p.inactive}</span>}
        <span className="ml-auto text-xs text-muted transition-transform group-open:rotate-180" aria-hidden>▾</span>
      </summary>
      <form
        className="flex flex-col gap-5 border-t border-line px-6 py-5"
        onSubmit={(e) => {
          e.preventDefault();
          const weights = Object.fromEntries(Object.entries(v.weights).filter(([, w]) => Number.isFinite(w)));
          run("saveCriterion", {
            key: c.key, title: v.title, description: v.description, kind: v.kind, sortOrder: c.sortOrder, active: v.active,
            weights, steps: v.kind === "checklist" ? v.steps : [],
          }, p.saved, () => setSaved(true));
        }}
      >
        <div className="grid gap-4 md:grid-cols-[1fr_12rem_auto] md:items-end">
          <Label text={p.critTitle}>
            <input required maxLength={120} value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} className={field} />
          </Label>
          <Label text={p.kind}>
            <select value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as CriterionDef["kind"] })} className={field}>
              {(["checklist", "judged", "redflag"] as const).map((k) => <option key={k} value={k}>{p.kinds[k]}</option>)}
            </select>
          </Label>
          <label className="inline-flex items-center gap-2 pb-2 text-sm text-ink">
            <input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} className="size-4 accent-[#8B7B6B]" />
            {p.active}
          </label>
        </div>
        <Label text={p.description}>
          <textarea rows={2} maxLength={1000} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} className={cn(field, "resize-y")} />
        </Label>

        <fieldset>
          <legend className="text-xs text-muted">{p.weights}</legend>
          <div className="mt-2 grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
            {callTypes.map((type) => (
              <label key={type} className="flex items-center justify-between gap-2 text-xs text-ink">
                <span className="min-w-0 truncate" title={s.type[type] ?? type}>{s.type[type] ?? type}</span>
                <input type="number" min={0} max={100} value={v.weights[type] ?? 0}
                  onChange={(e) => setV({ ...v, weights: { ...v.weights, [type]: e.target.value === "" ? 0 : Number(e.target.value) } })}
                  className={cn(field, "w-16 px-1.5 py-1 text-right tabular-nums")} />
              </label>
            ))}
          </div>
        </fieldset>

        {v.kind === "checklist" && (
          <fieldset>
            <legend className="text-xs text-muted">{p.steps}</legend>
            <ol className="mt-2 flex flex-col gap-3">
              {v.steps.map((st, i) => (
                <li key={i} className="grid gap-2 rounded-xl bg-champagne p-3 md:grid-cols-[14rem_1fr_1fr_auto]">
                  <Label text={`${p.stepLabel} ${i + 1}`}>
                    <input required maxLength={120} value={st.label} onChange={(e) => setStep(i, { label: e.target.value })} className={field} />
                  </Label>
                  <Label text={p.stepDone}>
                    <textarea required rows={2} maxLength={1000} value={st.done} onChange={(e) => setStep(i, { done: e.target.value })} className={cn(field, "resize-y")} />
                  </Label>
                  <Label text={p.stepNa}>
                    <textarea rows={2} maxLength={1000} value={st.na} onChange={(e) => setStep(i, { na: e.target.value })} className={cn(field, "resize-y")} />
                  </Label>
                  <button type="button" aria-label={p.removeStep} title={p.removeStep} className={cn(iconBtn, "self-start md:mt-5")}
                    onClick={() => setV({ ...v, steps: v.steps.filter((_, j) => j !== i) })}>
                    <Trash2 size={14} aria-hidden />
                  </button>
                </li>
              ))}
            </ol>
            <button type="button" className={cn(secondaryBtn, "mt-3")} disabled={v.steps.length >= 12}
              onClick={() => setV({ ...v, steps: [...v.steps, { label: "", done: "", na: "" }] })}>
              <Plus size={14} aria-hidden />{p.addStep}
            </button>
          </fieldset>
        )}

        <div className="flex items-center justify-end gap-3 border-t border-line pt-4">
          <span className="mr-auto text-[11px] text-muted">{p.key}: {c.key}</span>
          <button type="submit" disabled={pending || !dirty} className={primaryBtn}>{pending ? p.saving : p.save}</button>
        </div>
      </form>
      {saved && <div className="px-6 pb-5"><ReanalyzePeriod /></div>}
    </details>
  );
}

/** "Переаналізувати за період": re-queues only; the analyses happen during the next syncs. */
export function ReanalyzePeriod() {
  const { t } = useAdminLocale();
  const p = t.callsSection.settingsPage;
  const router = useRouter();
  const [pending, start] = useTransition();
  const today = new Date();
  const iso = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(d);
  const [v, setV] = useState({ from: iso(new Date(today.getTime() - 6 * 86_400_000)), to: iso(today) });
  const [queued, setQueued] = useState<number | null>(null);

  function go(e: React.FormEvent) {
    e.preventDefault();
    if (!window.confirm(p.reanalyzeConfirm(v.from, v.to))) return;
    start(async () => {
      try {
        const res = await callsAction("reanalyze", { from: v.from, to: v.to });
        if (!res.ok) throw new Error(res.error);
        setQueued(res.queued);
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error && !err.message.startsWith("callsAction") ? err.message : p.reanalyzeFailed);
      }
    });
  }

  return (
    <div role="status" className="rounded-xl border border-warning/30 bg-warning-light/60 p-4">
      <p className="text-sm text-ink">{p.reanalyzeHint}</p>
      <form onSubmit={go} className="mt-3 flex flex-wrap items-end gap-3" aria-label={p.reanalyzeTitle}>
        <Label text={t.callsSection.period.from}>
          <input type="date" required value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })} className={field} />
        </Label>
        <Label text={t.callsSection.period.to}>
          <input type="date" required value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} className={field} />
        </Label>
        <button type="submit" disabled={pending} className={secondaryBtn}>
          <RotateCcw size={14} className={cn(pending && "animate-spin")} aria-hidden />
          {p.reanalyzeTitle}
        </button>
      </form>
      <p className="mt-2 text-xs text-muted">{queued === null ? p.reanalyzeNote : p.reanalyzeQueued(queued)}</p>
    </div>
  );
}

/* ───────────────────────── На перевірку ───────────────────────── */

export function ReviewQueue({ rows, total, operators }: { rows: ReviewQueueRow[]; total: number; operators: Operator[] }) {
  const { t, locale } = useAdminLocale();
  const p = t.callsSection.settingsPage;
  const active = operators.filter((o) => o.active);
  if (rows.length === 0) return <p className="rounded-2xl border border-line bg-white px-6 py-12 text-center text-sm text-muted">{p.reviewEmpty}</p>;
  return (
    <div className="overflow-hidden rounded-2xl border border-line bg-white">
      <ul className="divide-y divide-line">
        {rows.map((r) => <ReviewRow key={r.id} r={r} operators={active} locale={locale} />)}
      </ul>
      {total > rows.length && <p className="border-t border-line px-6 py-3 text-xs text-muted">{p.reviewMore(rows.length, total)}</p>}
    </div>
  );
}

function ReviewRow({ r, operators, locale }: { r: ReviewQueueRow; operators: Operator[]; locale: "uk" | "ru" | "en" }) {
  const { t } = useAdminLocale();
  const s = t.callsSection;
  const p = s.settingsPage;
  const { pending, run } = useAction();
  const unknown = r.attributionMethod === "unknown" || !r.operatorName;
  return (
    <li className="grid gap-4 px-6 py-4 md:grid-cols-[1fr_auto] md:items-center">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          <Link href={`/admin/calls/${r.id}`} className="tabular-nums text-ink underline-offset-4 hover:underline">{fmtDateTime(r.startedAt, locale)}</Link>
          <span className="inline-flex items-center gap-1.5">
            <span className={unknown ? "text-muted" : "text-ink"}>{unknown ? s.listPage.noOperator : r.operatorName}</span>
            <AttributionBadge method={r.attributionMethod} s={s} />
          </span>
          {r.heardName && <span>{p.heard(r.heardName)}</span>}
          <ScoreBar score={r.score} />
        </p>
        <p className="mt-1.5 text-sm font-medium text-warning">{r.reviewReason ? s.reviewReason[r.reviewReason] ?? r.reviewReason : s.callPage.reviewReason}</p>
        {r.verdict && <p className="mt-1 line-clamp-1 text-sm text-ink" title={r.verdict}>{r.verdict}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={p.reassign}>
        {operators.map((o) => (
          <button key={o.id} type="button" disabled={pending} className={secondaryBtn}
            title={`${p.reassign}: ${o.name}`}
            onClick={() => run("setCallOperator", { callId: r.id, operatorId: o.id }, p.reassigned)}>
            {o.name}
          </button>
        ))}
        <button type="button" disabled={pending} className={primaryBtn} onClick={() => run("confirmReview", { callId: r.id }, p.confirmed)}>
          {p.confirm}
        </button>
      </div>
    </li>
  );
}
