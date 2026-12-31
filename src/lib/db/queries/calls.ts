import { sql } from "../client";
import type {
  AttributionMethod, BinotelCall, CallDirection, CallOutcome, CallStatus, CallType, LineAssignment, Operator,
  OperatorRole, Segment, Shift, ShiftOverride,
} from "@/lib/calls/types";
import type { CallAnalysis } from "@/lib/calls/analysis-schema";
import { countCallsQuery, exportCallsQuery, listCallsQuery, type CallListConditions } from "@/lib/calls/list-sql";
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

/** Start of the oldest stored call of a line; everything between it and the sync cursor has been imported. */
export async function getOldestCallStart(line: string): Promise<Date | null> {
  const rows = await sql`SELECT min(started_at) AS oldest FROM calls WHERE line = ${line}`;
  const v = rows[0]?.oldest;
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

/** Atomically takes the newest queued call, optionally only within [from, to) (concurrent runs never get the same row). */
export async function claimNextCall(
  excludeIds: string[] = [],
  range?: { from: Date; to: Date },
): Promise<CallRow | null> {
  const from = range ? range.from.toISOString() : null;
  const to = range ? range.to.toISOString() : null;
  const rows = await sql`
    UPDATE calls SET status = 'transcribing', attempts = attempts + 1, updated_at = now()
    WHERE id = (
      SELECT id FROM calls WHERE status = 'queued' AND attempts < 3 AND id <> ALL(${excludeIds}::uuid[])
        AND (${from}::timestamptz IS NULL OR started_at >= ${from}::timestamptz)
        AND (${to}::timestamptz IS NULL OR started_at < ${to}::timestamptz)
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
 * The AI provider is out of credits: the call itself is fine, so it goes back to the queue and
 * the attempt taken by claimNextCall is given back.
 */
export async function returnCallToQueue(callId: string, error: string): Promise<void> {
  await sql`
    UPDATE calls SET status = 'queued', attempts = GREATEST(attempts - 1, 0),
      error = ${error.slice(0, 500)}, updated_at = now()
    WHERE id = ${callId}`;
}

/** Calls in [from, to) that a period run would analyse: queued ones plus failed ones (retried). */
export async function countPendingCalls(range: { from: Date; to: Date }): Promise<number> {
  const rows = await sql`
    SELECT count(*)::int AS n FROM calls
    WHERE status IN ('queued', 'failed')
      AND started_at >= ${range.from.toISOString()} AND started_at < ${range.to.toISOString()}`;
  return Number(rows[0]?.n ?? 0);
}

/** Gives failed (and exhausted) calls in [from, to) a fresh set of attempts. Analysed calls are never touched. */
export async function requeueFailedCalls(range: { from: Date; to: Date }): Promise<number> {
  const rows = await sql`
    UPDATE calls SET status = 'queued', attempts = 0, error = NULL, updated_at = now()
    WHERE (status = 'failed' OR (status = 'queued' AND attempts >= 3))
      AND started_at >= ${range.from.toISOString()} AND started_at < ${range.to.toISOString()}
    RETURNING id`;
  return rows.length;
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

// ---------------------------------------------------------------------------
// Admin writes (Task 8 server actions). Inputs arrive already validated by zod.
// ---------------------------------------------------------------------------

export interface CallOperatorUpdate {
  operatorId: string | null;
  manualOperator: boolean;
  attributionMethod: AttributionMethod;
  needsReview: boolean;
}

/** Sets the call's operator (manual attribution); returns false when the call does not exist. */
export async function updateCallOperator(callId: string, u: CallOperatorUpdate): Promise<boolean> {
  const rows = await sql`
    UPDATE calls SET operator_id = ${u.operatorId}, manual_operator = ${u.manualOperator},
      attribution_method = ${u.attributionMethod}, needs_review = ${u.needsReview},
      review_reason = CASE WHEN ${u.needsReview} THEN review_reason ELSE NULL END, updated_at = now()
    WHERE id = ${callId}
    RETURNING id`;
  return rows.length > 0;
}

export async function clearCallReview(callId: string): Promise<boolean> {
  const rows = await sql`
    UPDATE calls SET needs_review = false, review_reason = NULL, updated_at = now() WHERE id = ${callId} RETURNING id`;
  return rows.length > 0;
}

/** One vote per (call, analysis, judgement target, user); voting again replaces the earlier vote. */
export async function upsertCallFeedback(
  callId: string, analysisId: string, target: string, vote: 1 | -1, userName: string,
): Promise<void> {
  await sql`
    INSERT INTO call_feedback (call_id, analysis_id, target, vote, user_name)
    VALUES (${callId}, ${analysisId}, ${target}, ${vote}, ${userName})
    ON CONFLICT (call_id, analysis_id, target, user_name) DO UPDATE SET vote = EXCLUDED.vote, updated_at = now()`;
}

export async function analysisBelongsToCall(analysisId: string, callId: string): Promise<boolean> {
  const rows = await sql`SELECT 1 FROM call_analyses WHERE id = ${analysisId} AND call_id = ${callId}`;
  return rows.length > 0;
}

export interface OperatorInput { id?: string; name: string; aliases: string[]; role: OperatorRole; active: boolean }

export async function upsertOperator(o: OperatorInput): Promise<string> {
  if (o.id) {
    const rows = await sql`
      UPDATE call_operators SET name = ${o.name}, aliases = ${o.aliases}, role = ${o.role}, active = ${o.active},
        updated_at = now()
      WHERE id = ${o.id} RETURNING id`;
    if (!rows[0]) throw new Error("Operator not found");
    return rows[0].id as string;
  }
  const rows = await sql`
    INSERT INTO call_operators (name, aliases, role, active)
    VALUES (${o.name}, ${o.aliases}, ${o.role}, ${o.active}) RETURNING id`;
  return rows[0].id as string;
}

/** Operators are archived, never deleted: past calls keep their attribution. */
export async function setOperatorActive(id: string, active: boolean): Promise<boolean> {
  const rows = await sql`UPDATE call_operators SET active = ${active}, updated_at = now() WHERE id = ${id} RETURNING id`;
  return rows.length > 0;
}

export interface LineAssignmentInput { id?: string; line: string; operatorId: string; fromDate: string; toDate: string | null }

export async function upsertLineAssignment(a: LineAssignmentInput): Promise<string> {
  if (a.id) {
    const rows = await sql`
      UPDATE call_line_assignments SET line = ${a.line}, operator_id = ${a.operatorId}, from_date = ${a.fromDate}::date,
        to_date = ${a.toDate}::date, updated_at = now()
      WHERE id = ${a.id} RETURNING id`;
    if (!rows[0]) throw new Error("Assignment not found");
    return rows[0].id as string;
  }
  const rows = await sql`
    INSERT INTO call_line_assignments (line, operator_id, from_date, to_date)
    VALUES (${a.line}, ${a.operatorId}, ${a.fromDate}::date, ${a.toDate}::date) RETURNING id`;
  return rows[0].id as string;
}

export async function removeLineAssignment(id: string): Promise<boolean> {
  return (await sql`DELETE FROM call_line_assignments WHERE id = ${id} RETURNING id`).length > 0;
}

export interface ShiftInput { id?: string; operatorId: string; weekday: number; start: string; end: string }

export async function upsertShift(s: ShiftInput): Promise<string> {
  if (s.id) {
    const rows = await sql`
      UPDATE call_shifts SET operator_id = ${s.operatorId}, weekday = ${s.weekday}, start_time = ${s.start}::time,
        end_time = ${s.end}::time, updated_at = now()
      WHERE id = ${s.id} RETURNING id`;
    if (!rows[0]) throw new Error("Shift not found");
    return rows[0].id as string;
  }
  const rows = await sql`
    INSERT INTO call_shifts (operator_id, weekday, start_time, end_time)
    VALUES (${s.operatorId}, ${s.weekday}, ${s.start}::time, ${s.end}::time) RETURNING id`;
  return rows[0].id as string;
}

export async function removeShift(id: string): Promise<boolean> {
  return (await sql`DELETE FROM call_shifts WHERE id = ${id} RETURNING id`).length > 0;
}

export interface ShiftOverrideInput { id?: string; operatorId: string; date: string; start: string | null; end: string | null }

export async function upsertShiftOverride(o: ShiftOverrideInput): Promise<string> {
  if (o.id) {
    const rows = await sql`
      UPDATE call_shift_overrides SET operator_id = ${o.operatorId}, date = ${o.date}::date,
        start_time = ${o.start}::time, end_time = ${o.end}::time, updated_at = now()
      WHERE id = ${o.id} RETURNING id`;
    if (!rows[0]) throw new Error("Override not found");
    return rows[0].id as string;
  }
  const rows = await sql`
    INSERT INTO call_shift_overrides (operator_id, date, start_time, end_time)
    VALUES (${o.operatorId}, ${o.date}::date, ${o.start}::time, ${o.end}::time) RETURNING id`;
  return rows[0].id as string;
}

export async function removeShiftOverride(id: string): Promise<boolean> {
  return (await sql`DELETE FROM call_shift_overrides WHERE id = ${id} RETURNING id`).length > 0;
}

export interface CriterionRowInput {
  key: string; title: string; description: string; kind: "checklist" | "judged" | "redflag";
  sortOrder: number; active: boolean; weights: Partial<Record<CallType, number>>;
  steps: { label: string; done: string; na: string }[];
}

/** Upsert by key. Checklist steps are stored; judged/redflag rows keep steps NULL. */
export async function upsertCriterion(c: CriterionRowInput): Promise<void> {
  const steps = c.kind === "checklist" && c.steps.length ? JSON.stringify(c.steps) : null;
  await sql`
    INSERT INTO call_criteria (key, title, description, kind, sort_order, active, weights, steps)
    VALUES (${c.key}, ${c.title}, ${c.description}, ${c.kind}, ${c.sortOrder}, ${c.active},
      ${JSON.stringify(c.weights)}::jsonb, ${steps}::jsonb)
    ON CONFLICT (key) DO UPDATE SET title = EXCLUDED.title, description = EXCLUDED.description, kind = EXCLUDED.kind,
      sort_order = EXCLUDED.sort_order, active = EXCLUDED.active, weights = EXCLUDED.weights, steps = EXCLUDED.steps,
      updated_at = now()`;
}

export interface CallExportRow {
  startedAt: Date;
  direction: CallDirection;
  operatorName: string | null;
  attributionMethod: AttributionMethod;
  callType: CallType | null;
  outcome: CallOutcome | null;
  score: number | null;
  introducedName: boolean | null;
  verdict: string | null;
  externalNumber: string | null;
}

export const CALL_EXPORT_MAX_ROWS = 20_000;

// ---------------------------------------------------------------------------
// Call list / call page (Task 9 screens)
// ---------------------------------------------------------------------------

export type { CallListConditions } from "@/lib/calls/list-sql";

const ALL_SYNCED: CallListConditions = { onlyDone: false };

export interface CallListRow {
  id: string;
  startedAt: Date;
  direction: CallDirection;
  billsec: number;
  status: CallStatus;
  operatorId: string | null;
  operatorName: string | null;
  attributionMethod: AttributionMethod;
  callType: CallType | null;
  outcome: CallOutcome | null;
  score: number | null;
  verdict: string | null;
  redFlag: boolean;
  needsReview: boolean;
}

/** One page of calls in [from, to), newest first, plus the total matching count. */
export async function listCalls(
  from: Date, to: Date, filter: CallListConditions, limit: number, offset: number,
): Promise<{ rows: CallListRow[]; total: number }> {
  const q = listCallsQuery(from, to, filter, limit, offset);
  const rows = (await sql.query(q.text, q.params)) as Record<string, unknown>[];
  let total = rows[0] ? Number(rows[0].total) : 0;
  if (rows.length === 0 && offset > 0) {
    // A page past the end has no row to carry the windowed count.
    const c = countCallsQuery(from, to, filter);
    total = Number(((await sql.query(c.text, c.params)) as Record<string, unknown>[])[0]?.total ?? 0);
  }
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id as string,
      startedAt: new Date(r.started_at as string),
      direction: r.direction as CallDirection,
      billsec: Number(r.billsec),
      status: r.status as CallStatus,
      operatorId: (r.operator_id as string | null) ?? null,
      operatorName: (r.operator_name as string | null) ?? null,
      attributionMethod: r.attribution_method as AttributionMethod,
      callType: (r.call_type as CallType | null) ?? null,
      outcome: (r.outcome as CallOutcome | null) ?? null,
      score: r.score === null || r.score === undefined ? null : Number(r.score),
      verdict: (r.verdict as string | null) ?? null,
      redFlag: Boolean(r.red_flag),
      needsReview: Boolean(r.needs_review),
    })),
  };
}

export interface CallOperatorOption { id: string; name: string; role: OperatorRole; active: boolean }

export async function listCallOperators(): Promise<CallOperatorOption[]> {
  const rows = await sql`SELECT id, name, role, active FROM call_operators ORDER BY active DESC, name`;
  return rows.map((r) => ({ id: r.id as string, name: r.name as string, role: r.role as OperatorRole, active: Boolean(r.active) }));
}

export interface CallDetail extends CallListRow {
  line: string;
  disposition: string;
  waitsec: number;
  isNewCaller: boolean;
  error: string | null;
  reviewReason: string | null;
  heardName: string | null;
  introducedName: boolean | null;
  manualOperator: boolean;
  analysis: {
    id: string;
    result: CallAnalysis;
    model: string | null;
    promptVersion: string | null;
    inputTokens: number | null;
    outputTokens: number | null;
    costUsd: number | null;
    createdAt: Date;
  } | null;
}

/** Everything the call page shows: the call row, its operator and the latest analysis. */
export async function getCallDetail(id: string): Promise<CallDetail | null> {
  const rows = await sql`
    SELECT c.*, o.name AS operator_name,
      a.id AS analysis_id, a.result, a.model, a.prompt_version, a.input_tokens, a.output_tokens, a.cost_usd, a.created_at AS analysed_at
    FROM calls c
    LEFT JOIN call_operators o ON o.id = c.operator_id
    LEFT JOIN call_analyses a ON a.call_id = c.id AND a.is_latest
    WHERE c.id = ${id}`;
  const r = rows[0];
  if (!r) return null;
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return {
    id: r.id as string,
    startedAt: new Date(r.started_at as string),
    direction: r.direction as CallDirection,
    billsec: Number(r.billsec),
    status: r.status as CallStatus,
    operatorId: (r.operator_id as string | null) ?? null,
    operatorName: (r.operator_name as string | null) ?? null,
    attributionMethod: r.attribution_method as AttributionMethod,
    callType: (r.call_type as CallType | null) ?? null,
    outcome: (r.outcome as CallOutcome | null) ?? null,
    score: num(r.score),
    verdict: (r.verdict as string | null) ?? null,
    redFlag: Boolean(r.red_flag),
    needsReview: Boolean(r.needs_review),
    line: r.line as string,
    disposition: r.disposition as string,
    waitsec: Number(r.waitsec),
    isNewCaller: Boolean(r.is_new_caller),
    error: (r.error as string | null) ?? null,
    reviewReason: (r.review_reason as string | null) ?? null,
    heardName: (r.heard_name as string | null) ?? null,
    introducedName: r.introduced_name === null || r.introduced_name === undefined ? null : Boolean(r.introduced_name),
    manualOperator: Boolean(r.manual_operator),
    analysis: r.result
      ? {
          id: r.analysis_id as string,
          result: r.result as CallAnalysis,
          model: (r.model as string | null) ?? null,
          promptVersion: (r.prompt_version as string | null) ?? null,
          inputTokens: num(r.input_tokens),
          outputTokens: num(r.output_tokens),
          costUsd: num(r.cost_usd),
          createdAt: new Date(r.analysed_at as string),
        }
      : null,
  };
}

/** The current user's votes on one analysis of this call: target → 1 | -1. */
export async function getCallVotes(callId: string, analysisId: string, userName: string): Promise<Record<string, 1 | -1>> {
  const rows = await sql`
    SELECT target, vote FROM call_feedback
    WHERE call_id = ${callId} AND analysis_id = ${analysisId} AND user_name = ${userName}`;
  return Object.fromEntries(rows.map((r) => [r.target as string, Number(r.vote) === 1 ? 1 : -1]));
}

/**
 * Synced calls in [from, to), newest first, for the CSV export (metadata-only rows included),
 * capped at CALL_EXPORT_MAX_ROWS; `truncated` says whether more rows exist.
 */
export async function fetchCallsForExport(
  from: Date, to: Date, filter: CallListConditions = ALL_SYNCED,
): Promise<{ rows: CallExportRow[]; truncated: boolean }> {
  const q = exportCallsQuery(from, to, filter, CALL_EXPORT_MAX_ROWS + 1);
  const rows = (await sql.query(q.text, q.params)) as Record<string, unknown>[];
  const truncated = rows.length > CALL_EXPORT_MAX_ROWS;
  const mapped = rows.slice(0, CALL_EXPORT_MAX_ROWS).map((r) => ({
    startedAt: new Date(r.started_at as string),
    direction: r.direction as CallDirection,
    operatorName: (r.operator_name as string | null) ?? null,
    attributionMethod: r.attribution_method as AttributionMethod,
    callType: (r.call_type as CallType | null) ?? null,
    outcome: (r.outcome as CallOutcome | null) ?? null,
    score: r.score === null || r.score === undefined ? null : Number(r.score),
    introducedName: r.introduced_name === null || r.introduced_name === undefined ? null : Boolean(r.introduced_name),
    verdict: (r.verdict as string | null) ?? null,
    externalNumber: (r.external_number as string | null) ?? null,
  }));
  return { rows: mapped, truncated };
}

// ---------------------------------------------------------------------------
// Settings and operator screens (Task 9b): reads with ids, for the editors.
// ---------------------------------------------------------------------------

export async function listOperatorsFull(): Promise<Operator[]> {
  const rows = await sql`SELECT id, name, aliases, role, active FROM call_operators ORDER BY active DESC, name`;
  return rows.map((r) => ({
    id: r.id as string, name: r.name as string, aliases: (r.aliases as string[]) ?? [],
    role: r.role as OperatorRole, active: Boolean(r.active),
  }));
}

export async function getCallOperator(id: string): Promise<Operator | null> {
  const rows = await sql`SELECT id, name, aliases, role, active FROM call_operators WHERE id = ${id}`;
  const r = rows[0];
  return r
    ? { id: r.id as string, name: r.name as string, aliases: (r.aliases as string[]) ?? [], role: r.role as OperatorRole, active: Boolean(r.active) }
    : null;
}

export type LineAssignmentRow = LineAssignment & { id: string };
export type ShiftRow = Shift & { id: string };
export type ShiftOverrideRow = ShiftOverride & { id: string };

export async function listLineAssignments(): Promise<LineAssignmentRow[]> {
  const rows = await sql`
    SELECT id, line, operator_id, to_char(from_date, 'YYYY-MM-DD') AS from_date, to_char(to_date, 'YYYY-MM-DD') AS to_date
    FROM call_line_assignments ORDER BY line, from_date DESC`;
  return rows.map((r) => ({
    id: r.id as string, line: r.line as string, operatorId: r.operator_id as string,
    fromDate: r.from_date as string, toDate: (r.to_date as string | null) ?? null,
  }));
}

export async function listShifts(): Promise<ShiftRow[]> {
  const rows = await sql`
    SELECT id, operator_id, weekday, to_char(start_time, 'HH24:MI') AS start_time, to_char(end_time, 'HH24:MI') AS end_time
    FROM call_shifts ORDER BY weekday, start_time`;
  return rows.map((r) => ({
    id: r.id as string, operatorId: r.operator_id as string, weekday: Number(r.weekday),
    start: r.start_time as string, end: r.end_time as string,
  }));
}

/** Overrides from `sinceDate` on (older ones no longer matter for new calls), by date. */
export async function listShiftOverrides(sinceDate: string): Promise<ShiftOverrideRow[]> {
  const rows = await sql`
    SELECT id, operator_id, to_char(date, 'YYYY-MM-DD') AS date, to_char(start_time, 'HH24:MI') AS start_time,
      to_char(end_time, 'HH24:MI') AS end_time
    FROM call_shift_overrides WHERE date >= ${sinceDate}::date ORDER BY date, start_time NULLS FIRST`;
  return rows.map((r) => ({
    id: r.id as string, operatorId: r.operator_id as string, date: r.date as string,
    start: (r.start_time as string | null) ?? null, end: (r.end_time as string | null) ?? null,
  }));
}

export interface ReviewQueueRow {
  id: string; startedAt: Date; direction: CallDirection; operatorId: string | null; operatorName: string | null;
  attributionMethod: AttributionMethod; reviewReason: string | null; heardName: string | null;
  callType: CallType | null; score: number | null; verdict: string | null;
}

/** Analysed calls waiting for a manager's confirmation (newest first) and their total. */
export async function listReviewQueue(limit = 100): Promise<{ rows: ReviewQueueRow[]; total: number }> {
  const rows = await sql`
    SELECT c.id, c.started_at, c.direction, c.operator_id, o.name AS operator_name, c.attribution_method, c.review_reason,
      c.heard_name, c.call_type, c.score, c.verdict, count(*) OVER() AS total
    FROM calls c LEFT JOIN call_operators o ON o.id = c.operator_id
    WHERE c.needs_review AND c.status = 'done'
    ORDER BY c.started_at DESC LIMIT ${limit}`;
  return {
    total: rows[0] ? Number(rows[0].total) : 0,
    rows: rows.map((r) => ({
      id: r.id as string, startedAt: new Date(r.started_at as string), direction: r.direction as CallDirection,
      operatorId: (r.operator_id as string | null) ?? null, operatorName: (r.operator_name as string | null) ?? null,
      attributionMethod: r.attribution_method as AttributionMethod, reviewReason: (r.review_reason as string | null) ?? null,
      heardName: (r.heard_name as string | null) ?? null, callType: (r.call_type as CallType | null) ?? null,
      score: r.score === null || r.score === undefined ? null : Number(r.score), verdict: (r.verdict as string | null) ?? null,
    })),
  };
}
