import Link from "next/link";
import { cn } from "@/lib/utils";
import { callListQuery, type CallListFilter } from "@/lib/calls/list-filter";
import type { AdminStrings } from "../../_i18n/strings";

/**
 * (All time) / week / month / custom period switch. Plain links and a GET form, so it works without
 * JavaScript and never touches a server action. Other filters in `filter` are kept.
 */
export default function PeriodSwitch({
  basePath, filter, s, defaultFrom, defaultTo, allowAll = false,
}: {
  basePath: string;
  filter: CallListFilter;
  s: AdminStrings["callsSection"];
  /** Pre-filled custom dates (the currently shown range). */
  defaultFrom: string;
  defaultTo: string;
  /** Offer "all time" (the call list). */
  allowAll?: boolean;
}) {
  const p = s.period;
  const href = (period: "all" | "week" | "month") => {
    const q = callListQuery(filter, { period, from: undefined, to: undefined });
    return q ? `${basePath}?${q}` : basePath;
  };
  const keep = callListQuery(filter, { period: "week", from: undefined, to: undefined });
  const tab = (active: boolean) =>
    cn(
      "rounded-full px-3.5 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-main",
      active ? "bg-main text-champagne" : "text-ink hover:bg-champagne-dark",
    );

  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={p.label}>
      <div className="flex rounded-full border border-line bg-white p-0.5">
        {allowAll && (
          <Link href={href("all")} className={tab(filter.period === "all")} aria-current={filter.period === "all" ? "true" : undefined}>
            {p.all}
          </Link>
        )}
        <Link href={href("week")} className={tab(filter.period === "week")} aria-current={filter.period === "week" ? "true" : undefined}>
          {p.week}
        </Link>
        <Link href={href("month")} className={tab(filter.period === "month")} aria-current={filter.period === "month" ? "true" : undefined}>
          {p.month}
        </Link>
        <details className="group relative">
          <summary className={cn(tab(filter.period === "custom"), "cursor-pointer list-none [&::-webkit-details-marker]:hidden")}>
            {p.custom}
          </summary>
          <form
            // Remount when the shown range changes: defaultValue alone does not update a mounted input.
            key={`${defaultFrom}_${defaultTo}`}
            method="get"
            action={basePath}
            className="absolute left-auto right-0 top-full z-20 mt-2 flex w-[19rem] max-w-[calc(100vw-2rem)] flex-col gap-3 rounded-xl border border-line bg-white p-4 shadow-lg"
          >
            {[...new URLSearchParams(keep)].map(([k, v]) => (
              <input key={k} type="hidden" name={k} value={v} />
            ))}
            <input type="hidden" name="period" value="custom" />
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-xs text-muted">
                {p.from}
                <input type="date" name="from" required defaultValue={defaultFrom} className="w-full rounded-lg border border-line px-2 py-1.5 text-sm text-ink" />
              </label>
              <label className="flex flex-col gap-1 text-xs text-muted">
                {p.to}
                <input type="date" name="to" required defaultValue={defaultTo} className="w-full rounded-lg border border-line px-2 py-1.5 text-sm text-ink" />
              </label>
            </div>
            <button type="submit" className="rounded-lg bg-main px-3 py-1.5 text-sm text-champagne hover:bg-main-dark">
              {p.apply}
            </button>
          </form>
        </details>
      </div>
    </div>
  );
}
