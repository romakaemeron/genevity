"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RotateCcw, ThumbsDown, ThumbsUp } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useAdminLocale } from "../../_i18n/context";
import { callsAction } from "./calls-action";

/** Operator select → setCallOperator (manual attribution, survives re-analysis). */
export function OperatorSelect({
  callId, operatorId, operators,
}: { callId: string; operatorId: string | null; operators: { id: string; name: string; active: boolean }[] }) {
  const { t } = useAdminLocale();
  const c = t.callsSection.callPage;
  const router = useRouter();
  const [value, setValue] = useState(operatorId ?? "");
  const [pending, start] = useTransition();

  function change(next: string) {
    const prev = value;
    setValue(next);
    start(async () => {
      try {
        const res = await callsAction("setCallOperator", { callId, operatorId: next || null });
        if (!res.ok) throw new Error(res.error);
        toast.success(c.operatorSaved);
        router.refresh();
      } catch (e) {
        setValue(prev);
        toast.error(e instanceof Error && !e.message.startsWith("callsAction") ? e.message : c.operatorFailed);
      }
    });
  }

  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {c.operator}
      <select
        value={value}
        disabled={pending}
        onChange={(e) => change(e.target.value)}
        className="rounded-lg border border-line bg-white px-2.5 py-1.5 text-sm text-ink focus-visible:outline-2 focus-visible:outline-main disabled:opacity-60"
      >
        <option value="">{c.operatorNone}</option>
        {operators.filter((o) => o.active || o.id === operatorId).map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </select>
    </label>
  );
}

/** Re-queues the call; processing happens on the next sync (or "Синхронізувати зараз"), not here. */
export function ReanalyzeButton({ callId }: { callId: string }) {
  const { t } = useAdminLocale();
  const c = t.callsSection.callPage;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [queued, setQueued] = useState(false);

  function run() {
    start(async () => {
      try {
        const res = await callsAction("reanalyze", { callId });
        if (!res.ok) throw new Error(res.error);
        setQueued(true);
        toast.success(c.reanalyzeQueued);
        router.refresh();
      } catch {
        toast.error(c.reanalyzeFailed);
      }
    });
  }

  return (
    <div className="flex flex-col items-start gap-1">
      <button
        type="button"
        onClick={run}
        disabled={pending}
        className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-3 py-1.5 text-sm text-ink hover:bg-champagne-dark focus-visible:outline-2 focus-visible:outline-main disabled:opacity-60"
      >
        <RotateCcw size={14} className={cn(pending && "animate-spin")} aria-hidden />
        {pending ? c.reanalyzing : c.reanalyze}
      </button>
      {queued && <p role="status" className="max-w-xs text-xs text-muted">{c.reanalyzeQueued}</p>}
    </div>
  );
}

/** 👍/👎 on one AI judgement of one analysis → voteOnJudgement (one vote per user, analysis and target; voting again replaces it). */
export function Vote({
  callId, analysisId, target, initial,
}: { callId: string; analysisId: string; target: string; initial?: 1 | -1 }) {
  const { t } = useAdminLocale();
  const c = t.callsSection.callPage;
  const [vote, setVote] = useState<1 | -1 | undefined>(initial);
  const [pending, start] = useTransition();

  function cast(v: 1 | -1) {
    const prev = vote;
    setVote(v);
    start(async () => {
      try {
        const res = await callsAction("voteOnJudgement", { callId, analysisId, target, vote: v });
        if (!res.ok) throw new Error(res.error);
        toast.success(c.voteSaved);
      } catch {
        setVote(prev);
        toast.error(c.voteFailed);
      }
    });
  }

  const btn = (on: boolean) =>
    cn(
      "rounded-md p-1 transition-colors focus-visible:outline-2 focus-visible:outline-main disabled:opacity-60",
      on ? "bg-main text-champagne" : "text-muted hover:bg-champagne-dark hover:text-ink",
    );
  return (
    <span className="inline-flex shrink-0 gap-0.5">
      <button type="button" disabled={pending} aria-pressed={vote === 1} aria-label={c.voteUp} title={c.voteUp} onClick={() => cast(1)} className={btn(vote === 1)}>
        <ThumbsUp size={13} aria-hidden />
      </button>
      <button type="button" disabled={pending} aria-pressed={vote === -1} aria-label={c.voteDown} title={c.voteDown} onClick={() => cast(-1)} className={btn(vote === -1)}>
        <ThumbsDown size={13} aria-hidden />
      </button>
    </span>
  );
}
