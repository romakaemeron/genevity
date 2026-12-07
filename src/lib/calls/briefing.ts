import { generateText, type LanguageModel } from "ai";
import { openai } from "@ai-sdk/openai";
import { MODEL_ID } from "./analyze";
import { getOverview, kyivDateStr, kyivWeekStartStr, periodRange, type Overview } from "./metrics";
import { upsertWeeklyBriefing } from "@/lib/db/queries/calls";

/** Aggregates only: no call ids, transcripts, verdicts, phone numbers. Operator names are the only identifiers. */
export function briefingPayload(weekStart: string, weekEnd: string, o: Overview) {
  const pct = (x: number | null) => (x === null ? null : Math.round(x * 100));
  const totals = (t: Overview["prev"]) => ({
    answered: t.answered, analysed: t.analysed, missed: t.missed,
    conversionPct: { all: pct(t.conversion.all), in: pct(t.conversion.in), out: pct(t.conversion.out) },
    callbackRatePct: pct(t.callbackRate),
    avgScore: t.avgScore === null ? null : Math.round(t.avgScore),
  });
  return {
    week: { from: weekStart, to: weekEnd },
    thisWeek: totals(o),
    previousWeek: totals(o.prev),
    operators: o.operators.map((p) => ({
      name: p.name, calls: p.calls, conversionPct: pct(p.conversion.all), callbackRatePct: pct(p.callbackRate),
      avgScore: p.avgScore === null ? null : Math.round(p.avgScore), introducedNamePct: pct(p.introRate),
      weakestCriterion: p.topWeakness,
    })),
    refusalReasons: o.refusalReasons.map((r) => ({ category: r.category, count: r.count })),
    objections: o.objections.map((r) => ({ category: r.category, count: r.count, handledPct: pct(r.handledPct) })),
  };
}

const SYSTEM = `Ти — аналітик колл-центру клініки естетичної медицини GENEVITY (Дніпро). Тобі дають зведені цифри за тиждень (без розмов і персональних даних).
Напиши короткий брифінг для керівника українською мовою: 3–5 речень простим текстом, без markdown, списків і заголовків.
Що має бути: що змінилося порівняно з попереднім тижнем; головні причини, чому пацієнти не записалися; для КОЖНОЇ адміністраторки з поля operators — одна конкретна дія на наступний тиждень (використай її ім'я).
Не вигадуй цифр, яких немає у даних. Якщо даних для порівняння немає, так і скажи одним реченням. Критерії називай по-людськи, не ключами.`;

export function buildBriefingPrompt(weekStart: string, weekEnd: string, o: Overview): { system: string; prompt: string } {
  return {
    system: SYSTEM,
    prompt: `Дані за тиждень ${weekStart} — ${weekEnd}:\n${JSON.stringify(briefingPayload(weekStart, weekEnd, o), null, 1)}`,
  };
}

/**
 * Generates and stores the briefing for the Kyiv week starting at `weekStart` (a Monday 00:00 Kyiv instant;
 * any instant inside the week is normalised to its Monday). Returns null when the week has no analysed calls.
 */
export async function generateWeeklyBriefing(
  weekStart: Date, opts: { model?: LanguageModel } = {},
): Promise<{ weekStart: string; text: string } | null> {
  const range = periodRange("week", weekStart);
  const monday = kyivWeekStartStr(range.from);
  const sunday = kyivDateStr(new Date(range.to.getTime() - 12 * 3_600_000));
  const overview = await getOverview(range);
  if (overview.analysed === 0) return null;

  const { system, prompt } = buildBriefingPrompt(monday, sunday, overview);
  const res = await generateText({
    model: opts.model ?? openai(MODEL_ID),
    system,
    prompt,
    maxOutputTokens: 4_000, // reasoning tokens count too
    providerOptions: { openai: { store: false, reasoningEffort: "low" } },
    abortSignal: AbortSignal.timeout(120_000),
  });
  const text = res.text.trim();
  if (!text) throw new Error("Empty briefing from model");
  await upsertWeeklyBriefing(monday, text, { ...briefingPayload(monday, sunday, overview), model: MODEL_ID });
  return { weekStart: monday, text };
}
