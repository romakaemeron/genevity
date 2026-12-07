import Link from "next/link";
import { ArrowDownLeft, ArrowUpRight, Flag } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { AdminLocale, AdminStrings } from "../../_i18n/strings";

// Presentation helpers shared by the Дзвінки screens. Server-safe (no hooks).

type S = AdminStrings["callsSection"];

/** Colour only for meaning (spec §7.6): good ≥ 75, warn 50–74, bad < 50. */
export function scoreTone(score: number | null): "good" | "warn" | "bad" | "none" {
  if (score === null) return "none";
  return score >= 75 ? "good" : score >= 50 ? "warn" : "bad";
}

const TONE_TEXT = { good: "text-success", warn: "text-warning", bad: "text-error", none: "text-muted" } as const;
const TONE_BG = { good: "bg-success", warn: "bg-warning", bad: "bg-error", none: "bg-line" } as const;
export const toneText = (score: number | null) => TONE_TEXT[scoreTone(score)];

export const intlLocale = (l: AdminLocale) => (l === "uk" ? "uk-UA" : l === "ru" ? "ru-RU" : "en-GB");

export function fmtDateTime(d: Date, l: AdminLocale): string {
  return new Intl.DateTimeFormat(intlLocale(l), {
    timeZone: "Europe/Kyiv", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
  }).format(d);
}

export function fmtDay(d: Date, l: AdminLocale, withYear = false): string {
  return new Intl.DateTimeFormat(intlLocale(l), {
    timeZone: "Europe/Kyiv", day: "numeric", month: "long", ...(withYear ? { year: "numeric" } : {}),
  }).format(d);
}

export const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
export const num = (v: number | null, digits = 0) => (v === null ? "—" : v.toFixed(digits));

/** Seconds → m:ss (or h:mm:ss). */
export function clock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Thin horizontal score bar with the number; colour by tone. */
export function ScoreBar({ score, className }: { score: number | null; className?: string }) {
  if (score === null) return <span className="text-xs text-muted">—</span>;
  const tone = scoreTone(score);
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <span className="relative h-1.5 w-16 overflow-hidden rounded-full bg-champagne-darker" aria-hidden>
        <span className={cn("absolute inset-y-0 left-0 rounded-full", TONE_BG[tone])} style={{ width: `${score}%` }} />
      </span>
      <span className={cn("w-7 text-right text-sm font-semibold tabular-nums", TONE_TEXT[tone])}>{score}</span>
    </span>
  );
}

/** Attribution badge: how the operator was determined (brief: за голосом / за графіком / …). */
export function AttributionBadge({ method, s }: { method: string; s: S }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-px text-[11px] leading-4",
        method === "unknown" ? "border-warning/40 text-warning" : "border-line text-muted",
      )}
    >
      {s.badge[method] ?? method}
    </span>
  );
}

const OUTCOME_STYLE: Record<string, string> = {
  booked: "bg-success-light text-success",
  not_booked: "bg-error-light text-error",
  callback_agreed: "bg-warning-light text-warning",
  resolved: "bg-champagne-dark text-ink",
  na: "bg-champagne-dark text-muted",
};

export function OutcomePill({ outcome, s }: { outcome: string | null; s: S }) {
  if (!outcome) return <span className="text-xs text-muted">—</span>;
  return (
    <span className={cn("inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium", OUTCOME_STYLE[outcome])}>
      {s.outcome[outcome] ?? outcome}
    </span>
  );
}

export function DirectionIcon({ direction, s }: { direction: string; s: S }) {
  const Icon = direction === "out" ? ArrowUpRight : ArrowDownLeft;
  const label = direction === "out" ? s.listPage.outgoing : s.listPage.incoming;
  return <Icon size={14} className="shrink-0 text-muted" aria-label={label} role="img" />;
}

export function RedFlagMark({ label }: { label: string }) {
  return <Flag size={13} className="shrink-0 fill-error text-error" aria-label={label} role="img" />;
}

/** A card section on the calls screens: heading, a one-line conclusion, then the details. */
export function Panel({
  title, lead, children, className, action,
}: { title: string; lead?: ReactNode; children?: ReactNode; className?: string; action?: ReactNode }) {
  return (
    <section className={cn("rounded-2xl border border-line bg-white p-6", className)}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-ink">{title}</h2>
        {action}
      </div>
      {lead && <p className="mt-2 font-heading text-lg leading-snug text-ink">{lead}</p>}
      {children && <div className="mt-4">{children}</div>}
    </section>
  );
}

/** Compact clickable call row (best/worst, operator lists). */
export function CallLine({
  href, time, operator, score, verdict,
}: { href: string; time: string; operator: string; score: number | null; verdict: string | null }) {
  return (
    <Link
      href={href}
      className="group grid grid-cols-[auto_1fr] items-start gap-x-4 gap-y-1 rounded-lg px-2 py-2.5 -mx-2 hover:bg-champagne focus-visible:outline-2 focus-visible:outline-main"
    >
      <ScoreBar score={score} className="pt-0.5" />
      <span className="min-w-0">
        <span className="flex gap-3 text-xs text-muted"><span>{time}</span><span>{operator}</span></span>
        <span className="line-clamp-2 text-sm text-ink group-hover:underline">{verdict ?? "—"}</span>
      </span>
    </Link>
  );
}
