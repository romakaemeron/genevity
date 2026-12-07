import { NextRequest } from "next/server";
import { requireCallsApiSession } from "@/lib/auth/calls-access";
import { CALL_EXPORT_MAX_ROWS, fetchCallsForExport } from "@/lib/db/queries/calls";
import { buildCallsCsv, kyivDateTime } from "@/lib/calls/csv";
import { periodRange } from "@/lib/calls/metrics";
import { getAdminLocale } from "@/app/(admin)/admin/_i18n/server";
import { adminStrings } from "@/app/(admin)/admin/_i18n/strings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/** GET ?from=YYYY-MM-DD&to=YYYY-MM-DD (Kyiv days, `to` inclusive; default: this week). Roles admin | callcenter. */
export async function GET(req: NextRequest) {
  const auth = await requireCallsApiSession();
  if ("response" in auth) return auth.response;

  const from = req.nextUrl.searchParams.get("from") ?? undefined;
  const to = req.nextUrl.searchParams.get("to") ?? undefined;
  if ((from && !YMD.test(from)) || (to && !YMD.test(to)) || (!!from !== !!to) || (from && to && from > to)) {
    return Response.json({ error: "Invalid range" }, { status: 400 });
  }
  const range = from && to ? periodRange("custom", new Date(), from, to) : periodRange("week", new Date());
  const { rows, truncated } = await fetchCallsForExport(range.from, range.to);
  const csv = buildCallsCsv(rows, adminStrings[await getAdminLocale()].callsSection, {
    truncatedAt: truncated ? CALL_EXPORT_MAX_ROWS : undefined,
  });

  const name = `genevity-dzvinky-${from ?? kyivDateTime(range.from).slice(0, 10)}_${to ?? kyivDateTime(new Date(range.to.getTime() - 1)).slice(0, 10)}.csv`;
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
