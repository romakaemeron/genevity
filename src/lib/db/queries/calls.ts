import { sql } from "../client";
import type { BinotelCall } from "@/lib/calls/types";

/** Insert a call; returns true when a new row was inserted (false if it already existed). */
export async function upsertCall(
  c: BinotelCall,
  status: "queued" | "skipped",
  skipReason: string | null = null,
): Promise<boolean> {
  const rows = await sql`
    INSERT INTO calls (general_call_id, line, direction, disposition, started_at, billsec, waitsec,
      external_number, is_new_caller, who_hung_up, status, error)
    VALUES (${c.generalCallId}, ${c.line}, ${c.direction}, ${c.disposition}, ${c.startedAt.toISOString()},
      ${c.billsec}, ${c.waitsec}, ${c.externalNumber}, ${c.isNewCaller}, ${c.whoHungUp}, ${status}, ${skipReason})
    ON CONFLICT (general_call_id) DO NOTHING
    RETURNING id`;
  return rows.length > 0;
}

export async function getSyncState(line: string): Promise<Date | null> {
  const rows = await sql`SELECT last_synced_at FROM call_sync_state WHERE line = ${line}`;
  const v = rows[0]?.last_synced_at;
  return v ? new Date(v as string) : null;
}

export async function setSyncState(line: string, at: Date): Promise<void> {
  await sql`
    INSERT INTO call_sync_state (line, last_synced_at) VALUES (${line}, ${at.toISOString()})
    ON CONFLICT (line) DO UPDATE SET last_synced_at = EXCLUDED.last_synced_at`;
}
