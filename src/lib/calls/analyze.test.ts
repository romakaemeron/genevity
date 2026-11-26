import { describe, it, expect, vi } from "vitest";
import { MockLanguageModelV3 } from "ai/test";

vi.mock("@/lib/db/client", () => ({ sql: vi.fn(async () => []) }));

import { z } from "zod";
import { buildAnalysisPrompt, analyzeTranscript, normalizeAnalysis, estimateCostUsd, PROMPT_VERSION, MODEL_ID } from "./analyze";
import { CallAnalysisSchema, CallAnalysisModelSchema, type CallAnalysis } from "./analysis-schema";
import { DEFAULT_CRITERIA } from "./criteria";
import type { Segment } from "./types";

const segments: Segment[] = [
  { start: 0.4, end: 3.1, speaker: "ch0", text: "Добрий день, центр GENEVITY, Ірина, слухаю Вас." },
  { start: 23, end: 27.5, speaker: "ch1", text: "Скільки коштує ботокс?" },
];
const meta = { direction: "in" as const, startedAt: new Date("2026-11-20T08:15:00Z"), billsec: 95, isNewCaller: true };
const FACTS = "ЛІКАРІ:\n- Тестова Лікарка — косметолог";

const sample = (): CallAnalysis => ({
  operatorSpeaker: "ch0", speakerIsAdmin: true, heardOperatorName: "Ірина", introducedName: true,
  callType: "in_price", graded: true, outcome: "not_booked",
  verdict: "Пацієнтка питала ціну ботоксу; ціну назвали, але консультацію не запропонували.",
  patient: { intent: "ціна ботоксу", readiness: "warm", returning: false },
  turningPoint: { at: 1, quote: "Скільки коштує ботокс?", whyItMattered: "Ціна без цінності.", betterPhrase: "Підкажіть, яку зону хочете скоригувати?" },
  refusalReason: { category: "thinking", detail: "подумає" },
  objections: [], missedRevenue: [],
  improvements: [{ issue: "Немає консультації", phrase: "Запишу Вас на консультацію?", impact: "high" }],
  strengths: ["Представилась"],
  criteria: [
    { key: "greeting", score: 0, steps: [{ label: "a", done: true }, { label: "b", done: true }, { label: "c", done: null }], evidence: [0, 99], comment: "ok" },
    { key: "value", score: null, steps: null, evidence: [], comment: "н/з" },
  ],
  redFlags: [], facts: [],
});

describe("buildAnalysisPrompt", () => {
  const p = buildAnalysisPrompt({ segments, facts: FACTS, criteria: DEFAULT_CRITERIA, meta });
  const all = p.system + "\n" + p.prompt;
  it("includes clinic facts", () => expect(all).toContain(FACTS));
  it("includes every active criterion key", () => {
    for (const c of DEFAULT_CRITERIA.filter((c) => c.active)) expect(all).toContain(c.key);
  });
  it("renders [mm:ss] timestamps with segment indices", () => {
    expect(p.prompt).toContain("[00:23]");
    expect(p.prompt).toMatch(/#1 \[00:23\] ch1:/);
  });
  it("states the null-not-zero rule and Ukrainian output", () => {
    expect(p.system).toMatch(/null/);
    expect(p.system).toMatch(/українською/i);
  });
});

describe("CallAnalysisSchema", () => {
  it("accepts a valid analysis", () => expect(CallAnalysisSchema.safeParse(sample()).success).toBe(true));
  it("rejects 4 improvements", () => {
    const a = sample();
    a.improvements = Array.from({ length: 4 }, () => a.improvements[0]);
    expect(CallAnalysisSchema.safeParse(a).success).toBe(false);
  });
});

describe("CallAnalysisModelSchema (OpenAI strict structured outputs)", () => {
  const json = z.toJSONSchema(CallAnalysisModelSchema) as Record<string, unknown>;
  const walk = (node: unknown, path: string, out: string[]) => {
    if (!node || typeof node !== "object") return;
    const n = node as Record<string, unknown>;
    if (n.type === "object" && n.properties) {
      const keys = Object.keys(n.properties as object);
      const req = new Set((n.required as string[]) ?? []);
      for (const k of keys) if (!req.has(k)) out.push(`${path}.${k} not required`);
    }
    for (const kw of ["minimum", "maximum", "minItems", "maxItems", "exclusiveMinimum", "exclusiveMaximum"]) {
      if (kw in n) out.push(`${path} uses ${kw}`);
    }
    for (const [k, v] of Object.entries(n)) {
      if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}.${k}[${i}]`, out));
      else if (v && typeof v === "object") walk(v, `${path}.${k}`, out);
    }
  };
  it("has every property required and no bound keywords", () => {
    const problems: string[] = [];
    walk(json, "$", problems);
    expect(problems).toEqual([]);
  });
});

describe("estimateCostUsd", () => {
  it("returns null for an unpriced model", () => expect(estimateCostUsd("some-model", { input: 1, cachedInput: 0, output: 1 })).toBeNull());
});

describe("normalizeAnalysis", () => {
  it("recomputes checklist score from steps, drops out-of-range evidence, truncates lists", () => {
    const raw = sample();
    raw.improvements = Array.from({ length: 5 }, () => raw.improvements[0]);
    const n = normalizeAnalysis(raw, DEFAULT_CRITERIA, segments.length);
    expect(n.improvements).toHaveLength(3);
    expect(n.criteria[0].score).toBe(100);
    expect(n.criteria[0].evidence).toEqual([0]);
  });
  it("forces non-gradable types to graded=false with null scores", () => {
    const raw = { ...sample(), callType: "wrong_number" as const };
    const n = normalizeAnalysis(raw, DEFAULT_CRITERIA, segments.length);
    expect(n.graded).toBe(false);
    expect(n.criteria.every((c) => c.score === null)).toBe(true);
  });
});

describe("analyzeTranscript", () => {
  it("returns parsed result, usage, model and prompt version", async () => {
    const model = new MockLanguageModelV3({
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify(sample()) }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: 1200, noCache: 200, cacheRead: 1000, cacheWrite: undefined },
          outputTokens: { total: 300, text: 300, reasoning: undefined },
        },
        warnings: [],
      }),
    });
    const r = await analyzeTranscript({ segments, facts: FACTS, criteria: DEFAULT_CRITERIA, meta }, { model });
    expect(r.result.verdict).toContain("ботоксу");
    expect(r.usage).toEqual({ input: 1200, cachedInput: 1000, output: 300 });
    expect(r.model).toBe(MODEL_ID);
    expect(MODEL_ID).toBe("gpt-5.5");
    // 200 uncached × $5 + 1000 cached × $0.5 + 300 out × $30, per 1M
    expect(r.costUsd).toBeCloseTo((200 * 5 + 1000 * 0.5 + 300 * 30) / 1e6, 10);
    expect(r.promptVersion).toBe(PROMPT_VERSION);
  });
  it("refuses an empty transcript", async () => {
    await expect(analyzeTranscript({ segments: [], facts: FACTS, criteria: DEFAULT_CRITERIA, meta })).rejects.toThrow();
  });
});
