import { NextRequest, NextResponse } from "next/server";
import { isAutoPollEnabled } from "@/lib/calls/config";
import { generateWeeklyBriefing } from "@/lib/calls/briefing";
import { kyivWeekStartStr, kyivDateStr, periodRange } from "@/lib/calls/metrics";
import { releaseStuckCalls } from "@/lib/db/queries/calls";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Vercel Cron (vercel.json: 03:00 UTC daily): housekeeping (stuck calls). Recordings are not stored, so there is no audio retention.
// On Mondays (Europe/Kyiv) it also writes the AI briefing for the week that just ended; a failure there never fails the release.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isAutoPollEnabled()) return NextResponse.json({ skipped: "not production" });
  try {
    const released = await releaseStuckCalls();
    const now = new Date();
    let briefing: { weekStart: string; generated: boolean; error?: string } | undefined;
    if (kyivDateStr(now) === kyivWeekStartStr(now)) {
      const prevWeek = periodRange("week", new Date(now.getTime() - 7 * 86_400_000)).from;
      try {
        const b = await generateWeeklyBriefing(prevWeek);
        briefing = { weekStart: kyivWeekStartStr(prevWeek), generated: b !== null };
      } catch (e) {
        console.error("[calls] weekly briefing failed", e instanceof Error ? e.message : "unknown");
        briefing = { weekStart: kyivWeekStartStr(prevWeek), generated: false, error: e instanceof Error ? e.message : "unknown" };
      }
    }
    return NextResponse.json({ released, briefing });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "unknown" }, { status: 500 });
  }
}
