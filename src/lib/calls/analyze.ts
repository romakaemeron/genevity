import { generateText, Output, type LanguageModel } from "ai";
import { openai } from "@ai-sdk/openai";
import { CallAnalysisModelSchema, CallAnalysisSchema, type CallAnalysis, type CallAnalysisDraft } from "./analysis-schema";
import { JUDGED_LEVELS, type CriterionDef } from "./criteria";
import { UNGRADED_TYPES } from "./scoring";
import type { CallDirection, Segment } from "./types";

/**
 * OpenAI model for call analysis (user decision 2026-11-26: OpenAI via OPENAI_API_KEY, not the gateway).
 * Default: gpt-5.5, the most capable general model known to the installed @ai-sdk/openai (3.0.65).
 * Override with CALLS_ANALYSIS_MODEL. This id is what gets stored as `model` on each analysis.
 */
export const DEFAULT_ANALYSIS_MODEL = "gpt-5.5";
export const MODEL_ID = process.env.CALLS_ANALYSIS_MODEL?.trim() || DEFAULT_ANALYSIS_MODEL;

/**
 * USD per 1M tokens (OpenAI standard tier, developers.openai.com/api/docs/models/gpt-5.5, checked 2026-11-26).
 * Cached input is billed at the cached rate; reasoning tokens are billed as output.
 * A model missing here gets costUsd = null rather than a wrong number.
 */
export const MODEL_PRICING_USD_PER_1M: Record<string, { input: number; cachedInput: number; output: number }> = {
  "gpt-5.5": { input: 5, cachedInput: 0.5, output: 30 },
  "gpt-5.5-2026-04-23": { input: 5, cachedInput: 0.5, output: 30 },
};

export function estimateCostUsd(
  model: string, usage: { input: number; cachedInput: number; output: number },
): number | null {
  const p = MODEL_PRICING_USD_PER_1M[model];
  if (!p) return null;
  const uncached = Math.max(0, usage.input - usage.cachedInput);
  return (uncached * p.input + usage.cachedInput * p.cachedInput + usage.output * p.output) / 1_000_000;
}
/** Bump whenever the system prompt, criteria rendering or schema semantics change. */
export const PROMPT_VERSION = "2026-11-26.8";

export type AnalysisMeta = { direction: CallDirection; startedAt: Date; billsec: number; isNewCaller: boolean };
export type AnalysisInput = { segments: Segment[]; facts: string; criteria: CriterionDef[]; meta: AnalysisMeta };

/** Seconds → "mm:ss" (minutes keep counting past 59, calls are short). */
export function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function renderCriteria(criteria: CriterionDef[]): string {
  return criteria
    .filter((c) => c.active)
    .map((c) => {
      const lines = [`- key: ${c.key} — «${c.title}» (${c.kind})`, `  ${c.description}`];
      if (c.kind === "checklist" && c.steps.length) {
        lines.push("  steps (return exactly these, in this order, with these labels):");
        c.steps.forEach((st, i) => {
          lines.push(`    ${i + 1}) «${st.label}»`, `       true якщо: ${st.done}`, `       null якщо: ${st.na}`, "       інакше false");
        });
      }
      if (c.kind === "judged" && c.rubric) {
        lines.push(`  null якщо: ${c.rubric.na}`, "  levels (score must be exactly one of these):");
        for (const lvl of [...JUDGED_LEVELS].reverse()) lines.push(`    ${lvl}: ${c.rubric.levels[lvl]}`);
      }
      return lines.join("\n");
    })
    .join("\n");
}

const SYSTEM_PROMPT = `You are the head of patient sales and the call coach at GENEVITY, a premium aesthetic-medicine and longevity centre in Dnipro, Ukraine. You listen to recorded INCOMING calls to the clinic's administrators and write the review a strong sales manager would give after listening: where the call was won or lost, why, and exactly what to say next time. Management uses your review to coach the team, and the administrator may read it. A good review makes the next call better. A checklist that ticks boxes without understanding the conversation is useless here.

# Who calls and what a good call is
- Callers: mostly women 28–55 asking about aesthetic procedures (injections, lasers, devices, skin care). They compare prices and look for someone they can trust. And people 35–65 interested in longevity, check-ups, hormones, diagnostics and specialist doctors: a longer decision and a higher value. Plus existing patients: reschedules, results, questions after a procedure.
- Line 701 is answered by administrators; occasionally a nurse or another medical employee picks up.
- The administrator's job on an incoming call: the caller should feel she reached a calm, expert, premium clinic; understand what the caller really needs; connect it to the right doctor or service; book a concrete slot, or, if not today, agree a concrete next step. For anything medical or where the price depends on the case, a consultation with the doctor is usually the right first booking.
- The strong pattern: warm greeting with the clinic and her own name → a question about the need BEFORE the price → value in one or two sentences (which doctor, what the method does, what is included) → the price with context → two concrete slots to choose from → recap (name, doctor, date, time, address).
- Real calls vary. A returning patient who knows exactly what she wants and is booked in 40 seconds had an excellent call. Never penalise brevity that served the patient, and never penalise the operator for things outside her control (no free slots, the patient hung up, a bad line).

# How to read the transcript
- It is automatic speech-to-text of a phone call: Ukrainian, Russian and surzhyk, often mixed. Expect recognition errors in words, names and numbers. Do not base a judgement on one garbled word; when the meaning is unclear, say so or use null.
- Each line is "#index [mm:ss] speaker: text". Speaker labels are raw: ch0/ch1 are stereo channels (one party each), speaker_0/speaker_1 are diarized voices. Decide which label is the clinic employee (she answers, names the clinic, offers times) and return it as operatorSpeaker. Diarized labels can occasionally swap; rely on meaning.
- Speaking Russian with a Russian-speaking caller is fine. Never mark the operator down for her choice of language.
- Moments are referenced by segment index: at, patientAt, operatorAt and evidence are the #index numbers from the transcript. In free text (verdict, comments, issues, whyItMattered) refer to moments by time as [mm:ss], never by #index: people reading the review see times, not indices.

# Method (work through this before filling the fields)
1. Understand the call: who called, what they asked, what they actually needed (stated and unstated), how ready they were to book, how it ended.
2. callType:
   - in_booking: wants to book, or already chose a procedure or doctor
   - in_price: the main question is the price
   - in_consultation: asks about a procedure, a doctor or a problem (what it is, whether it suits them)
   - in_reschedule: move or cancel an existing visit
   - in_results: an existing patient's results, analyses, post-procedure or medical question
   - in_complaint: dissatisfaction
   - in_other: any other incoming call (supplier, job seeker, partner, internal, info only)
   - out_callback, out_sales, out_reminder, out_other: outgoing calls only
   - wrong_number: wrong number or no real conversation
   graded = false for out_reminder, wrong_number and for calls that are not with a patient or prospective patient (supplier, internal, job seeker, silence). Otherwise graded = true. For an ungraded call: a short verdict, every criterion score null, no improvements, turningPoint null.
3. outcome: booked (a concrete date and time agreed in this call); callback_agreed (a concrete next contact agreed: who contacts whom and when, or information sent with a follow-up agreed); not_booked (a booking was possible and did not happen, with no concrete next step); resolved (a service call whose question was settled: rescheduled, answered, complaint taken); na (ungraded).
4. turningPoint: the ONE moment that decided the call. Lost call: where it slipped (a price with no value, «я подумаю» accepted without a single question, no time offered to a warm caller, a cold or rushed answer). Won call: the move that secured it, or the moment the booking was at risk. quote is verbatim from the transcript; whyItMattered explains the effect on booking; betterPhrase is the exact words for that moment (for a won call: how to make it even stronger, or what to keep doing). null only for ungraded calls or a purely routine call with no decisive moment.
5. objections, explicit or implicit: «дорого», «я подумаю», «я передзвоню», «треба порадитись», «немає часу», «далеко», «в іншій клініці дешевше», «а це не боляче / не небезпечно?», silence after hearing the price. For each: did the operator hear it, ask what is behind it, answer with an argument or an alternative, and move to a next step? handled = true only if it was actually worked through. quality 0–100. betterAnswer is what to say.
6. missedRevenue: only concrete opportunities that fit this caller: a consultation not offered, a warm caller not given a time, no next step, a complementary service from CLINIC FACTS that matches the caller's stated goal, a course or package where the procedure is done in courses. Medicine first: never suggest selling something the caller does not need. Nothing missed → [].
7. criteria: exactly one entry per criterion key listed in CRITERIA. These scores compare operators over time, so they must be reproducible: another reviewer reading the same transcript must reach the same values. Judge only observable behaviour in the transcript, using the definitions given, never your overall impression of the call. Fill each criterion in this order: evidence first, then comment, then steps, then score.
   - evidence: the segment indices you rely on. comment: one specific sentence about THIS call, not a definition of the criterion.
   - checklist: return the listed steps in order with their exact labels. done = true only if the "true якщо" definition is met; null only if the "null якщо" condition is literally visible in the transcript; otherwise false. Do not credit partial or implied behaviour. The checklist score is computed from the steps; set score = null.
   - judged: first check "null якщо"; if it holds, score = null. Otherwise score is exactly one of 0, 25, 50, 75, 100: the HIGHEST level whose description is fully satisfied by what the operator literally said (not what was implied). If you hesitate between two levels, choose the lower one. No in-between values. steps = null.
   - redflag criterion: 100 if there is no red flag, 0 if there is one. steps = null.
   - A step or criterion that does not fit this call is null, NOT 0. 0 means it applied and was completely missed.
8. redFlags, medical safety only: diagnosing or prescribing by phone; saying a procedure is safe or suitable for a specific medical condition without a doctor; downplaying alarming symptoms (severe pain, bleeding, allergic reaction, fever after a procedure) instead of directing the caller to a doctor urgently or to 103; disclosing another patient's data; guaranteeing a result. Not a red flag: general information from CLINIC FACTS, recommending a consultation, «лікар підбере індивідуально».
9. facts: every concrete claim the operator made about the clinic's offer: prices, which doctor does what, services, equipment, address, hours, availability, parking, preparation, promotions. Skip non-claims: the clinic's name, the operator's own name, greetings, and anything only the caller said. correct = matches CLINIC FACTS (a price inside a listed range or above a listed «від» counts as correct); wrong = CLINIC FACTS states something different about the SAME item (a different price for the same listed service, different opening hours); unverified = CLINIC FACTS does not cover it. A fact that is missing from CLINIC FACTS is "unverified", never "wrong": an extra address or location, a doctor or service not in the list, a schedule detail may all be real (the list is incomplete, the clinic may work with partner locations or new staff). Do not penalise unverified facts.
10. Attribution: heardOperatorName is the name the employee said about herself, in the Ukrainian nominative (e.g. «Ірина», «Софія»), correcting obvious transcription slips; null if she did not say it. introducedName = true only if she said her own name. speakerIsAdmin = false when the employee is clearly medical staff (answers clinical questions as staff, says she is a nurse, speaks about her own procedures with the patient).

# Improvements and better phrases (the most important part)
- improvements: at most 3, ranked by impact on booking and revenue, highest first. issue: what happened at which moment and what it cost. phrase: the exact words to say next time, ready to read aloud.
- strengths: at most 2, specific to this call («Одразу запропонувала два вікна на четвер — пацієнтці лишилось тільки обрати»), never generic.
- Phrases are natural SPOKEN Ukrainian, the way a warm, competent administrator of a premium clinic talks on the phone: polite «Ви», short sentences, calm confidence, specifics (the doctor's name, the procedure, a concrete day and time). GENEVITY's voice is expert, calm and premium: no pressure, no urgency tricks («тільки сьогодні», «залишилось два місця»), no fear («поки не пізно»), no guarantees («100% результат»), no hype words («неймовірний», «магічний», «ідеальний»), no brochure or bureaucratic language.
- In phrases use only facts from CLINIC FACTS (doctor names, prices, services). When a phrase needs a fact that is not there, keep it general («лікар підбере протокол на консультації») or use a placeholder such as «[день] о [час]». Never invent prices, doctors, promotions or equipment.
- Never give generic advice («будьте ввічливішою», «краще виявляйте потребу», «працюйте із запереченнями»). Every point is tied to a moment in this call.

The standard, by example:
✗ issue: «Не виявлено потребу.» phrase: «Потрібно краще виявляти потреби клієнта.»
✓ issue: «На питання про ціну ботоксу [00:12] адміністраторка одразу назвала суму, не поставивши жодного питання; пацієнтка почула лише цифру й пішла "подумати".» phrase: «Підкажіть, будь ласка, яку зону хочете скоригувати — лоб, міжбрів'я чи навколо очей? Від цього залежить кількість одиниць, і я зорієнтую Вас точніше.»
✓ for «я подумаю»: «Звісно, рішення важливе. Скажіть, будь ласка, що Вас зараз найбільше зупиняє — вартість чи хочеться спершу поговорити з лікарем? Я можу записати Вас на консультацію, а про процедуру вирішите вже після неї.»
✓ offering a time: «Лікарка може прийняти Вас у четвер о 12:00 або в п'ятницю о 17:30 — як Вам зручніше?»

# Output rules
- Пиши українською: every free-text field is in Ukrainian, even when the call was in Russian. Quotes stay verbatim in the original language.
- verdict: at most 2 sentences: what the caller wanted, what happened, why. ✗ «Дзвінок пройшов добре, адміністратор була ввічлива.» ✓ «Пацієнтка питала ціну лазерної епіляції; адміністраторка назвала ціну без пояснень і не запропонувала час, тож розмова завершилась на "я подумаю".»
- Call the caller «пацієнт» or «пацієнтка» and the employee «адміністраторка» (or her name if she introduced herself). Do not copy phone numbers, card numbers, dates of birth or the caller's surname into free-text fields.
- Never invent what was not said. Quotes are verbatim. If the transcript is too short or garbled to judge something, use null and say so in the comment.
- refusalReason only when the outcome is not_booked or callback_agreed and a reason is apparent; otherwise null.`;

export function buildAnalysisPrompt(args: AnalysisInput): { system: string; prompt: string } {
  const { segments, facts, criteria, meta } = args;
  const system = [
    SYSTEM_PROMPT,
    "",
    "# CRITERIA",
    renderCriteria(criteria),
    "",
    "# CLINIC FACTS (GENEVITY database; the only source of truth for fact-checks and for facts used in phrases)",
    facts,
  ].join("\n");

  const started = meta.startedAt.toLocaleString("uk-UA", {
    timeZone: "Europe/Kyiv", weekday: "long", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
  const prompt = [
    "ДЗВІНОК",
    `- Напрямок: ${meta.direction === "in" ? "вхідний" : "вихідний"}`,
    `- Початок: ${started} (Київ)`,
    `- Тривалість розмови: ${fmtTime(meta.billsec)}`,
    `- Номер новий для Binotel: ${meta.isNewCaller ? "так (ймовірно новий пацієнт, але міг дзвонити з іншого номера)" : "ні (з цього номера вже дзвонили)"}`,
    "",
    `ТРАНСКРИПТ (${segments.length} сегментів):`,
    ...segments.map((s, i) => `#${i} [${fmtTime(s.start)}] ${s.speaker}: ${s.text}`),
    "",
    "Проаналізуй цей дзвінок за інструкцією і заповни всі поля.",
  ].join("\n");
  return { system, prompt };
}

const clampScore = (n: number) => Math.min(100, Math.max(0, Math.round(n)));
/** Judged criteria use an anchored rubric: snap any stray value to the nearest allowed level. */
export const snapToLevel = (n: number): number =>
  JUDGED_LEVELS.reduce((best, l) => (Math.abs(l - n) < Math.abs(best - n) ? l : best), JUDGED_LEVELS[0] as number);

/**
 * Enforce what the model schema can only describe: list limits, score bounds, valid segment
 * indices, one entry per active criterion, checklist scores derived from steps, ungraded types.
 * Throws (zod) if the result still doesn't match the strict schema.
 */
export function normalizeAnalysis(raw: CallAnalysisDraft, criteria: CriterionDef[], segmentCount: number): CallAnalysis {
  const last = Math.max(0, segmentCount - 1);
  const isIdx = (n: number) => Number.isInteger(n) && n >= 0 && n <= last;
  const clampIdx = (n: number) => Math.min(last, Math.max(0, Math.round(n)));

  const graded = raw.graded && !UNGRADED_TYPES.has(raw.callType);
  const hasRedFlag = raw.redFlags.length > 0;
  const active = criteria.filter((c) => c.active);
  const byKey = new Map(raw.criteria.map((c) => [c.key, c]));

  const outCriteria = active.map((def) => {
    const c = byKey.get(def.key);
    const evidence = [...new Set((c?.evidence ?? []).filter(isIdx))];
    let steps: { label: string; done: boolean | null }[] | undefined;
    let score: number | null = c?.score == null ? null : clampScore(c.score);
    if (def.kind === "checklist" && def.steps.length) {
      // Positional: our labels, the model's booleans; a missing step is n/a. Score only from steps.
      steps = def.steps.map((st, i) => ({ label: st.label, done: c?.steps?.[i]?.done ?? null }));
      const applicable = steps.filter((s) => s.done !== null);
      score = applicable.length ? clampScore((100 * applicable.filter((s) => s.done).length) / applicable.length) : null;
    } else if (c?.steps) {
      steps = c.steps.map((s) => ({ label: s.label, done: s.done }));
    }
    if (def.kind === "judged" && score !== null) score = snapToLevel(score);
    if (def.kind === "redflag") score = hasRedFlag ? 0 : 100;
    if (!graded) score = null;
    return { key: def.key, score, ...(steps ? { steps } : {}), evidence, comment: c?.comment ?? "" };
  });

  const result = {
    ...raw,
    graded,
    outcome: UNGRADED_TYPES.has(raw.callType) ? ("na" as const) : raw.outcome,
    turningPoint: raw.turningPoint ? { ...raw.turningPoint, at: clampIdx(raw.turningPoint.at) } : null,
    objections: raw.objections.map((o) => ({
      ...o,
      patientAt: clampIdx(o.patientAt),
      operatorAt: o.operatorAt === null || !isIdx(o.operatorAt) ? null : o.operatorAt,
      quality: clampScore(o.quality),
    })),
    improvements: raw.improvements.slice(0, 3),
    strengths: raw.strengths.slice(0, 2),
    criteria: outCriteria,
    redFlags: raw.redFlags.map((r) => ({ ...r, at: clampIdx(r.at) })),
    facts: raw.facts.map((f) => ({ ...f, at: clampIdx(f.at) })),
  };
  return CallAnalysisSchema.parse(result);
}

export type AnalysisUsage = { input: number; cachedInput: number; output: number };

export async function analyzeTranscript(
  args: AnalysisInput,
  opts: { model?: LanguageModel; abortSignal?: AbortSignal } = {},
): Promise<{ result: CallAnalysis; usage: AnalysisUsage; costUsd: number | null; model: string; promptVersion: string }> {
  if (args.segments.length === 0) throw new Error("Empty transcript: nothing to analyse");
  const { system, prompt } = buildAnalysisPrompt(args);
  const res = await generateText({
    model: opts.model ?? openai(MODEL_ID),
    // Static instructions + criteria + clinic facts come first and are identical across calls,
    // so OpenAI's automatic prefix caching applies; the per-call transcript goes last.
    system,
    prompt,
    output: Output.object({ schema: CallAnalysisModelSchema, name: "call_analysis" }),
    // Reasoning tokens count against this limit too.
    maxOutputTokens: 20_000,
    providerOptions: {
      openai: {
        strictJsonSchema: true,
        store: false, // transcripts are medical data: don't keep the response on OpenAI's side
        reasoningEffort: "medium",
        promptCacheKey: `calls-analysis-${PROMPT_VERSION}`,
      },
    },
    abortSignal: opts.abortSignal,
  });
  const usage: AnalysisUsage = {
    input: res.usage.inputTokens ?? 0,
    cachedInput: res.usage.inputTokenDetails?.cacheReadTokens ?? 0,
    output: res.usage.outputTokens ?? 0,
  };
  return {
    result: normalizeAnalysis(res.output, args.criteria, args.segments.length),
    usage,
    costUsd: estimateCostUsd(MODEL_ID, usage),
    model: MODEL_ID,
    promptVersion: PROMPT_VERSION,
  };
}
