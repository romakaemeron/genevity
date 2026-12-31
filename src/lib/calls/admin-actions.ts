import "server-only";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { requireCallsAccess } from "@/lib/auth/calls-access";
import { logChange } from "@/lib/audit";
import { importRange, syncLines } from "@/lib/calls/sync";
import { processCall, processQueue } from "@/lib/calls/pipeline";
import { callsSettingsSchema, getCallsSettings, saveCallsSettings, type CallsSettings } from "@/lib/calls/settings";
import { criterionInputSchema, type CriterionInput } from "@/lib/calls/criteria";
import { periodRange } from "@/lib/calls/metrics";
import {
  analysisBelongsToCall, claimNextCall, clearCallReview, countPendingCalls, releaseStuckCalls, removeLineAssignment, removeShift,
  removeShiftOverride, requeueCalls, requeueFailedCalls, setOperatorActive,
  updateCallOperator, upsertCallFeedback, upsertCriterion, upsertLineAssignment, upsertOperator, upsertShift,
  upsertShiftOverride,
} from "@/lib/db/queries/calls";

// Calls admin actions. NOT a "use server" module: the only entry point is the route handler
// POST /api/admin/calls/action (explicit allow-list), so no server-action id can reach these.
// Every function still starts with requireCallsAccess() (roles admin | callcenter, re-read from the DB)
// as defence in depth. Validation problems come back as { ok: false, error } in Ukrainian;
// a wrong role throws "Forbidden".

export type ActionResult = { ok: true } | { ok: false; error: string };
export type SaveResult = { ok: true; id: string } | { ok: false; error: string };
export type SyncResult = { ok: boolean; inserted: number; processed: number; failed: number; error?: string };
export type ReanalyzeResult = { ok: true; queued: number } | { ok: false; error: string };

/** One manual sync analyses at most this many calls (~60 s each); the page segment allows 300 s. */
const SYNC_PROCESS_LIMIT = 3;
const SYNC_BUDGET_MS = 280_000;
const OUT_OF_CREDITS = "Закінчився баланс OpenAI або ElevenLabs. Поповніть його — дзвінки залишаються в черзі.";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "Невірний ідентифікатор");
const ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Дата у форматі РРРР-ММ-ДД");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Час у форматі ГГ:ХХ");
const optionalId = uuid.optional().or(z.literal("").transform(() => undefined));
const optionalDate = z.union([ymd, z.literal(""), z.null()]).optional().transform((v) => v || null);
const optionalTime = z.union([hhmm, z.literal(""), z.null()]).optional().transform((v) => v || null);

function firstError(e: z.ZodError): string {
  return e.issues[0]?.message ?? "Невірні дані";
}

function revalidate() {
  revalidatePath("/admin/calls", "layout");
}

async function guarded<T>(fn: () => Promise<T>, fallback: string): Promise<T | { ok: false; error: string }> {
  try {
    return await fn();
  } catch (e) {
    console.error("[calls] action failed:", e instanceof Error ? e.message : "unknown");
    return { ok: false, error: fallback };
  }
}

/* ── Sync ── */

export async function syncNow(): Promise<SyncResult> {
  await requireCallsAccess();
  const deadline = Date.now() + SYNC_BUDGET_MS;
  let inserted = 0;
  let error: string | undefined;
  try {
    const res = await syncLines();
    inserted = res.reduce((n, r) => n + r.inserted, 0);
  } catch (e) {
    // A Binotel outage must not stop the already queued calls from being processed.
    console.error("[calls] manual sync failed:", e instanceof Error ? e.message : "unknown");
    error = "Binotel не відповів. Спробуйте пізніше.";
  }
  let processed = 0;
  let failed = 0;
  try {
    const q = await processQueue(SYNC_PROCESS_LIMIT, deadline);
    ({ processed, failed } = q);
    if (q.blocked) error = error ?? OUT_OF_CREDITS;
  } catch (e) {
    console.error("[calls] manual queue run failed:", e instanceof Error ? e.message : "unknown");
    error = error ?? "Не вдалося обробити чергу.";
  }
  await logChange({ action: "update", entityType: "calls_sync", entityLabel: "Синхронізація", after: { inserted, processed, failed } });
  revalidate();
  return error ? { ok: false, inserted, processed, failed, error } : { ok: true, inserted, processed, failed };
}

/* ── Pull a period (last day / week / month) ──
 * The browser drives it in short requests: pullImport per day → pullEstimate → (user confirms the cost)
 * → pullStart → pullAnalyzeNext until "none". No single request can hit the 300 s limit on the whole period. */

const PULL_MAX_MS = 32 * 86_400_000;
const PULL_CHUNK_MAX_MS = 86_400_000;
/** Average seen on production (Dec 2026): ~$0.14 OpenAI per call plus transcription. */
const COST_PER_CALL_USD = 0.15;

const rangeSchema = z
  .object({ from: z.iso.datetime(), to: z.iso.datetime() })
  .transform((v) => ({ from: new Date(v.from), to: new Date(v.to) }))
  .refine((v) => v.from < v.to && v.to.getTime() - v.from.getTime() <= PULL_MAX_MS, { message: "Невірний період" });
const chunkSchema = rangeSchema.refine((v) => v.to.getTime() - v.from.getTime() <= PULL_CHUNK_MAX_MS, { message: "Невірний період" });
const analyzeNextSchema = z.object({ excludeIds: z.array(uuid).max(2000) });

export type PullRange = { from: string; to: string };
export type PullImportResult = { ok: true; inserted: number } | { ok: false; error: string };
export type PullEstimateResult = { ok: true; count: number; costUsd: number } | { ok: false; error: string };
export type PullAnalyzeResult =
  | { ok: true; result: "done" | "skipped" | "failed" | "blocked"; callId: string }
  | { ok: true; result: "none" }
  | { ok: false; error: string };

export async function pullImport(input: PullRange): Promise<PullImportResult> {
  await requireCallsAccess();
  const parsed = chunkSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) };
  return guarded(async () => {
    const { inserted } = await importRange(parsed.data.from, parsed.data.to);
    return { ok: true as const, inserted };
  }, "Binotel не відповів. Спробуйте пізніше.");
}

export async function pullEstimate(input: PullRange): Promise<PullEstimateResult> {
  await requireCallsAccess();
  const parsed = rangeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) };
  return guarded(async () => {
    const count = await countPendingCalls(parsed.data);
    return { ok: true as const, count, costUsd: count * COST_PER_CALL_USD };
  }, "Не вдалося порахувати дзвінки");
}

/** The user confirmed the cost: failed calls of the period get fresh attempts. */
export async function pullStart(input: PullRange): Promise<ActionResult> {
  await requireCallsAccess();
  const parsed = rangeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) };
  return guarded(async () => {
    await releaseStuckCalls();
    const requeued = await requeueFailedCalls(parsed.data);
    await logChange({ action: "update", entityType: "calls_sync", entityLabel: "Аналіз за період", after: { ...input, requeued } });
    return { ok: true as const };
  }, "Не вдалося почати аналіз");
}

/** Analyses exactly one queued call of the period. */
export async function pullAnalyzeNext(input: PullRange & { excludeIds: string[] }): Promise<PullAnalyzeResult> {
  await requireCallsAccess();
  const range = rangeSchema.safeParse(input);
  if (!range.success) return { ok: false, error: firstError(range.error) };
  const rest = analyzeNextSchema.safeParse(input);
  if (!rest.success) return { ok: false, error: firstError(rest.error) };
  return guarded(async () => {
    const call = await claimNextCall(rest.data.excludeIds, range.data);
    if (!call) return { ok: true as const, result: "none" as const };
    return { ok: true as const, result: await processCall(call), callId: call.id };
  }, "Не вдалося проаналізувати дзвінок");
}

/* ── Re-analysis ── */

const reanalyzeSchema = z
  .object({ callId: uuid.optional(), from: ymd.optional(), to: ymd.optional() })
  .refine((v) => v.callId || (v.from && v.to), { message: "Оберіть дзвінок або період" })
  .refine((v) => v.callId || (v.from! <= v.to!), { message: "Початок періоду пізніше за кінець" });

export async function reanalyze(input: { callId?: string; from?: string; to?: string }): Promise<ReanalyzeResult> {
  await requireCallsAccess();
  const parsed = reanalyzeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) };
  const { callId, from, to } = parsed.data;
  return guarded(async () => {
    const settings = await getCallsSettings();
    const s = { minSeconds: settings.minSeconds, analyzeDirections: settings.analyzeDirections };
    const filter = callId ? { ids: [callId] } : (() => {
      const r = periodRange("custom", new Date(), from, to);
      return { from: r.from, to: r.to };
    })();
    const queued = await requeueCalls(filter, s);
    await logChange({
      action: "update", entityType: "call", entityId: callId, entityLabel: "Переаналіз",
      after: callId ? { queued } : { from, to, queued },
    });
    revalidate();
    return { ok: true as const, queued };
  }, "Не вдалося поставити дзвінки в чергу");
}

/* ── Per-call actions ── */

export async function setCallOperator(callId: string, operatorId: string | null): Promise<ActionResult> {
  await requireCallsAccess();
  const parsed = z.object({ callId: uuid, operatorId: uuid.nullable() }).safeParse({ callId, operatorId });
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) };
  return guarded(async () => {
    const found = await updateCallOperator(parsed.data.callId, {
      operatorId: parsed.data.operatorId, manualOperator: true, attributionMethod: "manual", needsReview: false,
    });
    if (!found) return { ok: false as const, error: "Дзвінок не знайдено" };
    await logChange({ action: "update", entityType: "call", entityId: callId, entityLabel: "Оператор дзвінка", after: { operatorId } });
    revalidate();
    return { ok: true as const };
  }, "Не вдалося змінити оператора");
}

export async function confirmReview(callId: string): Promise<ActionResult> {
  await requireCallsAccess();
  const parsed = uuid.safeParse(callId);
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) };
  return guarded(async () => {
    if (!(await clearCallReview(parsed.data))) return { ok: false as const, error: "Дзвінок не знайдено" };
    await logChange({ action: "update", entityType: "call", entityId: callId, entityLabel: "Перевірку підтверджено" });
    revalidate();
    return { ok: true as const };
  }, "Не вдалося підтвердити");
}

/**
 * 👍/👎 on one AI judgement of one specific analysis: a re-analysis produces new judgements, so a vote
 * never carries over to them. The analysis must belong to the call.
 */
export async function voteOnJudgement(callId: string, analysisId: string, target: string, vote: 1 | -1): Promise<ActionResult> {
  const session = await requireCallsAccess();
  const parsed = z
    .object({
      callId: uuid, analysisId: uuid, target: z.string().trim().min(1).max(100), vote: z.union([z.literal(1), z.literal(-1)]),
    })
    .safeParse({ callId, analysisId, target, vote });
  if (!parsed.success) return { ok: false, error: "Невірна оцінка" };
  const v = parsed.data;
  return guarded(async () => {
    if (!(await analysisBelongsToCall(v.analysisId, v.callId))) return { ok: false as const, error: "Аналіз не знайдено" };
    await upsertCallFeedback(v.callId, v.analysisId, v.target, v.vote, session.name || session.email);
    return { ok: true as const };
  }, "Не вдалося зберегти оцінку");
}

/* ── Operators ── */

const operatorSchema = z.object({
  id: optionalId,
  name: z.string().trim().min(1, "Вкажіть ім'я").max(80),
  aliases: z
    .union([z.string(), z.array(z.string())])
    .transform((v) => [...new Set((Array.isArray(v) ? v : v.split(",")).map((a) => a.trim()).filter(Boolean))])
    .pipe(z.array(z.string().max(40)).max(20, "Забагато варіантів імені")),
  role: z.enum(["admin", "nurse", "other"]).default("admin"),
  active: z.boolean().default(true),
});

export async function saveOperator(input: z.input<typeof operatorSchema>): Promise<SaveResult> {
  await requireCallsAccess();
  const parsed = operatorSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) };
  return guarded(async () => {
    const id = await upsertOperator(parsed.data);
    await logChange({
      action: parsed.data.id ? "update" : "create", entityType: "call_operator", entityId: id,
      entityLabel: parsed.data.name, after: parsed.data,
    });
    revalidate();
    return { ok: true as const, id };
  }, "Не вдалося зберегти оператора");
}

export async function archiveOperator(id: string): Promise<ActionResult> {
  await requireCallsAccess();
  const parsed = uuid.safeParse(id);
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) };
  return guarded(async () => {
    if (!(await setOperatorActive(parsed.data, false))) return { ok: false as const, error: "Оператора не знайдено" };
    await logChange({ action: "update", entityType: "call_operator", entityId: id, entityLabel: "Архів", after: { active: false } });
    revalidate();
    return { ok: true as const };
  }, "Не вдалося архівувати оператора");
}

/* ── Line assignments, shifts, overrides ── */

const lineAssignmentSchema = z
  .object({
    id: optionalId,
    line: z.string().trim().regex(/^\d{1,10}$/, "Лінія — лише цифри"),
    operatorId: uuid,
    fromDate: ymd,
    toDate: optionalDate,
  })
  .refine((a) => !a.toDate || a.toDate >= a.fromDate, { message: "Кінець раніше за початок", path: ["toDate"] });

export async function saveLineAssignment(input: z.input<typeof lineAssignmentSchema>): Promise<SaveResult> {
  await requireCallsAccess();
  const parsed = lineAssignmentSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) };
  return guarded(async () => {
    const id = await upsertLineAssignment(parsed.data);
    await logChange({ action: parsed.data.id ? "update" : "create", entityType: "call_line_assignment", entityId: id, after: parsed.data });
    revalidate();
    return { ok: true as const, id };
  }, "Не вдалося зберегти призначення лінії");
}

export async function deleteLineAssignment(id: string): Promise<ActionResult> {
  return removeById(id, removeLineAssignment, "call_line_assignment");
}

const shiftSchema = z
  .object({ id: optionalId, operatorId: uuid, weekday: z.number().int().min(1).max(7), start: hhmm, end: hhmm })
  .refine((s) => s.end > s.start, { message: "Кінець зміни має бути пізніше за початок", path: ["end"] });

export async function saveShift(input: z.input<typeof shiftSchema>): Promise<SaveResult> {
  await requireCallsAccess();
  const parsed = shiftSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) };
  return guarded(async () => {
    const id = await upsertShift(parsed.data);
    await logChange({ action: parsed.data.id ? "update" : "create", entityType: "call_shift", entityId: id, after: parsed.data });
    revalidate();
    return { ok: true as const, id };
  }, "Не вдалося зберегти зміну");
}

export async function deleteShift(id: string): Promise<ActionResult> {
  return removeById(id, removeShift, "call_shift");
}

/** start = end = null means a day off; otherwise both times are required. */
const shiftOverrideSchema = z
  .object({ id: optionalId, operatorId: uuid, date: ymd, start: optionalTime, end: optionalTime })
  .refine((o) => (o.start === null) === (o.end === null), { message: "Вкажіть і початок, і кінець (або вихідний)" })
  .refine((o) => o.start === null || o.end! > o.start, { message: "Кінець має бути пізніше за початок", path: ["end"] });

export async function saveShiftOverride(input: z.input<typeof shiftOverrideSchema>): Promise<SaveResult> {
  await requireCallsAccess();
  const parsed = shiftOverrideSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) };
  return guarded(async () => {
    const id = await upsertShiftOverride(parsed.data);
    await logChange({ action: parsed.data.id ? "update" : "create", entityType: "call_shift_override", entityId: id, after: parsed.data });
    revalidate();
    return { ok: true as const, id };
  }, "Не вдалося зберегти виняток у графіку");
}

export async function deleteShiftOverride(id: string): Promise<ActionResult> {
  return removeById(id, removeShiftOverride, "call_shift_override");
}

async function removeById(id: string, remove: (id: string) => Promise<boolean>, entityType: string): Promise<ActionResult> {
  await requireCallsAccess();
  const parsed = uuid.safeParse(id);
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) };
  return guarded(async () => {
    if (!(await remove(parsed.data))) return { ok: false as const, error: "Запис не знайдено" };
    await logChange({ action: "delete", entityType, entityId: id });
    revalidate();
    return { ok: true as const };
  }, "Не вдалося видалити");
}

/* ── Criteria and pipeline settings ── */

export async function saveCriterion(input: z.input<typeof criterionInputSchema>): Promise<ActionResult> {
  await requireCallsAccess();
  const parsed = criterionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) };
  const c: CriterionInput = parsed.data;
  return guarded(async () => {
    await upsertCriterion(c);
    await logChange({ action: "update", entityType: "call_criterion", entityLabel: c.key, after: c });
    revalidate();
    return { ok: true as const };
  }, "Не вдалося зберегти критерій");
}

export async function saveCallsSettingsAction(input: z.input<typeof callsSettingsSchema>): Promise<ActionResult> {
  const session = await requireCallsAccess();
  const parsed = callsSettingsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: firstError(parsed.error) };
  const s: CallsSettings = parsed.data;
  return guarded(async () => {
    await saveCallsSettings(s, session.email);
    await logChange({ action: "update", entityType: "call_settings", entityLabel: "Налаштування пайплайну", after: s });
    revalidate();
    return { ok: true as const };
  }, "Не вдалося зберегти налаштування");
}

/* ── Dispatcher for POST /api/admin/calls/action (the single entry point) ── */

const idInput = z.object({ id: z.string() });
const callInput = z.object({ callId: z.string() });

/**
 * Explicit allow-list: name → (input) => result. Each entry only reshapes the JSON body into the
 * function's arguments; the function itself guards the role and validates with its zod schema.
 */
export const callsActionHandlers = {
  syncNow: () => syncNow(),
  pullImport: (i: unknown) => pullImport(i as PullRange),
  pullEstimate: (i: unknown) => pullEstimate(i as PullRange),
  pullStart: (i: unknown) => pullStart(i as PullRange),
  pullAnalyzeNext: (i: unknown) => pullAnalyzeNext(i as PullRange & { excludeIds: string[] }),
  reanalyze: (i: unknown) => reanalyze(z.object({ callId: z.string().optional(), from: z.string().optional(), to: z.string().optional() }).parse(i)),
  setCallOperator: (i: unknown) => {
    const v = z.object({ callId: z.string(), operatorId: z.string().nullable() }).parse(i);
    return setCallOperator(v.callId, v.operatorId);
  },
  confirmReview: (i: unknown) => confirmReview(callInput.parse(i).callId),
  voteOnJudgement: (i: unknown) => {
    const v = z
      .object({ callId: z.string(), analysisId: z.string(), target: z.string(), vote: z.union([z.literal(1), z.literal(-1)]) })
      .parse(i);
    return voteOnJudgement(v.callId, v.analysisId, v.target, v.vote);
  },
  saveOperator: (i: unknown) => saveOperator(i as z.input<typeof operatorSchema>),
  archiveOperator: (i: unknown) => archiveOperator(idInput.parse(i).id),
  saveLineAssignment: (i: unknown) => saveLineAssignment(i as z.input<typeof lineAssignmentSchema>),
  deleteLineAssignment: (i: unknown) => deleteLineAssignment(idInput.parse(i).id),
  saveShift: (i: unknown) => saveShift(i as z.input<typeof shiftSchema>),
  deleteShift: (i: unknown) => deleteShift(idInput.parse(i).id),
  saveShiftOverride: (i: unknown) => saveShiftOverride(i as z.input<typeof shiftOverrideSchema>),
  deleteShiftOverride: (i: unknown) => deleteShiftOverride(idInput.parse(i).id),
  saveCriterion: (i: unknown) => saveCriterion(i as z.input<typeof criterionInputSchema>),
  saveCallsSettingsAction: (i: unknown) => saveCallsSettingsAction(i as z.input<typeof callsSettingsSchema>),
} as const;

export type CallsActionName = keyof typeof callsActionHandlers;

/** Typed request/response shapes for the client helper. */
export interface CallsActionMap {
  syncNow: { input: Record<string, never>; result: SyncResult };
  pullImport: { input: PullRange; result: PullImportResult };
  pullEstimate: { input: PullRange; result: PullEstimateResult };
  pullStart: { input: PullRange; result: ActionResult };
  pullAnalyzeNext: { input: PullRange & { excludeIds: string[] }; result: PullAnalyzeResult };
  reanalyze: { input: { callId?: string; from?: string; to?: string }; result: ReanalyzeResult };
  setCallOperator: { input: { callId: string; operatorId: string | null }; result: ActionResult };
  confirmReview: { input: { callId: string }; result: ActionResult };
  voteOnJudgement: { input: { callId: string; analysisId: string; target: string; vote: 1 | -1 }; result: ActionResult };
  saveOperator: { input: z.input<typeof operatorSchema>; result: SaveResult };
  archiveOperator: { input: { id: string }; result: ActionResult };
  saveLineAssignment: { input: z.input<typeof lineAssignmentSchema>; result: SaveResult };
  deleteLineAssignment: { input: { id: string }; result: ActionResult };
  saveShift: { input: z.input<typeof shiftSchema>; result: SaveResult };
  deleteShift: { input: { id: string }; result: ActionResult };
  saveShiftOverride: { input: z.input<typeof shiftOverrideSchema>; result: SaveResult };
  deleteShiftOverride: { input: { id: string }; result: ActionResult };
  saveCriterion: { input: z.input<typeof criterionInputSchema>; result: ActionResult };
  saveCallsSettingsAction: { input: z.input<typeof callsSettingsSchema>; result: ActionResult };
}
