import { z } from "zod";
import type { CallOutcome, CallType } from "./types";

export const CALL_TYPES = [
  "in_booking", "in_price", "in_consultation", "in_reschedule", "in_results", "in_complaint", "in_other",
  "out_callback", "out_sales", "out_reminder", "out_other", "wrong_number",
] as const satisfies readonly CallType[];
export const CALL_OUTCOMES = ["booked", "not_booked", "resolved", "callback_agreed", "na"] as const satisfies readonly CallOutcome[];
export const REFUSAL_CATEGORIES = ["price", "time", "thinking", "wrong_service", "competitor", "no_need", "other"] as const;
export const OBJECTION_CATEGORIES = ["price", "time", "thinking", "trust", "fear", "distance", "competitor", "no_need", "other"] as const;
export const MISSED_REVENUE_KINDS = ["upsell", "cross_sell", "package", "slot_not_offered", "no_next_step"] as const;

/**
 * Two variants of one shape:
 * - strict: what we store and what the app trusts (bounds enforced);
 * - model: what the LLM is asked to fill, shaped for OpenAI strict structured outputs: every property
 *   required, "optional" expressed as nullable, no numeric/array bound keywords. The limits are
 *   described in text and enforced afterwards by `normalizeAnalysis` + a strict parse.
 */
function build(strict: boolean) {
  const score = strict ? z.number().int().min(0).max(100) : z.number();
  const idx = strict ? z.number().int().min(0) : z.number();
  const upTo = <T extends z.ZodTypeAny>(item: T, n: number) => (strict ? z.array(item).max(n) : z.array(item));

  return z.object({
    operatorSpeaker: z.string().describe("Мітка спікера, який є працівником клініки (напр. ch0, ch1, speaker_0)"),
    speakerIsAdmin: z.boolean().describe("true — адміністратор; false — медичний працівник (медсестра/лікар) або інший"),
    heardOperatorName: z.string().nullable().describe("Ім'я, яким працівниця назвала себе, у називному відмінку; null якщо не назвала"),
    introducedName: z.boolean().describe("Працівниця назвала власне ім'я"),
    callType: z.enum(CALL_TYPES),
    graded: z.boolean(),
    outcome: z.enum(CALL_OUTCOMES),
    verdict: z.string().describe("1–2 речення: чого хотів пацієнт, чим закінчилось і чому"),
    patient: z.object({
      intent: z.string(),
      readiness: z.enum(["hot", "warm", "cold"]),
      returning: z.boolean().nullable(),
    }),
    turningPoint: z
      .object({
        at: idx.describe("Індекс сегмента #n"),
        quote: z.string().describe("Дослівна цитата з транскрипту"),
        whyItMattered: z.string(),
        betterPhrase: z.string().describe("Що саме варто було сказати в цей момент"),
      })
      .nullable(),
    refusalReason: z.object({ category: z.enum(REFUSAL_CATEGORIES), detail: z.string() }).nullable(),
    objections: z.array(
      z.object({
        category: z.enum(OBJECTION_CATEGORIES),
        patientAt: idx,
        operatorAt: idx.nullable(),
        handled: z.boolean(),
        quality: score.describe("0–100"),
        betterAnswer: z.string(),
      }),
    ),
    missedRevenue: z.array(
      z.object({ kind: z.enum(MISSED_REVENUE_KINDS), detail: z.string(), suggestion: z.string() }),
    ),
    improvements: upTo(
      z.object({
        issue: z.string(),
        phrase: z.string().describe("Готова фраза, яку адміністратор може сказати вголос"),
        impact: z.enum(["high", "medium", "low"]),
      }),
      3,
    ).describe("Максимум 3, від найбільшого впливу на запис/виручку"),
    strengths: upTo(z.string(), 2).describe("Максимум 2, конкретно"),
    // Property order is generation order: evidence and comment come before the verdict (steps, score).
    criteria: z.array(
      z.object({
        key: z.string(),
        evidence: z.array(idx).describe("Індекси сегментів, на які спирається оцінка"),
        comment: z.string(),
        steps: (strict
          ? z.array(z.object({ label: z.string(), done: z.boolean().nullable() })).nullable().optional()
          : z.array(z.object({ label: z.string(), done: z.boolean().nullable() })).nullable()
        ).describe("Лише для checklist-критеріїв; для інших null"),
        score: score.nullable().describe("judged: рівно 0, 25, 50, 75 або 100; null якщо не застосовується. checklist: null (рахується з кроків)"),
      }),
    ),
    redFlags: z.array(z.object({ kind: z.string(), at: idx, detail: z.string() })),
    facts: z.array(
      z.object({
        claim: z.string(),
        at: idx,
        status: z.enum(["correct", "wrong", "unverified"]),
        note: z.string(),
      }),
    ),
  });
}

export const CallAnalysisSchema = build(true);
export const CallAnalysisModelSchema = build(false);
export type CallAnalysis = z.infer<typeof CallAnalysisSchema>;
export type CallAnalysisDraft = z.infer<typeof CallAnalysisModelSchema>;
