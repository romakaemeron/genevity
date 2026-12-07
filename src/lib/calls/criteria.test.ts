import { describe, it, expect, vi, beforeEach } from "vitest";
const sqlMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<Record<string, unknown>[]>>(async () => []));
vi.mock("@/lib/db/client", () => ({ sql: (...a: unknown[]) => sqlMock(...a) }));
import { DEFAULT_CRITERIA, criterionInputSchema, loadCriteria, weightsForType } from "./criteria";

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

describe("loadCriteria steps", () => {
  beforeEach(() => sqlMock.mockReset());
  const row = (over: Record<string, unknown>) => ({
    key: "greeting", title: "Привітання", description: "", kind: "checklist", sort_order: 10, active: true, weights: {}, ...over,
  });
  it("falls back to the code steps when the DB has none", async () => {
    sqlMock.mockResolvedValue([row({ steps: null })]);
    const [c] = await loadCriteria();
    expect(c.steps).toEqual(DEFAULT_CRITERIA[0].steps);
  });
  it("uses the steps stored in the DB", async () => {
    const steps = [{ label: "Привіталась", done: "сказала добрий день", na: "" }];
    sqlMock.mockResolvedValue([row({ steps })]);
    const [c] = await loadCriteria();
    expect(c.steps).toEqual(steps);
  });
  it("ignores malformed stored steps", async () => {
    sqlMock.mockResolvedValue([row({ steps: [{ nope: 1 }] })]);
    const [c] = await loadCriteria();
    expect(c.steps).toEqual(DEFAULT_CRITERIA[0].steps);
  });
});

describe("criterionInputSchema", () => {
  const base = {
    key: "greeting", title: "Привітання", description: "", kind: "checklist", sortOrder: 10, active: true,
    weights: { in_booking: 15 }, steps: [{ label: "Привіталась", done: "добрий день", na: "" }],
  };
  it("accepts a valid checklist criterion", () => expect(criterionInputSchema.safeParse(base).success).toBe(true));
  it("requires steps for a checklist", () =>
    expect(criterionInputSchema.safeParse({ ...base, steps: [] }).success).toBe(false));
  it("rejects a bad key and an unknown call type weight", () => {
    expect(criterionInputSchema.safeParse({ ...base, key: "Bad Key" }).success).toBe(false);
    expect(criterionInputSchema.safeParse({ ...base, weights: { nope: 1 } }).success).toBe(false);
    expect(criterionInputSchema.safeParse({ ...base, weights: { in_booking: 101 } }).success).toBe(false);
  });
  it("drops steps for judged criteria", () => {
    const r = criterionInputSchema.parse({ ...base, kind: "judged" });
    expect(r.steps).toEqual([]);
  });
});
