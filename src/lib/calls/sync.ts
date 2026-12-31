import { listCallsForLine, BinotelError } from "./binotel";
import { getCallsSettings, type CallsSettings } from "./settings";
import { getOldestCallStart, getSyncState, setSyncState, upsertCall } from "@/lib/db/queries/calls";
import type { BinotelCall } from "./types";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// Binotel rejects a period of exactly 24h (error 106); 23h and shorter work. Slice at 12h for margin.
const SLICE_MS = 12 * HOUR;

export function computeSyncWindow(lastSyncedAt: Date | null, now: Date): { start: Date; stop: Date } {
  const start = lastSyncedAt ? new Date(lastSyncedAt.getTime() - 2 * HOUR) : new Date(now.getTime() - 30 * DAY);
  return { start, stop: now };
}

export function shouldAnalyze(
  c: BinotelCall,
  s: Pick<CallsSettings, "minSeconds" | "analyzeDirections">,
): boolean {
  return c.disposition === "ANSWER" && c.billsec >= s.minSeconds && s.analyzeDirections.includes(c.direction);
}

function skipReason(c: BinotelCall, s: Pick<CallsSettings, "minSeconds" | "analyzeDirections">): string {
  if (c.disposition !== "ANSWER") return "без відповіді";
  if (!s.analyzeDirections.includes(c.direction)) return "напрямок вимкнено";
  return "коротший за мінімум";
}

function slices(start: Date, stop: Date): { start: Date; stop: Date }[] {
  const out: { start: Date; stop: Date }[] = [];
  let a = start.getTime();
  const end = stop.getTime();
  while (a < end) {
    const b = Math.min(a + SLICE_MS, end);
    out.push({ start: new Date(a), stop: new Date(b) });
    a = b;
  }
  return out;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Binotel intermittently answers error 106 to a request that closely follows another one (even an
 * identical, valid request succeeds a few seconds later). binotel.ts already retries with 2s/4s backoff;
 * this adds slower outer retries per slice so a backfill does not abort on a transient 106.
 */
async function fetchSlice(line: string, w: { start: Date; stop: Date }, sleep: (ms: number) => Promise<void>) {
  const OUTER = 4;
  for (let attempt = 1; ; attempt++) {
    try {
      return await listCallsForLine(line, w.start, w.stop);
    } catch (e) {
      if (!(e instanceof BinotelError) || attempt >= OUTER) throw e;
      await sleep(10_000 * attempt);
    }
  }
}

/** Fetches one line for [start, stop) and stores calls we do not have yet. Known calls are left as they are. */
async function importWindow(
  line: string, start: Date, stop: Date, settings: CallsSettings, sleep: (ms: number) => Promise<void>,
): Promise<{ fetched: number; inserted: number; queued: number }> {
  let fetched = 0, inserted = 0, queued = 0;
  for (const w of slices(start, stop)) {
    const calls = await fetchSlice(line, w, sleep);
    fetched += calls.length;
    for (const c of calls) {
      const analyze = shouldAnalyze(c, settings);
      const isNew = await upsertCall(c, analyze ? "queued" : "skipped", analyze ? null : skipReason(c, settings));
      if (isNew) {
        inserted++;
        if (analyze) queued++;
      }
    }
  }
  return { fetched, inserted, queued };
}

/**
 * Manual import of an explicit window for all lines. Never moves the sync cursor, so regular sync leaves no gap.
 * The part regular sync has already covered is not asked for again: Binotel throttles (error 106) hard.
 */
export async function importRange(
  from: Date, to: Date, sleep: (ms: number) => Promise<void> = realSleep,
): Promise<{ inserted: number }> {
  const settings = await getCallsSettings();
  let inserted = 0;
  for (const line of settings.lines) {
    const [cursor, oldest] = await Promise.all([getSyncState(line), getOldestCallStart(line)]);
    let start = from;
    if (cursor && oldest && oldest <= from) {
      const covered = computeSyncWindow(cursor, to).start; // the same 2 h overlap as regular sync
      if (covered > start) start = covered;
    }
    if (start < to) inserted += (await importWindow(line, start, to, settings, sleep)).inserted;
  }
  return { inserted };
}

export async function syncLines(
  now: Date = new Date(),
  sleep: (ms: number) => Promise<void> = realSleep,
): Promise<{ line: string; fetched: number; inserted: number; queued: number }[]> {
  const settings = await getCallsSettings();
  const results: { line: string; fetched: number; inserted: number; queued: number }[] = [];
  for (const line of settings.lines) {
    const { start, stop } = computeSyncWindow(await getSyncState(line), now);
    const counts = await importWindow(line, start, stop, settings, sleep);
    await setSyncState(line, stop);
    results.push({ line, ...counts });
  }
  return results;
}
