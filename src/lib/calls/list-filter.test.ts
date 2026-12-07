import { describe, expect, it } from "vitest";
import { callListQuery, listConditions, parseCallListFilter, PAGE_SIZE } from "./list-filter";

const OP = "a48779f0-dc18-40cb-86ef-7e2538c1eadf";

describe("parseCallListFilter", () => {
  it("defaults to this week, page 1, analysed calls only", () => {
    expect(parseCallListFilter({})).toEqual({
      period: "week", redFlag: false, needsReview: false, all: false, page: 1,
    });
  });

  it("keeps a valid custom range and treats bare from/to as custom", () => {
    expect(parseCallListFilter({ period: "custom", from: "2026-11-10", to: "2026-11-20" })).toMatchObject({
      period: "custom", from: "2026-11-10", to: "2026-11-20",
    });
    expect(parseCallListFilter({ from: "2026-11-10", to: "2026-11-20" }).period).toBe("custom");
  });

  it("falls back to a week for a broken or reversed custom range", () => {
    expect(parseCallListFilter({ period: "custom", from: "2026-11-20", to: "2026-11-10" })).toMatchObject({ period: "week" });
    expect(parseCallListFilter({ period: "custom", from: "x" }).from).toBeUndefined();
  });

  it("accepts known enums, uuid or 'none' operator, and drops junk", () => {
    const f = parseCallListFilter({
      operator: OP, type: "in_price", outcome: "booked", refusal: "price", objection: "trust",
    });
    expect(f).toMatchObject({ operator: OP, type: "in_price", outcome: "booked", refusal: "price", objection: "trust" });
    expect(parseCallListFilter({ operator: "none" }).operator).toBe("none");
    const junk = parseCallListFilter({ operator: "1; drop", type: "nope", outcome: "x", refusal: "y", objection: "z" });
    expect(junk.operator ?? junk.type ?? junk.outcome ?? junk.refusal ?? junk.objection).toBeUndefined();
  });

  it("clamps score bounds to 0..100 and swaps a reversed pair", () => {
    expect(parseCallListFilter({ scoreMin: "-5", scoreMax: "250" })).toMatchObject({ scoreMin: 0, scoreMax: 100 });
    expect(parseCallListFilter({ scoreMin: "80", scoreMax: "40" })).toMatchObject({ scoreMin: 40, scoreMax: 80 });
    expect(parseCallListFilter({ scoreMin: "abc" }).scoreMin).toBeUndefined();
  });

  it("reads flags and page (first value of repeated params)", () => {
    expect(parseCallListFilter({ redFlag: "1", needsReview: "1", all: "1", page: ["3", "9"] })).toMatchObject({
      redFlag: true, needsReview: true, all: true, page: 3,
    });
    expect(parseCallListFilter({ page: "0" }).page).toBe(1);
  });

  it("treats anything but '1' as off for flags", () => {
    expect(parseCallListFilter({ all: "0" }).all).toBe(false);
  });
});

describe("default period", () => {
  it("the list defaults to all time, the overview to the week; an explicit period wins", () => {
    expect(parseCallListFilter({}, "all").period).toBe("all");
    expect(parseCallListFilter({}).period).toBe("week");
    expect(parseCallListFilter({ period: "week" }, "all").period).toBe("week");
    expect(parseCallListFilter({ period: "all" }).period).toBe("all");
    // An invalid custom range falls back to the page's default.
    expect(parseCallListFilter({ period: "custom", from: "x" }, "all").period).toBe("all");
  });
  it("links always carry the period, so a week drill-down from the overview stays a week", () => {
    expect(callListQuery(parseCallListFilter({}))).toContain("period=week");
    expect(callListQuery(parseCallListFilter({}, "all"))).toBe("period=all");
  });
});

describe("callListQuery", () => {
  it("round-trips through the parser and omits defaults", () => {
    const f = parseCallListFilter({ period: "custom", from: "2026-11-10", to: "2026-11-20", operator: OP, scoreMin: "50", redFlag: "1", page: "2" });
    const qs = callListQuery(f);
    expect(qs).not.toContain("needsReview");
    expect(parseCallListFilter(Object.fromEntries(new URLSearchParams(qs)))).toEqual(f);
    expect(callListQuery(parseCallListFilter({}))).toBe("period=week");
  });

  it("applies overrides and resets the page when a filter changes", () => {
    const f = parseCallListFilter({ outcome: "booked", page: "4" });
    expect(callListQuery(f, { outcome: undefined })).toBe("period=week");
    expect(callListQuery(f, { page: 5 })).toBe("period=week&outcome=booked&page=5");
  });

  it("exposes the page size", () => {
    expect(PAGE_SIZE).toBe(50);
  });
});

describe("listConditions", () => {
  it("maps the URL filter onto the query conditions", () => {
    const f = parseCallListFilter({ operator: "none", outcome: "not_booked", refusal: "price", scoreMax: "60", needsReview: "1" });
    expect(listConditions(f)).toEqual({
      onlyDone: true, operator: "none", type: undefined, outcome: "not_booked", refusal: "price", objection: undefined,
      scoreMin: undefined, scoreMax: 60, redFlag: false, needsReview: true,
    });
    expect(listConditions(parseCallListFilter({ all: "1" })).onlyDone).toBe(false);
  });
});
