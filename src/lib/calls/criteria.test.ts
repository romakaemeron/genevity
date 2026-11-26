import { describe, it, expect, vi } from "vitest";
vi.mock("@/lib/db/client", () => ({ sql: vi.fn(async () => []) }));
import { DEFAULT_CRITERIA, weightsForType } from "./criteria";

describe("DEFAULT_CRITERIA", () => {
  it("has the 8 spec keys", () =>
    expect(DEFAULT_CRITERIA.map((c) => c.key)).toEqual(["greeting", "needs", "matching", "recap", "value", "objections", "next_step", "safety"]));
  it("every checklist step has observable done/na definitions", () => {
    for (const c of DEFAULT_CRITERIA.filter((c) => c.kind === "checklist")) {
      expect(c.steps.length).toBeGreaterThan(0);
      for (const s of c.steps) expect(s.label && s.done && s.na).toBeTruthy();
    }
  });
  it("every judged criterion has a full 5-level rubric", () => {
    for (const c of DEFAULT_CRITERIA.filter((c) => c.kind === "judged")) {
      expect(c.rubric?.na).toBeTruthy();
      expect(Object.keys(c.rubric!.levels).map(Number).sort((a, b) => a - b)).toEqual([0, 25, 50, 75, 100]);
    }
  });
  it("uses brief weights", () => {
    expect(weightsForType(DEFAULT_CRITERIA, "in_price")).toMatchObject({ greeting: 15, value: 15, next_step: 10, safety: 0 });
    expect(weightsForType(DEFAULT_CRITERIA, "in_reschedule")).toMatchObject({ value: 0, matching: 10, needs: 20, recap: 20 });
  });
});
