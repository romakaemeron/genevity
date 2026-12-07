import { NextRequest } from "next/server";
import { requireCallsApiSession } from "@/lib/auth/calls-access";
import { CALL_EXPORT_MAX_ROWS, fetchCallsForExport } from "@/lib/db/queries/calls";
import { buildCallsCsv, kyivDateTime } from "@/lib/calls/csv";
import { periodRange } from "@/lib/calls/metrics";
import { listConditions, parseCallListFilter } from "@/lib/calls/list-filter";
import { getAdminLocale } from "@/app/(admin)/admin/_i18n/server";
import { adminStrings } from "@/app/(admin)/admin/_i18n/strings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET ?from=YYYY-MM-DD&to=YYYY-MM-DD (Kyiv days, `to` inclusive) or ?period=week|month (default: this week),
 * plus the Дзвінки list filters (operator, type, outcome, refusal, objection, scoreMin, scoreMax, redFlag,
 * needsReview, all). Without `all=1` only analysed calls are exported, matching the list. Roles admin | callcenter.
 */
export async function GET(req: NextRequest) {
  const auth = await requireCallsApiSession();
  if ("response" in auth) return auth.response;

  const from = req.nextUrl.searchParams.get("from") ?? undefined;
  const to = req.nextUrl.searchParams.get("to") ?? undefined;
  if ((from && !YMD.test(from)) || (to && !YMD.test(to)) || (!!from !== !!to) || (from && to && from > to)) {
    return Response.json({ error: "Invalid range" }, { status: 400 });
  }
  const params = Object.fromEntries(req.nextUrl.searchParams);
  // Explicit dates always win over a `period` keyword.
  if (from && to) params.period = "custom";
  const filter = parseCallListFilter(params, "all");
  const range = periodRange(filter.period, new Date(), filter.from, filter.to);
  const { rows, truncated } = await fetchCallsForExport(range.from, range.to, listConditions(filter));
  const csv = buildCallsCsv(rows, adminStrings[await getAdminLocale()].callsSection, {
    truncatedAt: truncated ? CALL_EXPORT_MAX_ROWS : undefined,
  });

  const name = `genevity-dzvinky-${kyivDateTime(range.from).slice(0, 10)}_${kyivDateTime(new Date(range.to.getTime() - 1)).slice(0, 10)}.csv`;
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "no-store",
      "X-Row-Count": String(rows.length),
      "X-Truncated": truncated ? "1" : "0",
    },
  });
}
