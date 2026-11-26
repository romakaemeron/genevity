import { sql } from "@/lib/db/client";
import { getCallsConfig } from "./config";
import type { CallDirection } from "./types";

export type CallsSettings = {
  lines: string[];
  minSeconds: number;
  analyzeDirections: CallDirection[];
  autoPoll: boolean;
  audioRetentionDays: number;
};

export async function getCallsSettings(): Promise<CallsSettings> {
  const rows = await sql`SELECT lines, min_seconds, analyze_directions, auto_poll, audio_retention_days FROM call_settings WHERE id = 1`;
  const r = rows[0];
  if (r) {
    return {
      lines: r.lines as string[],
      minSeconds: Number(r.min_seconds),
      analyzeDirections: r.analyze_directions as CallDirection[],
      autoPoll: Boolean(r.auto_poll),
      audioRetentionDays: Number(r.audio_retention_days),
    };
  }
  const c = getCallsConfig();
  return {
    lines: c.lines,
    minSeconds: c.minSeconds,
    analyzeDirections: ["in"],
    autoPoll: true,
    audioRetentionDays: c.retentionDays,
  };
}

export async function saveCallsSettings(s: CallsSettings, by: string): Promise<void> {
  await sql`
    INSERT INTO call_settings (id, lines, min_seconds, analyze_directions, auto_poll, audio_retention_days, updated_at, updated_by)
    VALUES (1, ${s.lines}, ${s.minSeconds}, ${s.analyzeDirections}, ${s.autoPoll}, ${s.audioRetentionDays}, now(), ${by})
    ON CONFLICT (id) DO UPDATE SET
      lines = EXCLUDED.lines, min_seconds = EXCLUDED.min_seconds, analyze_directions = EXCLUDED.analyze_directions,
      auto_poll = EXCLUDED.auto_poll, audio_retention_days = EXCLUDED.audio_retention_days,
      updated_at = now(), updated_by = EXCLUDED.updated_by`;
}
