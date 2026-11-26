import { NextRequest, NextResponse } from "next/server";
import { isAutoPollEnabled } from "@/lib/calls/config";
import { getCallsSettings } from "@/lib/calls/settings";
import { syncLines } from "@/lib/calls/sync";
import { processQueue } from "@/lib/calls/pipeline";
import { releaseStuckCalls } from "@/lib/db/queries/calls";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Vercel Cron (vercel.json: every 10 min) pulls new Binotel calls, then works through the queue.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isAutoPollEnabled()) return NextResponse.json({ skipped: "not production" });
  const start = Date.now();
  try {
    if (!(await getCallsSettings()).autoPoll) return NextResponse.json({ skipped: "disabled in settings" });

    const released = await releaseStuckCalls();
    let synced: Awaited<ReturnType<typeof syncLines>> | null = null;
    let syncError: string | null = null;
    try {
      synced = await syncLines();
    } catch (e) {
      // A Binotel outage must not stop the already queued calls from being processed.
      syncError = e instanceof Error ? e.message : "unknown";
    }
    const queue = await processQueue(5, start + 280_000);
    return NextResponse.json({ released, synced, syncError, ...queue });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "unknown" }, { status: 500 });
  }
}
