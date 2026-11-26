function posInt(raw: string | undefined, fallback: number): number {
  const n = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function getCallsConfig(): { lines: string[]; minSeconds: number; retentionDays: number } {
  return {
    lines: (process.env.BINOTEL_LINES ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    minSeconds: posInt(process.env.CALL_MIN_SECONDS, 30),
    retentionDays: posInt(process.env.CALL_AUDIO_RETENTION_DAYS, 90),
  };
}

/** Automatic polling runs only in production; manual sync works anywhere. */
export function isAutoPollEnabled(): boolean {
  return process.env.VERCEL_ENV === "production";
}
