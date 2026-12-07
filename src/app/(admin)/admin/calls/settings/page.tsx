import Link from "next/link";
import { requireCallsPage } from "@/lib/auth/calls-access";
import { CALL_TYPES } from "@/lib/calls/analysis-schema";
import { getCallsConfig } from "@/lib/calls/config";
import { loadCriteria } from "@/lib/calls/criteria";
import { kyivDateStr } from "@/lib/calls/metrics";
import { getCallsSettings } from "@/lib/calls/settings";
import {
  listLineAssignments, listOperatorsFull, listReviewQueue, listShiftOverrides, listShifts,
} from "@/lib/db/queries/calls";
import { cn } from "@/lib/utils";
import { getAdminStrings } from "../../_i18n/server";
import {
  CriteriaEditor, LinesEditor, OperatorsEditor, PipelineForm, ReviewQueue, ScheduleEditor,
} from "../_components/settings-forms";

export const dynamic = "force-dynamic";

const TABS = ["operators", "schedule", "lines", "pipeline", "criteria", "review"] as const;
type Tab = (typeof TABS)[number];
/** Reminders and wrong numbers are never graded, so they carry no weights. */
const WEIGHTED_TYPES = CALL_TYPES.filter((t) => t !== "out_reminder" && t !== "wrong_number");
/** Exceptions older than this no longer matter for new calls. */
const OVERRIDE_LOOKBACK_DAYS = 14;

function overridesSince(): string {
  return kyivDateStr(new Date(Date.now() - OVERRIDE_LOOKBACK_DAYS * 86_400_000));
}

type Search = Promise<Record<string, string | string[] | undefined>>;

/** Налаштування: tabs in the URL (?tab=); each tab loads only its own data. */
export default async function CallsSettingsPage({ searchParams }: { searchParams: Search }) {
  await requireCallsPage();
  const raw = (await searchParams).tab;
  const tab: Tab = (TABS as readonly string[]).includes(String(raw)) ? (raw as Tab) : "operators";
  const [t, operators, review] = await Promise.all([getAdminStrings(), listOperatorsFull(), listReviewQueue(100)]);
  const p = t.callsSection.settingsPage;
  const allowedLines = getCallsConfig().lines;

  let body: React.ReactNode;
  let lead: string = "";
  switch (tab) {
    case "operators":
      lead = p.opsLead;
      body = <OperatorsEditor operators={operators} />;
      break;
    case "schedule": {
      lead = p.scheduleLead;
      const [shifts, overrides] = await Promise.all([listShifts(), listShiftOverrides(overridesSince())]);
      body = <ScheduleEditor operators={operators} shifts={shifts} overrides={overrides} />;
      break;
    }
    case "lines":
      lead = p.linesLead;
      body = <LinesEditor operators={operators} assignments={await listLineAssignments()} allowedLines={allowedLines} />;
      break;
    case "pipeline":
      lead = p.pipelineLead;
      body = <PipelineForm settings={await getCallsSettings()} allowedLines={allowedLines} />;
      break;
    case "criteria":
      lead = p.criteriaLead;
      body = <CriteriaEditor criteria={await loadCriteria()} callTypes={[...WEIGHTED_TYPES]} />;
      break;
    case "review":
      lead = review.total ? p.reviewLead(review.total) : "";
      body = <ReviewQueue rows={review.rows} total={review.total} operators={operators} />;
      break;
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-8 pb-16 pt-8">
      <header className="mb-6">
        <h1 className="font-heading text-3xl text-ink">{p.title}</h1>
        <p className="mt-1 text-sm text-muted">{p.subtitle}</p>
      </header>

      <nav className="mb-6 flex flex-wrap gap-1 rounded-full border border-line bg-white p-0.5 sm:inline-flex" aria-label={p.title}>
        {TABS.map((k) => {
          const active = k === tab;
          return (
            <Link
              key={k}
              href={`/admin/calls/settings?tab=${k}`}
              aria-current={active ? "page" : undefined}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-main",
                active ? "bg-main text-champagne" : "text-ink hover:bg-champagne-dark",
              )}
            >
              {p.tabs[k]}
              {k === "review" && review.total > 0 && (
                <span className={cn("rounded-full px-1.5 text-[11px] tabular-nums", active ? "bg-champagne/20" : "bg-warning-light text-warning")}>
                  {review.total}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {lead && <p className="mb-5 max-w-[72ch] font-heading text-lg leading-snug text-ink">{lead}</p>}
      {body}
    </div>
  );
}
