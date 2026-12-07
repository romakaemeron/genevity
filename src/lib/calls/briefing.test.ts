import { describe, it, expect, vi, beforeEach } from "vitest";
import { MockLanguageModelV3 } from "ai/test";

const q = vi.hoisted(() => ({
  fetchCallAggRows: vi.fn(), fetchLineCounts: vi.fn(), getWeeklyBriefing: vi.fn(), upsertWeeklyBriefing: vi.fn(),
}));
vi.mock("@/lib/db/client", () => ({ sql: vi.fn(async () => []) }));
vi.mock("@/lib/db/queries/calls", () => q);
vi.mock("./settings", () => ({ getCallsSettings: vi.fn(async () => ({ lines: ["701"] })) }));

import { buildBriefingPrompt, generateWeeklyBriefing } from "./briefing";
import { shapeOverview } from "./metrics";
import type { CallAggRow } from "@/lib/db/queries/calls";

const row = (id: string, o: Partial<CallAggRow> = {}): CallAggRow => ({
  id, startedAt: new Date("2026-11-17T10:00:00Z"), direction: "in", operatorId: "i", operatorName: "Ірина",
  attributionMethod: "line", callType: "in_booking", graded: true, outcome: "not_booked", score: 55,
  introducedName: true, missedIntroBy: null, redFlag: false, needsReview: false,
  verdict: "SECRET-VERDICT +380501234567", refusalCategory: "price", objections: [{ category: "price", handled: false }],
  improvements: [], criteria: [{ key: "value", score: 25 }], ...o,
});
const overview = () =>
  shapeOverview([row("a"), row("b", { outcome: "booked" })], [], { answered: 5, missed: 1 }, { answered: 0, missed: 0 }, null);
const WEEK = new Date("2026-11-15T22:00:00Z"); // Mon 2026-11-16 00:00 Kyiv

function mockModel(text: string) {
  return new MockLanguageModelV3({
    doGenerate: async () => ({
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: undefined },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: undefined },
        outputTokens: { total: 10, text: 10, reasoning: undefined },
      },
      warnings: [],
    }),
  });
}

describe("buildBriefingPrompt", () => {
  const p = buildBriefingPrompt("2026-11-16", "2026-11-22", overview());
  const all = p.system + p.prompt;
  it("carries aggregates and operator names", () => {
    expect(all).toContain("Ірина");
    expect(all).toContain("2026-11-16");
    expect(all).toContain("price");
    expect(p.system).toMatch(/українськ/i);
    expect(p.system).toMatch(/3.5 речен/);
  });
  it("sends no call ids, verdicts or phone numbers", () => {
    expect(all).not.toContain("SECRET-VERDICT");
    expect(all).not.toMatch(/\+380|callIds/);
    expect(all).not.toContain('"a"');
  });
});

describe("generateWeeklyBriefing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    q.fetchLineCounts.mockResolvedValue({ answered: 5, missed: 1 });
    q.getWeeklyBriefing.mockResolvedValue(null);
  });
  it("aggregates the given week and upserts by Kyiv Monday", async () => {
    q.fetchCallAggRows.mockResolvedValueOnce([row("a"), row("b")]).mockResolvedValueOnce([]);
    const r = await generateWeeklyBriefing(WEEK, { model: mockModel("  Тиждень пройшов добре.  ") });
    expect(q.fetchCallAggRows.mock.calls[0][0]).toEqual(WEEK);
    expect(r).toEqual({ weekStart: "2026-11-16", text: "Тиждень пройшов добре." });
    const [week, text, stats] = q.upsertWeeklyBriefing.mock.calls[0];
    expect(week).toBe("2026-11-16");
    expect(text).toBe("Тиждень пройшов добре.");
    expect(JSON.stringify(stats)).not.toContain("SECRET-VERDICT");
    expect(JSON.stringify(stats)).not.toContain('"a"');
  });
  it("does nothing when the week has no analysed calls", async () => {
    q.fetchCallAggRows.mockResolvedValue([]);
    const model = mockModel("x");
    expect(await generateWeeklyBriefing(WEEK, { model })).toBeNull();
    expect(model.doGenerateCalls).toHaveLength(0);
    expect(q.upsertWeeklyBriefing).not.toHaveBeenCalled();
  });
  it("rejects an empty model answer without writing", async () => {
    q.fetchCallAggRows.mockResolvedValue([row("a")]);
    await expect(generateWeeklyBriefing(WEEK, { model: mockModel("   ") })).rejects.toThrow();
    expect(q.upsertWeeklyBriefing).not.toHaveBeenCalled();
  });
});
