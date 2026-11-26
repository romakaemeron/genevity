import { describe, it, expect } from "vitest";
import { computeScore, isConversionEligible } from "./scoring";

describe("computeScore", () => {
  const c = [{ key: "a", score: 100 }, { key: "b", score: null }, { key: "c", score: 50 }];
  const wts = { a: 20, b: 30, c: 20 };
  it("weighted mean over non-null criteria", () => expect(computeScore(c, wts, false)).toBe(75));
  it("red flag caps at 40", () => expect(computeScore(c, wts, true)).toBe(40));
  it("all null → null", () => expect(computeScore([{ key: "a", score: null }], wts, false)).toBeNull());
  it("ignores zero-weight and unknown criteria", () =>
    expect(computeScore([{ key: "a", score: 80 }, { key: "z", score: 0 }, { key: "d", score: 0 }], { a: 10, d: 0 }, false)).toBe(80));
});

describe("isConversionEligible", () => {
  it("excludes reminders", () => expect(isConversionEligible("out_reminder")).toBe(false));
  it("includes price questions", () => expect(isConversionEligible("in_price")).toBe(true));
  it("excludes reschedule", () => expect(isConversionEligible("in_reschedule")).toBe(false));
});
