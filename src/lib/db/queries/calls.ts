import { sql } from "../client";
import type {
  AttributionMethod, BinotelCall, CallDirection, CallOutcome, CallStatus, CallType, LineAssignment, Operator,
  OperatorRole, Segment, Shift, ShiftOverride,
} from "@/lib/calls/types";
import type { CallAnalysis } from "@/lib/calls/analysis-schema";
import type { Transcription } from "@/lib/calls/transcribe";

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

// ---------------------------------------------------------------------------
// Processing pipeline
// ---------------------------------------------------------------------------

export interface CallRow {
  id: string;
  generalCallId: string;
  line: string;
  direction: CallDirection;
  startedAt: Date;
  billsec: number;
  isNewCaller: boolean;
  status: CallStatus;
  attempts: number;
  operatorId: string | null;
  manualOperator: boolean;
}

function rowToCall(r: Record<string, unknown>): CallRow {
  return {
    id: r.id as string,
    generalCallId: r.general_call_id as string,
    line: r.line as string,
    direction: r.direction as CallDirection,
    startedAt: new Date(r.started_at as string),
    billsec: Number(r.billsec),
    isNewCaller: Boolean(r.is_new_caller),
    status: r.status as CallStatus,
    attempts: Number(r.attempts),
    operatorId: (r.operator_id as string | null) ?? null,
    manualOperator: Boolean(r.manual_operator),
  };
}

export async function getCallById(id: string): Promise<CallRow | null> {
  const rows = await sql`SELECT * FROM calls WHERE id = ${id}`;
  return rows[0] ? rowToCall(rows[0]) : null;
}

/** Atomically takes the newest queued call (concurrent crons never get the same row). */
export async function claimNextCall(excludeIds: string[] = []): Promise<CallRow | null> {
  const rows = await sql`
    UPDATE calls SET status = 'transcribing', attempts = attempts + 1, updated_at = now()
    WHERE id = (
      SELECT id FROM calls WHERE status = 'queued' AND attempts < 3 AND id <> ALL(${excludeIds}::uuid[])
      ORDER BY started_at DESC LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    RETURNING *`;
  return rows[0] ? rowToCall(rows[0]) : null;
}

/**
 * A function that timed out mid-call leaves its row in transcribing/analyzing forever.
 * Rows untouched for `olderThanMs` go back to the queue (or to failed once attempts are used up).
 */
export async function releaseStuckCalls(olderThanMs = 15 * 60_000): Promise<number> {
  const cutoff = new Date(Date.now() - olderThanMs).toISOString();
  const rows = await sql`
    UPDATE calls
    SET status = CASE WHEN attempts < 3 THEN 'queued' ELSE 'failed' END,
        error = 'перервано (тайм-аут)', updated_at = now()
    WHERE status IN ('transcribing', 'analyzing') AND updated_at < ${cutoff}
    RETURNING id`;
  return rows.length;
}

export async function setCallStatus(callId: string, status: CallStatus): Promise<void> {
  await sql`UPDATE calls SET status = ${status}, updated_at = now() WHERE id = ${callId}`;
}

export async function getTranscript(callId: string): Promise<Transcription | null> {
  const rows = await sql`SELECT language, channels, segments FROM call_transcripts WHERE call_id = ${callId}`;
  const r = rows[0];
  if (!r) return null;
  return {
    language: (r.language as string | null) ?? "",
    channels: Number(r.channels ?? 0),
    segments: (r.segments as Segment[]) ?? [],
  };
}

export async function saveTranscript(callId: string, t: Transcription): Promise<void> {
  await sql`
    INSERT INTO call_transcripts (call_id, language, channels, segments)
    VALUES (${callId}, ${t.language}, ${t.channels}, ${JSON.stringify(t.segments)}::jsonb)
    ON CONFLICT (call_id) DO UPDATE
      SET language = EXCLUDED.language, channels = EXCLUDED.channels,
          segments = EXCLUDED.segments, updated_at = now()`;
}

export interface SaveAnalysisInput {
  result: CallAnalysis;
  model: string;
  promptVersion: string;
  usage: { input: number; cachedInput: number; output: number };
  costUsd: number | null;
}

/**
 * Stores a new analysis as the latest one; earlier analyses are kept as history (is_latest=false),
 * flipped in the same transaction so the partial unique index never sees two latest rows.
 * Returns whether this is the call's first analysis.
 */
export async function saveAnalysis(callId: string, a: SaveAnalysisInput): Promise<{ isFirst: boolean }> {
  const prev = await sql`SELECT 1 FROM call_analyses WHERE call_id = ${callId} LIMIT 1`;
  await sql.transaction([
    sql`UPDATE call_analyses SET is_latest = false, updated_at = now() WHERE call_id = ${callId} AND is_latest`,
    sql`
      INSERT INTO call_analyses (call_id, is_latest, model, prompt_version, result, input_tokens, output_tokens, cost_usd)
      VALUES (${callId}, true, ${a.model}, ${a.promptVersion}, ${JSON.stringify(a.result)}::jsonb,
        ${a.usage.input}, ${a.usage.output}, ${a.costUsd})`,
  ]);
  return { isFirst: prev.length === 0 };
}

export interface FinishCallFields {
  operatorId: string | null;
  attributionMethod: AttributionMethod;
  needsReview: boolean;
  reviewReason: string | null;
  callType: CallType;
  graded: boolean;
  missedIntroBy: string | null;
  outcome: CallOutcome;
  score: number | null;
  introducedName: boolean;
  heardName: string | null;
  redFlag: boolean;
  verdict: string;
}

export async function finishCall(callId: string, f: FinishCallFields): Promise<void> {
  await sql`
    UPDATE calls SET status = 'done', error = NULL, operator_id = ${f.operatorId},
      attribution_method = ${f.attributionMethod}, needs_review = ${f.needsReview}, review_reason = ${f.reviewReason},
      call_type = ${f.callType}, graded = ${f.graded}, missed_intro_by = ${f.missedIntroBy}, outcome = ${f.outcome},
      score = ${f.score}, introduced_name = ${f.introducedName}, heard_name = ${f.heardName},
      red_flag = ${f.redFlag}, verdict = ${f.verdict}, updated_at = now()
    WHERE id = ${callId}`;
}

export async function skipCall(callId: string, reason: string): Promise<void> {
  await sql`UPDATE calls SET status = 'skipped', error = ${reason}, updated_at = now() WHERE id = ${callId}`;
}

/** Back to the queue while attempts remain, otherwise failed. The error text is kept for the UI. */
export async function failCall(callId: string, error: string): Promise<void> {
  await sql`
    UPDATE calls SET status = CASE WHEN attempts < 3 THEN 'queued' ELSE 'failed' END,
      error = ${error.slice(0, 500)}, updated_at = now()
    WHERE id = ${callId}`;
}

/**
 * Re-queues calls in the range (or the given ids) with attempts reset. Done rows are re-analysed
 * (history kept by saveAnalysis); skipped rows are re-evaluated against the CURRENT settings, the
 * same rule as sync.ts shouldAnalyze (ANSWER, billsec >= min, direction enabled). Rows being worked
 * on right now are left alone. manual_operator rows keep their operator (finishCall is given it).
 */
export async function requeueCalls(
  filter: { ids?: string[]; from?: Date; to?: Date },
  settings: { minSeconds: number; analyzeDirections: CallDirection[] },
): Promise<number> {
  const ids = filter.ids && filter.ids.length > 0 ? filter.ids : null;
  const from = filter.from ? filter.from.toISOString() : null;
  const to = filter.to ? filter.to.toISOString() : null;
  const rows = await sql`
    UPDATE calls SET status = 'queued', attempts = 0, error = NULL, updated_at = now()
    WHERE (${ids}::uuid[] IS NULL OR id = ANY(${ids}::uuid[]))
      AND (${from}::timestamptz IS NULL OR started_at >= ${from}::timestamptz)
      AND (${to}::timestamptz IS NULL OR started_at < ${to}::timestamptz)
      AND (
        status IN ('done', 'failed', 'queued')
        OR (status = 'skipped'
            AND disposition = 'ANSWER'
            AND billsec >= ${settings.minSeconds}
            AND direction = ANY(${settings.analyzeDirections}::text[]))
      )
    RETURNING id`;
  return rows.length;
}

export interface AttributionContext {
  operators: Operator[];
  assignments: LineAssignment[];
  shifts: Shift[];
  overrides: ShiftOverride[];
}

export async function loadAttributionContext(): Promise<AttributionContext> {
  const [ops, asg, sh, ov] = await Promise.all([
    sql`SELECT id, name, aliases, role, active FROM call_operators`,
    sql`SELECT line, operator_id, to_char(from_date, 'YYYY-MM-DD') AS from_date,
          to_char(to_date, 'YYYY-MM-DD') AS to_date FROM call_line_assignments`,
    sql`SELECT operator_id, weekday, to_char(start_time, 'HH24:MI') AS start_time,
          to_char(end_time, 'HH24:MI') AS end_time FROM call_shifts`,
    sql`SELECT operator_id, to_char(date, 'YYYY-MM-DD') AS date, to_char(start_time, 'HH24:MI') AS start_time,
          to_char(end_time, 'HH24:MI') AS end_time FROM call_shift_overrides`,
  ]);
  return {
    operators: ops.map((r) => ({
      id: r.id as string, name: r.name as string, aliases: (r.aliases as string[]) ?? [],
      role: r.role as OperatorRole, active: Boolean(r.active),
    })),
    assignments: asg.map((r) => ({
      line: r.line as string, operatorId: r.operator_id as string,
      fromDate: r.from_date as string, toDate: (r.to_date as string | null) ?? null,
    })),
    shifts: sh.map((r) => ({
      operatorId: r.operator_id as string, weekday: Number(r.weekday),
      start: r.start_time as string, end: r.end_time as string,
    })),
    overrides: ov.map((r) => ({
      operatorId: r.operator_id as string, date: r.date as string,
      start: (r.start_time as string | null) ?? null, end: (r.end_time as string | null) ?? null,
    })),
  };
}

// ---------------------------------------------------------------------------
// Metrics (Task 7). Aggregates read only status='done' rows and the latest analysis.
// ---------------------------------------------------------------------------

export interface CallAggRow {
  id: string;
  startedAt: Date;
  direction: CallDirection;
  operatorId: string | null;
  operatorName: string | null;
  attributionMethod: AttributionMethod;
  callType: CallType | null;
  graded: boolean;
  outcome: CallOutcome | null;
  score: number | null;
  introducedName: boolean | null;
  missedIntroBy: string | null;
  redFlag: boolean;
  needsReview: boolean;
  verdict: string | null;
  refusalCategory: string | null;
  objections: { category: string; handled: boolean }[];
  improvements: { issue: string; impact: string }[];
  criteria: { key: string; score: number | null }[];
}

/** Done calls in [from, to) with the slim slice of the latest analysis that aggregates need. */
export async function fetchCallAggRows(from: Date, to: Date): Promise<CallAggRow[]> {
  const rows = await sql`
    SELECT c.id, c.started_at, c.direction, c.operator_id, o.name AS operator_name, c.attribution_method,
      c.call_type, c.graded, c.outcome, c.score, c.introduced_name, c.missed_intro_by, c.red_flag,
      c.needs_review, c.verdict,
      a.result->'refusalReason'->>'category' AS refusal_category,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('category', x->>'category', 'handled', x->'handled'))
                FROM jsonb_array_elements(COALESCE(a.result->'objections', '[]'::jsonb)) x), '[]'::jsonb) AS objections,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('issue', x->>'issue', 'impact', x->>'impact'))
                FROM jsonb_array_elements(COALESCE(a.result->'improvements', '[]'::jsonb)) x), '[]'::jsonb) AS improvements,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('key', x->>'key', 'score', x->'score'))
                FROM jsonb_array_elements(COALESCE(a.result->'criteria', '[]'::jsonb)) x), '[]'::jsonb) AS criteria
    FROM calls c
    LEFT JOIN call_operators o ON o.id = c.operator_id
    LEFT JOIN call_analyses a ON a.call_id = c.id AND a.is_latest
    WHERE c.status = 'done' AND c.started_at >= ${from.toISOString()} AND c.started_at < ${to.toISOString()}
    ORDER BY c.started_at`;
  return rows.map((r) => ({
    id: r.id as string,
    startedAt: new Date(r.started_at as string),
    direction: r.direction as CallDirection,
    operatorId: (r.operator_id as string | null) ?? null,
    operatorName: (r.operator_name as string | null) ?? null,
    attributionMethod: r.attribution_method as AttributionMethod,
    callType: (r.call_type as CallType | null) ?? null,
    graded: Boolean(r.graded),
    outcome: (r.outcome as CallOutcome | null) ?? null,
    score: r.score === null || r.score === undefined ? null : Number(r.score),
    introducedName: r.introduced_name === null || r.introduced_name === undefined ? null : Boolean(r.introduced_name),
    missedIntroBy: (r.missed_intro_by as string | null) ?? null,
    redFlag: Boolean(r.red_flag),
    needsReview: Boolean(r.needs_review),
    verdict: (r.verdict as string | null) ?? null,
    refusalCategory: (r.refusal_category as string | null) ?? null,
    objections: ((r.objections as { category: string; handled: unknown }[]) ?? []).map((o) => ({
      category: o.category, handled: o.handled === true,
    })),
    improvements: (r.improvements as { issue: string; impact: string }[]) ?? [],
    criteria: ((r.criteria as { key: string; score: unknown }[]) ?? []).map((c) => ({
      key: c.key, score: typeof c.score === "number" ? c.score : null,
    })),
  }));
}

/** Metadata-only counts for the configured lines (any status): answered and missed incoming calls. */
export async function fetchLineCounts(lines: string[], from: Date, to: Date): Promise<{ answered: number; missed: number }> {
  const rows = await sql`
    SELECT count(*) FILTER (WHERE disposition = 'ANSWER') AS answered,
           count(*) FILTER (WHERE disposition <> 'ANSWER') AS missed
    FROM calls
    WHERE direction = 'in' AND line = ANY(${lines}::text[])
      AND started_at >= ${from.toISOString()} AND started_at < ${to.toISOString()}`;
  return { answered: Number(rows[0]?.answered ?? 0), missed: Number(rows[0]?.missed ?? 0) };
}

export async function getWeeklyBriefing(weekStart: string): Promise<string | null> {
  const rows = await sql`SELECT text FROM call_weekly_briefings WHERE week_start = ${weekStart}::date`;
  return (rows[0]?.text as string | undefined) ?? null;
}

export async function upsertWeeklyBriefing(weekStart: string, text: string, stats: unknown): Promise<void> {
  await sql`
    INSERT INTO call_weekly_briefings (week_start, text, stats)
    VALUES (${weekStart}::date, ${text}, ${JSON.stringify(stats)}::jsonb)
    ON CONFLICT (week_start) DO UPDATE SET text = EXCLUDED.text, stats = EXCLUDED.stats, updated_at = now()`;
}
