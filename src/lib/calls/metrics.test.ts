import { describe, it, expect, vi, beforeEach } from "vitest";

const q = vi.hoisted(() => ({
  fetchCallAggRows: vi.fn(),
  fetchLineCounts: vi.fn(),
  getWeeklyBriefing: vi.fn(),
}));
vi.mock("@/lib/db/client", () => ({ sql: vi.fn(async () => []) }));
vi.mock("@/lib/db/queries/calls", () => q);
vi.mock("./criteria", () => ({ loadCriteria: vi.fn(async () => [{ key: "value", title: "Цінність" }]) }));
vi.mock("./settings", () => ({ getCallsSettings: vi.fn(async () => ({ lines: ["701"] })) }));

import {
  periodRange, summariseConversion, getOverview, shapeIntroCompliance, shapeOverview, getOperatorProfile, getIntroCompliance, kyivDateStr,
} from "./metrics";
import type { CallAggRow } from "@/lib/db/queries/calls";

const row = (o: Partial<CallAggRow> & { id: string }): CallAggRow => ({
  startedAt: new Date("2026-11-24T10:00:00Z"), direction: "in", operatorId: "irina", operatorName: "Ірина",
  attributionMethod: "line", callType: "in_booking", graded: true, outcome: "not_booked", score: 60,
  introducedName: true, missedIntroBy: null, redFlag: false, needsReview: false, verdict: "v",
  refusalCategory: null, objections: [], improvements: [], criteria: [], ...o,
});

describe("periodRange", () => {
  it("week is Mon..Mon Kyiv", () => {
    const r = periodRange("week", new Date("2026-11-25T10:00:00Z"));
    expect(r.from.toISOString()).toBe("2026-11-22T22:00:00.000Z");
    expect(r.to.toISOString()).toBe("2026-11-29T22:00:00.000Z");
    expect(r.prevFrom.toISOString()).toBe("2026-11-15T22:00:00.000Z");
    expect(r.prevTo.toISOString()).toBe(r.from.toISOString());
  });
  it("Sunday night Kyiv still belongs to the ending week", () => {
    // 2026-11-29 22:30Z = Mon 00:30 Kyiv -> new week
    expect(periodRange("week", new Date("2026-11-29T22:30:00Z")).from.toISOString()).toBe("2026-11-29T22:00:00.000Z");
    expect(periodRange("week", new Date("2026-11-29T21:30:00Z")).from.toISOString()).toBe("2026-11-22T22:00:00.000Z");
  });
  it("handles summer time (UTC+3)", () => {
    expect(periodRange("week", new Date("2026-07-15T10:00:00Z")).from.toISOString()).toBe("2026-07-12T21:00:00.000Z");
  });
  it("month and custom (inclusive end)", () => {
    const m = periodRange("month", new Date("2026-11-25T10:00:00Z"));
    expect(m.from.toISOString()).toBe("2026-10-31T22:00:00.000Z");
    expect(m.to.toISOString()).toBe("2026-11-30T22:00:00.000Z");
    expect(m.prevFrom.toISOString()).toBe("2026-09-30T21:00:00.000Z");
    const c = periodRange("custom", new Date("2026-11-25T10:00:00Z"), "2026-11-10", "2026-11-12");
    expect(c.from.toISOString()).toBe("2026-11-09T22:00:00.000Z");
    expect(c.to.toISOString()).toBe("2026-11-12T22:00:00.000Z");
    expect(c.prevFrom.toISOString()).toBe("2026-11-06T22:00:00.000Z");
    expect(c.prevTo.toISOString()).toBe(c.from.toISOString());
  });
});

describe("summariseConversion", () => {
  it("excludes ineligible types and ungraded rows", () => {
    const c = summariseConversion([
      { callType: "in_booking", graded: true, outcome: "booked" },
      { callType: "in_price", graded: true, outcome: "not_booked" },
      { callType: "out_reminder", graded: true, outcome: "na" },
      { callType: "in_reschedule", graded: true, outcome: "resolved" },
    ]);
    expect(c.all).toBe(0.5);
    expect(c.in).toBe(0.5);
    expect(c.out).toBeNull();
    expect(c.eligible).toBe(2);
  });
  it("null when nothing eligible; ungraded does not count", () => {
    expect(summariseConversion([]).all).toBeNull();
    expect(summariseConversion([{ callType: "in_booking", graded: false, outcome: "booked" }]).all).toBeNull();
  });
});

describe("getOverview", () => {
  beforeEach(() => {
    q.fetchLineCounts.mockResolvedValue({ answered: 10, missed: 3 });
    q.getWeeklyBriefing.mockResolvedValue(null);
  });
  it("aggregates, excludes unknown from operators, keeps them in team totals", async () => {
    const cur = [
      row({ id: "a", outcome: "booked", score: 80, refusalCategory: null }),
      row({ id: "b", outcome: "not_booked", score: 40, refusalCategory: "price",
        objections: [{ category: "price", handled: true }, { category: "time", handled: false }] }),
      row({ id: "c", outcome: "callback_agreed", score: 60, refusalCategory: "price", introducedName: false, missedIntroBy: "irina" }),
      row({ id: "u", operatorId: null, operatorName: null, attributionMethod: "unknown", outcome: "booked", score: 100 }),
    ];
    q.fetchCallAggRows.mockResolvedValueOnce(cur).mockResolvedValueOnce([]);
    const r = periodRange("week", new Date("2026-11-25T10:00:00Z"));
    const o = await getOverview(r);
    expect(o.answered).toBe(10);
    expect(o.missed).toBe(3);
    expect(o.analysed).toBe(4);
    expect(o.conversion.all).toBe(0.5);
    expect(o.callbackRate).toBe(0.25);
    expect(o.avgScore).toBe(70);
    expect(o.unnamedUnknown).toBe(1);
    expect(o.operators).toHaveLength(1);
    expect(o.operators[0]).toMatchObject({ operatorId: "irina", calls: 3, introRate: 2 / 3 });
    expect(o.operators[0].conversion.all).toBeCloseTo(1 / 3);
    expect(o.refusalReasons).toEqual([{ category: "price", count: 2, callIds: ["b", "c"] }]);
    expect(o.objections).toEqual(expect.arrayContaining([
      { category: "price", count: 1, handledPct: 1, callIds: ["b"] },
      { category: "time", count: 1, handledPct: 0, callIds: ["b"] },
    ]));
    expect(o.best[0].id).toBe("u");
    expect(o.worst[0].id).toBe("b");
    expect(o.prev.analysed).toBe(0);
    expect(o.prev.conversion.all).toBeNull();
    expect(o.briefing).toBeNull();
  });
  it("reads the briefing only for a full Mon-Sun week", async () => {
    q.fetchCallAggRows.mockResolvedValue([]);
    q.getWeeklyBriefing.mockResolvedValue("text");
    const w = await getOverview(periodRange("week", new Date("2026-11-25T10:00:00Z")));
    expect(q.getWeeklyBriefing).toHaveBeenCalledWith("2026-11-23");
    expect(w.briefing).toBe("text");
    q.getWeeklyBriefing.mockClear();
    const m = await getOverview(periodRange("month", new Date("2026-11-25T10:00:00Z")));
    expect(q.getWeeklyBriefing).not.toHaveBeenCalled();
    expect(m.briefing).toBeNull();
  });
});

describe("getOperatorProfile", () => {
  it("trend, criteria vs team, habits", async () => {
    const sc = (v: number) => [{ key: "value", score: v }, { key: "greeting", score: 100 }];
    q.fetchCallAggRows.mockResolvedValue([
      row({ id: "1", startedAt: new Date("2026-11-10T10:00:00Z"), outcome: "booked", score: 80, criteria: sc(50) }),
      row({ id: "2", startedAt: new Date("2026-11-18T10:00:00Z"), score: 40, criteria: sc(25) }),
      row({ id: "4", startedAt: new Date("2026-11-18T11:00:00Z"), score: 40, criteria: sc(59) }),
      row({ id: "5", startedAt: new Date("2026-11-18T12:00:00Z"), score: 40, criteria: sc(60) }),
      row({ id: "3", startedAt: new Date("2026-11-19T10:00:00Z"), operatorId: "sofia", operatorName: "Софія", score: 90, criteria: sc(100) }),
    ]);
    const p = await getOperatorProfile("irina", periodRange("month", new Date("2026-11-25T10:00:00Z")));
    expect(p.summary?.calls).toBe(4);
    expect(p.trend.map((t) => t.weekStart)).toEqual(["2026-11-09", "2026-11-16"]);
    expect(p.trend[0]).toMatchObject({ avgScore: 80, conversion: 1 });
    expect(p.criteria.find((c) => c.key === "value")).toMatchObject({ operatorAvg: 48.5 });
    // value < 60 on 3 of 4 calls (lowest first); greeting never low; a single low call would not qualify
    expect(p.habits).toEqual([{ key: "value", title: "Цінність", count: 3, total: 4, callIds: ["2", "1", "4"] }]);
    expect(p.calls.map((c) => c.id)).toEqual(["5", "4", "2", "1"]);
  });
});

describe("getIntroCompliance", () => {
  it("counts a missed intro against missedIntroBy, per Kyiv day", async () => {
    q.fetchCallAggRows.mockResolvedValue([
      row({ id: "1", startedAt: new Date("2026-11-24T10:00:00Z") }),
      row({ id: "2", startedAt: new Date("2026-11-24T11:00:00Z"), introducedName: false, missedIntroBy: "irina" }),
      // 2026-11-24 23:00Z is already 25 Nov in Kyiv
      row({ id: "3", startedAt: new Date("2026-11-24T23:00:00Z") }),
      row({ id: "4", startedAt: new Date("2026-11-24T12:00:00Z"), operatorId: "sofia", operatorName: "Софія" }),
    ]);
    const r = periodRange("week", new Date("2026-11-25T10:00:00Z"));
    const all = await getIntroCompliance(null, r);
    expect(all).toContainEqual({ date: "2026-11-24", operatorId: "irina", calls: 2, introduced: 1 });
    expect(all).toContainEqual({ date: "2026-11-25", operatorId: "irina", calls: 1, introduced: 1 });
    const one = await getIntroCompliance("sofia", r);
    expect(one).toEqual([{ date: "2026-11-24", operatorId: "sofia", calls: 1, introduced: 1 }]);
  });
});

describe("intro definition", () => {
  it("manual call with introduced_name=false is a miss, in calendar and introRate alike", async () => {
    const rows = [
      row({ id: "1", attributionMethod: "manual", introducedName: false, missedIntroBy: null }),
      row({ id: "2", attributionMethod: "manual", introducedName: true }),
      // shift owner irina stayed silent, sofia answered: charged to irina
      row({ id: "3", operatorId: "sofia", operatorName: "Софія", introducedName: false, missedIntroBy: "irina" }),
      row({ id: "4", operatorId: null, operatorName: null, attributionMethod: "unknown", introducedName: false }),
    ];
    expect(shapeIntroCompliance(null, rows)).toEqual([{ date: "2026-11-24", operatorId: "irina", calls: 3, introduced: 1 }]);
    q.fetchLineCounts.mockResolvedValue({ answered: 0, missed: 0 });
    q.getWeeklyBriefing.mockResolvedValue(null);
    const o = shapeOverview(rows, [], { answered: 0, missed: 0 }, { answered: 0, missed: 0 }, null);
    expect(o.operators.find((x) => x.operatorId === "irina")?.introRate).toBeCloseTo(1 / 3);
  });
});

it("kyivDateStr", () => expect(kyivDateStr(new Date("2026-11-24T23:00:00Z"))).toBe("2026-11-25"));
