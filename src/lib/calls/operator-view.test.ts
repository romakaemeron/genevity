import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/db/client", () => ({ sql: vi.fn(async () => []) }));
import { complianceCalendar, compareCriteria, defaultProfileRange, trendChange } from "./operator-view";
import { kyivMidnight } from "./metrics";

describe("complianceCalendar", () => {
  // Wed 18 Nov .. Fri 27 Nov 2026 (inclusive), Kyiv.
  const range = { from: kyivMidnight(2026, 11, 18), to: kyivMidnight(2026, 11, 28) };
  const entries = [
    { date: "2026-11-18", operatorId: "irina", calls: 14, introduced: 12 },
    { date: "2026-11-24", operatorId: "irina", calls: 3, introduced: 1 },
    { date: "2026-11-24", operatorId: "sofia", calls: 9, introduced: 9 },
  ];

  it("lays out Monday-first weeks covering the period, with cells outside it marked", () => {
    const weeks = complianceCalendar(range, entries, "irina", new Date("2026-12-07T10:00:00Z"));
    expect(weeks).toHaveLength(2);
    expect(weeks[0].map((c) => c.date)).toEqual([
      "2026-11-16", "2026-11-17", "2026-11-18", "2026-11-19", "2026-11-20", "2026-11-21", "2026-11-22",
    ]);
    expect(weeks[0][0].inPeriod).toBe(false);
    expect(weeks[0][2].inPeriod).toBe(true);
    expect(weeks[1][6]).toMatchObject({ date: "2026-11-29", inPeriod: false });
  });

  it("fills only this operator's calls; a day without calls has calls 0 and rate null", () => {
    const weeks = complianceCalendar(range, entries, "irina", new Date("2026-12-07T10:00:00Z"));
    const flat = weeks.flat();
    expect(flat.find((c) => c.date === "2026-11-18")).toMatchObject({ calls: 14, introduced: 12, rate: 12 / 14 });
    expect(flat.find((c) => c.date === "2026-11-24")).toMatchObject({ calls: 3, introduced: 1 });
    expect(flat.find((c) => c.date === "2026-11-19")).toMatchObject({ calls: 0, introduced: 0, rate: null });
  });

  it("marks days after today as future", () => {
    const weeks = complianceCalendar(range, entries, "irina", new Date("2026-11-20T10:00:00Z"));
    const flat = weeks.flat();
    expect(flat.find((c) => c.date === "2026-11-20")!.future).toBe(false);
    expect(flat.find((c) => c.date === "2026-11-21")!.future).toBe(true);
  });
});

describe("trendChange", () => {
  it("compares the first and last week that have a value", () => {
    const r = trendChange([
      { weekStart: "a", calls: 1, avgScore: null, conversion: null },
      { weekStart: "b", calls: 2, avgScore: 60, conversion: 0.5 },
      { weekStart: "c", calls: 2, avgScore: 72.4, conversion: 0.25 },
    ], "avgScore");
    expect(r).toMatchObject({ first: 60, last: 72.4 });
    expect(r!.delta).toBeCloseTo(12.4);
  });
  it("is null with fewer than two values", () => {
    expect(trendChange([{ weekStart: "a", calls: 1, avgScore: 50, conversion: null }], "avgScore")).toBeNull();
  });
});

describe("compareCriteria", () => {
  it("picks the strongest and weakest criterion relative to the team", () => {
    const r = compareCriteria([
      { key: "greeting", operatorAvg: 90, teamAvg: 80 },
      { key: "recap", operatorAvg: 30, teamAvg: 55 },
      { key: "value", operatorAvg: 50, teamAvg: null },
    ]);
    expect(r.best?.key).toBe("greeting");
    expect(r.worst?.key).toBe("recap");
  });
  it("has no best when nothing is above the team", () => {
    const r = compareCriteria([{ key: "recap", operatorAvg: 30, teamAvg: 55 }]);
    expect(r.best).toBeNull();
    expect(r.worst?.key).toBe("recap");
  });
});

describe("defaultProfileRange", () => {
  it("is the last 8 Kyiv weeks, Monday to today inclusive", () => {
    expect(defaultProfileRange(new Date("2026-12-07T10:00:00Z"))).toEqual({ from: "2026-10-19", to: "2026-12-07" });
  });
});
