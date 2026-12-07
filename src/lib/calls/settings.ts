import { z } from "zod";
import { sql } from "@/lib/db/client";
import { getCallsConfig } from "./config";
import type { CallDirection } from "./types";

/**
 * Admin-editable pipeline settings (spec §7.9). Recordings are never stored, so there is no
 * audio-retention setting (the legacy `audio_retention_days` column is left untouched).
 */
export const callsSettingsSchema = z.object({
  lines: z
    .array(z.string().trim().regex(/^\d{1,10}$/, "Лінія — лише цифри"))
    .min(1, "Вкажіть хоча б одну лінію")
    .max(20)
    .transform((l) => [...new Set(l)])
    // Only lines this deployment is allowed to analyse (global constraint: BINOTEL_LINES); read at parse time.
    .superRefine((lines, ctx) => {
      const allowed = new Set(getCallsConfig().lines);
      const bad = lines.filter((l) => !allowed.has(l));
      if (bad.length) {
        ctx.addIssue({ code: "custom", message: `Лінія не дозволена: ${bad.join(", ")} (дозволено: ${[...allowed].join(", ") || "жодної"})` });
      }
    }),
  minSeconds: z.number().int().min(0).max(600),
  analyzeDirections: z
    .array(z.enum(["in", "out"]))
    .min(1, "Оберіть хоча б один напрямок")
    .transform((d) => [...new Set(d)] as CallDirection[]),
  autoPoll: z.boolean(),
});

export type CallsSettings = z.infer<typeof callsSettingsSchema>;

export async function getCallsSettings(): Promise<CallsSettings> {
  const rows = await sql`SELECT lines, min_seconds, analyze_directions, auto_poll FROM call_settings WHERE id = 1`;
  const r = rows[0];
  if (r) {
    return {
      lines: r.lines as string[],
      minSeconds: Number(r.min_seconds),
      analyzeDirections: r.analyze_directions as CallDirection[],
      autoPoll: Boolean(r.auto_poll),
    };
  }
  const c = getCallsConfig();
  return { lines: c.lines, minSeconds: c.minSeconds, analyzeDirections: ["in"], autoPoll: true };
}

/** Validates (throws on invalid input) and stores the single settings row. */
export async function saveCallsSettings(input: CallsSettings, by: string): Promise<CallsSettings> {
  const s = callsSettingsSchema.parse(input);
  await sql`
    INSERT INTO call_settings (id, lines, min_seconds, analyze_directions, auto_poll, updated_at, updated_by)
    VALUES (1, ${s.lines}, ${s.minSeconds}, ${s.analyzeDirections}, ${s.autoPoll}, now(), ${by})
    ON CONFLICT (id) DO UPDATE SET
      lines = EXCLUDED.lines, min_seconds = EXCLUDED.min_seconds, analyze_directions = EXCLUDED.analyze_directions,
      auto_poll = EXCLUDED.auto_poll, updated_at = now(), updated_by = EXCLUDED.updated_by`;
  return s;
}
