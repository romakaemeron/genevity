"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays } from "lucide-react";
import NativeButton from "@/components/ui/Button";
import type { PullRange } from "@/lib/calls/admin-actions";
import { useAdminLocale } from "../../_i18n/context";
import { callsAction } from "./calls-action";

const DAY_MS = 86_400_000;
const PERIODS = [{ key: "day", days: 1 }, { key: "week", days: 7 }, { key: "month", days: 30 }] as const;
/** Two at a time: Binotel answers error 106 to requests that follow each other too closely. */
const PARALLEL = 2;

type State =
  | { step: "choose" }
  | { step: "importing"; done: number; total: number }
  | { step: "confirm"; range: PullRange; inserted: number; count: number; costUsd: number }
  | { step: "analyzing"; done: number; failed: number; total: number; stopping: boolean }
  | { step: "end"; message: string; done?: number; failed?: number; total?: number };

/** "Завантажити за період": import last day/week/month → show count and cost → analyse only those calls. */
export default function PullPeriod() {
  const { t } = useAdminLocale();
  const p = t.callsSection.pull;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>({ step: "choose" });
  const stop = useRef(false);
  const busy = state.step === "importing" || state.step === "analyzing";

  // Leaving the section ends the run after the calls in progress; the rest stay queued.
  useEffect(() => {
    stop.current = false;
    return () => { stop.current = true; };
  }, []);

  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  async function load(days: number) {
    stop.current = false;
    const now = Date.now();
    const range = { from: new Date(now - days * DAY_MS).toISOString(), to: new Date(now).toISOString() };
    let inserted = 0;
    try {
      // Newest day first, one short request per day.
      for (let i = 0; i < days; i++) {
        if (stop.current) return;
        setState({ step: "importing", done: i, total: days });
        const res = await callsAction("pullImport", {
          from: new Date(now - (i + 1) * DAY_MS).toISOString(),
          to: new Date(now - i * DAY_MS).toISOString(),
        });
        if (!res.ok) throw new Error(res.error);
        inserted += res.inserted;
      }
      const est = await callsAction("pullEstimate", range);
      if (!est.ok) throw new Error(est.error);
      setState(est.count > 0
        ? { step: "confirm", range, inserted, count: est.count, costUsd: est.costUsd }
        : { step: "end", message: p.nothing(inserted) });
    } catch {
      setState({ step: "end", message: p.failed });
    }
    router.refresh();
  }

  async function analyze(range: PullRange, total: number) {
    stop.current = false;
    let done = 0;
    let end: "finished" | "noCredits" | "failed" = "finished";
    let halted = false;
    const failedIds: string[] = [];
    const show = () => setState({ step: "analyzing", done, failed: failedIds.length, total, stopping: stop.current });
    show();

    async function worker() {
      while (!stop.current && !halted) {
        const res = await callsAction("pullAnalyzeNext", { ...range, excludeIds: failedIds });
        if (!res.ok) throw new Error(res.error);
        if (res.result === "none") return;
        if (res.result === "blocked") {
          end = "noCredits";
          halted = true;
          return;
        }
        if (res.result === "failed") failedIds.push(res.callId);
        else done++;
        show();
      }
    }

    try {
      const started = await callsAction("pullStart", range);
      if (!started.ok) throw new Error(started.error);
      const runs = await Promise.allSettled(Array.from({ length: PARALLEL }, () => worker().catch((e) => { halted = true; throw e; })));
      if (end === "finished" && runs.some((r) => r.status === "rejected")) end = "failed";
    } catch {
      end = "failed";
    }
    const message = end === "finished" && stop.current ? p.stopped : p[end];
    setState({ step: "end", message, done, failed: failedIds.length, total });
    router.refresh();
  }

  function requestStop() {
    stop.current = true;
    setState((s) => (s.step === "analyzing" ? { ...s, stopping: true } : s));
  }

  function toggle() {
    if (busy) return;
    if (!open) setState({ step: "choose" });
    setOpen(!open);
  }

  const progress =
    state.step === "importing" ? state.done / state.total
    : state.step === "analyzing" ? Math.min(1, (state.done + state.failed) / state.total)
    : null;
  const counts = (s: { done: number; failed: number; total: number }) =>
    p.analyzing(s.done, s.total) + (s.failed ? `, ${p.failedCount(s.failed)}` : "");

  return (
    <div className="relative">
      <NativeButton type="button" variant="neutral" size="sm" onClick={toggle} disabled={busy}>
        <span className="inline-flex items-center gap-2">
          <CalendarDays size={14} aria-hidden />
          {p.open}
        </span>
      </NativeButton>
      {open && (
        <section
          aria-label={p.title}
          className="absolute right-0 top-full z-30 mt-2 w-[min(24rem,calc(100vw-4rem))] rounded-2xl border border-line bg-white p-4 text-sm text-ink shadow-lg"
        >
          <h2 className="font-medium">{p.title}</h2>
          {state.step === "choose" && (
            <>
              <p className="mt-1 text-xs text-muted">{p.hint}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {PERIODS.map((x) => (
                  <NativeButton key={x.key} type="button" variant="neutral" size="sm" onClick={() => load(x.days)}>{p[x.key]}</NativeButton>
                ))}
              </div>
            </>
          )}
          <div role="status" className="mt-2 space-y-2">
            {state.step === "importing" && <p>{p.importing(state.done, state.total)}</p>}
            {state.step === "confirm" && <p>{p.found(state.inserted, state.count, state.costUsd.toFixed(2))}</p>}
            {state.step === "analyzing" && <p>{state.stopping ? p.stopping : counts(state)}</p>}
            {state.step === "end" && (
              <>
                <p>{state.message}</p>
                {state.total !== undefined && (
                  <p className="text-xs text-muted">{counts({ done: state.done ?? 0, failed: state.failed ?? 0, total: state.total })}</p>
                )}
              </>
            )}
          </div>
          {progress !== null && (
            <>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-champagne-dark" aria-hidden>
                <div className="h-full bg-main transition-[width]" style={{ width: `${progress * 100}%` }} />
              </div>
              <p className="mt-2 text-xs text-muted">{p.keepOpen}</p>
            </>
          )}
          {state.step !== "choose" && state.step !== "importing" && (
            <div className="mt-3 flex flex-wrap gap-2">
              {state.step === "confirm" && (
                <NativeButton type="button" size="sm" onClick={() => analyze(state.range, state.count)}>{p.analyze(state.count)}</NativeButton>
              )}
              {state.step === "analyzing" ? (
                <NativeButton type="button" variant="neutral" size="sm" onClick={requestStop} disabled={state.stopping}>{p.stop}</NativeButton>
              ) : (
                <NativeButton type="button" variant="neutral" size="sm" onClick={toggle}>{p.close}</NativeButton>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
