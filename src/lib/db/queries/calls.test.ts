import { describe, it, expect, vi, beforeEach } from "vitest";

const sqlMock = vi.hoisted(() => {
  const fn = vi.fn<(...args: unknown[]) => Promise<Record<string, unknown>[]>>(async () => []);
  return Object.assign(fn, { transaction: vi.fn(async () => []) });
});
vi.mock("../client", () => ({ sql: sqlMock }));

import { claimNextCall, failCall, requeueCalls, saveAnalysis } from "./calls";

const text = (i = 0) => (sqlMock.mock.calls[i][0] as unknown as string[]).join("?");
beforeEach(() => vi.clearAllMocks());

describe("call queries", () => {
  it("claimNextCall locks with FOR UPDATE SKIP LOCKED", async () => {
    expect(await claimNextCall()).toBeNull();
    expect(text()).toContain("FOR UPDATE SKIP LOCKED");
    expect(text()).toContain("attempts < 3");
  });

  it("failCall requeues while attempts remain, else fails", async () => {
    await failCall("id", "e");
    expect(text()).toMatch(/CASE WHEN attempts < 3 THEN 'queued' ELSE 'failed'/);
  });

  it("requeueCalls re-evaluates skipped rows against current settings", async () => {
    await requeueCalls({}, { minSeconds: 20, analyzeDirections: ["in", "out"] });
    expect(text()).toMatch(/status = 'skipped'/);
    expect(text()).toContain("billsec >=");
    expect(sqlMock.mock.calls[0]).toContain(20);
    expect(sqlMock.mock.calls[0]).toContainEqual(["in", "out"]);
  });

  it("saveAnalysis flips the previous is_latest in the same transaction", async () => {
    sqlMock.mockResolvedValueOnce([{ "?column?": 1 }]);
    const r = await saveAnalysis("id", {
      result: {} as never, model: "m", promptVersion: "p", usage: { input: 1, cachedInput: 0, output: 1 }, costUsd: null,
    });
    expect(r.isFirst).toBe(false);
    expect(sqlMock.transaction).toHaveBeenCalledTimes(1);
    expect(text(1)).toContain("is_latest = false");
  });
});
