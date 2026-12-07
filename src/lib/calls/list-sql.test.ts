import { describe, expect, it } from "vitest";
import { callFilterWhere, exportCallsQuery, listCallsQuery } from "./list-sql";
import { countsAsRefusal, REFUSAL_OUTCOMES } from "./refusal";

const FROM = new Date("2026-11-09T22:00:00Z");
const TO = new Date("2026-11-20T22:00:00Z");
const F = {
  onlyDone: true, operator: "none", type: "in_price" as const, outcome: "not_booked" as const, refusal: "price",
  objection: "time", scoreMin: 10, scoreMax: 60, redFlag: true, needsReview: true,
};

/** The WHERE … part of a full query (up to ORDER BY). */
const whereOf = (text: string) => text.slice(text.indexOf("WHERE"), text.indexOf("ORDER BY")).trim();

describe("list/export SQL", () => {
  it("list and export share exactly the same WHERE clause and filter params", () => {
    const list = listCallsQuery(FROM, TO, F, 50, 100);
    const exp = exportCallsQuery(FROM, TO, F, 20_001);
    expect(whereOf(list.text)).toBe(whereOf(exp.text));
    const w = callFilterWhere(FROM, TO, F);
    expect(whereOf(list.text)).toBe(`WHERE ${w.clause}`);
    expect(list.params.slice(0, w.params.length)).toEqual(w.params);
    expect(exp.params.slice(0, w.params.length)).toEqual(w.params);
  });

  it("parameterises every value (no user input in the SQL text)", () => {
    const { clause, params } = callFilterWhere(FROM, TO, { ...F, operator: "x'); DROP TABLE calls;--" });
    expect(clause).not.toContain("DROP");
    expect(params).toContain("x'); DROP TABLE calls;--");
    expect(clause.match(/\$\d+/g)!.length).toBeGreaterThanOrEqual(10);
  });

  it("the refusal filter uses the same outcomes as the overview count", () => {
    const { clause, params } = callFilterWhere(FROM, TO, { onlyDone: true, refusal: "price" });
    expect(clause).toMatch(/c\.outcome = ANY\(\$\d+::text\[\]\)/);
    expect(params).toContainEqual([...REFUSAL_OUTCOMES]);
  });

  it("list and export add their own limit/offset after the filter params", () => {
    const list = listCallsQuery(FROM, TO, { onlyDone: false }, 50, 100);
    expect(list.params.slice(-2)).toEqual([50, 100]);
    expect(exportCallsQuery(FROM, TO, { onlyDone: false }, 7).params.slice(-1)).toEqual([7]);
  });
});

describe("countsAsRefusal", () => {
  it("counts a refusal category only on not-booked or callback outcomes", () => {
    expect(countsAsRefusal("not_booked", "price")).toBe(true);
    expect(countsAsRefusal("callback_agreed", "time")).toBe(true);
    expect(countsAsRefusal("booked", "price")).toBe(false);
    expect(countsAsRefusal("resolved", "price")).toBe(false);
    expect(countsAsRefusal("not_booked", null)).toBe(false);
  });
});
