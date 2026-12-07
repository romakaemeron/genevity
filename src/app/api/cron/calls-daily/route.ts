import { NextRequest, NextResponse } from "next/server";
import { isAutoPollEnabled } from "@/lib/calls/config";
import { releaseStuckCalls } from "@/lib/db/queries/calls";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Vercel Cron (vercel.json: 03:00 UTC daily): housekeeping (stuck calls). Recordings are not stored, so there is no audio retention.
// TODO(Task 7): on Mondays (Europe/Kyiv) also call generateWeeklyBriefing here.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isAutoPollEnabled()) return NextResponse.json({ skipped: "not production" });
  try {
    const released = await releaseStuckCalls();
    return NextResponse.json({ released });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "unknown" }, { status: 500 });
  }
}
