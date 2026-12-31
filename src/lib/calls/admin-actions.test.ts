import { beforeEach, describe, expect, it, vi } from "vitest";

const session = { userId: "11111111-1111-4111-8111-111111111111", email: "e@x", name: "Олена", role: "admin" };
let currentSession: typeof session | null = { ...session };
vi.mock("server-only", () => ({}));
vi.mock("@/app/(admin)/admin/_actions/auth", () => ({
  getSession: async () => currentSession,
  requireSession: async () => currentSession,
  requireAnySession: async () => currentSession,
}));
vi.mock("@/lib/db/queries/users", () => ({
  getUserAccess: async () => (currentSession ? { role: currentSession.role } : null),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ sql: vi.fn(async () => []) }));
vi.mock("@/lib/audit", () => ({ logChange: vi.fn(async () => {}) }));

const q = vi.hoisted(() => ({
  getCallById: vi.fn(),
  updateCallOperator: vi.fn(async () => true),
  clearCallReview: vi.fn(async () => true),
  upsertCallFeedback: vi.fn(async () => {}),
  analysisBelongsToCall: vi.fn(async () => true),
  upsertOperator: vi.fn(async () => "op-1"),
  setOperatorActive: vi.fn(async () => true),
  upsertLineAssignment: vi.fn(async () => "la-1"),
  removeLineAssignment: vi.fn(async () => true),
  upsertShift: vi.fn(async () => "sh-1"),
  removeShift: vi.fn(async () => true),
  upsertShiftOverride: vi.fn(async () => "ov-1"),
  removeShiftOverride: vi.fn(async () => true),
  upsertCriterion: vi.fn(async () => {}),
  requeueCalls: vi.fn(async () => 2),
  claimNextCall: vi.fn(async (): Promise<{ id: string } | null> => ({ id: "22222222-2222-4222-8222-222222222222" })),
  countPendingCalls: vi.fn(async () => 40),
  releaseStuckCalls: vi.fn(async () => 0),
  requeueFailedCalls: vi.fn(async () => 5),
}));
vi.mock("@/lib/db/queries/calls", () => q);

const st = vi.hoisted(() => ({
  getCallsSettings: vi.fn(async () => ({ lines: ["701"], minSeconds: 30, analyzeDirections: ["in"], autoPoll: true })),
  saveCallsSettings: vi.fn(async (s: unknown) => s),
}));
vi.mock("@/lib/calls/settings", async (orig) => ({ ...(await orig<typeof import("@/lib/calls/settings")>()), ...st }));

const sync = vi.hoisted(() => ({ importRange: vi.fn(async () => ({ inserted: 7 })), syncLines: vi.fn(async () => [{ line: "701", fetched: 3, inserted: 2, queued: 1 }]) }));
vi.mock("@/lib/calls/sync", () => sync);
const pipe = vi.hoisted(() => ({ processQueue: vi.fn(async (): Promise<{ processed: number; failed: number; blocked?: true }> => ({ processed: 1, failed: 0 })),
  processCall: vi.fn(async () => "done"),
}));
vi.mock("@/lib/calls/pipeline", () => pipe);

import {
  archiveOperator, confirmReview, deleteLineAssignment, deleteShift, deleteShiftOverride, pullAnalyzeNext, pullEstimate, pullImport, pullStart, reanalyze, saveCallsSettingsAction, saveCriterion, saveLineAssignment, saveOperator,
  saveShift, saveShiftOverride, setCallOperator, syncNow, voteOnJudgement,
} from "./admin-actions";

const DAY = { from: "2026-12-30T10:00:00.000Z", to: "2026-12-31T10:00:00.000Z" };
const CALL = "22222222-2222-4222-8222-222222222222";
const OP = "33333333-3333-4333-8333-333333333333";
const AN = "44444444-4444-4444-8444-444444444444";

beforeEach(() => {
  vi.clearAllMocks();
  currentSession = { ...session };
});

describe("role guard", () => {
  it("setCallOperator as marketing rejects Forbidden", async () => {
    currentSession = { ...session, role: "marketing" };
    await expect(setCallOperator(CALL, OP)).rejects.toThrow("Forbidden");
    expect(q.updateCallOperator).not.toHaveBeenCalled();
  });

  it.each(["support", "marketing", "frontdesk", "nonsense"])("rejects %s on every one of the 19 actions", async (role) => {
    currentSession = { ...session, role };
    const all: (() => Promise<unknown>)[] = [
      () => syncNow(),
      () => pullImport(DAY),
      () => pullEstimate(DAY),
      () => pullStart(DAY),
      () => pullAnalyzeNext({ ...DAY, excludeIds: [] }),
      () => reanalyze({ callId: CALL }),
      () => setCallOperator(CALL, OP),
      () => confirmReview(CALL),
      () => voteOnJudgement(CALL, AN, "verdict", 1),
      () => saveOperator({ name: "Іра", aliases: "" }),
      () => archiveOperator(OP),
      () => saveLineAssignment({ line: "701", operatorId: OP, fromDate: "2026-12-01", toDate: null }),
      () => deleteLineAssignment(OP),
      () => saveShift({ operatorId: OP, weekday: 1, start: "09:00", end: "18:00" }),
      () => deleteShift(OP),
      () => saveShiftOverride({ operatorId: OP, date: "2026-12-08", start: null, end: null }),
      () => deleteShiftOverride(OP),
      () => saveCriterion({ key: "greeting", title: "x", kind: "judged", sortOrder: 1, active: true, weights: {} }),
      () => saveCallsSettingsAction({ lines: ["701"], minSeconds: 30, analyzeDirections: ["in"], autoPoll: true }),
    ];
    expect(all).toHaveLength(19);
    for (const run of all) await expect(run()).rejects.toThrow("Forbidden");
    for (const fn of Object.values(q)) expect(fn).not.toHaveBeenCalled();
    expect(sync.syncLines).not.toHaveBeenCalled();
    expect(st.saveCallsSettings).not.toHaveBeenCalled();
  });

  it("sends a missing session to login", async () => {
    currentSession = null;
    await expect(confirmReview(CALL)).rejects.toThrow("REDIRECT:/admin/login");
  });

  it("setCallOperator as callcenter succeeds", async () => {
    currentSession = { ...session, role: "callcenter" };
    expect(await setCallOperator(CALL, OP)).toEqual({ ok: true });
    expect(q.updateCallOperator).toHaveBeenCalled();
  });
});

describe("setCallOperator", () => {
  it("marks the operator manual and clears review", async () => {
    expect(await setCallOperator(CALL, OP)).toEqual({ ok: true });
    expect(q.updateCallOperator).toHaveBeenCalledWith(CALL, {
      operatorId: OP, manualOperator: true, attributionMethod: "manual", needsReview: false,
    });
  });
  it("accepts null (no operator)", async () => {
    await setCallOperator(CALL, null);
    expect(q.updateCallOperator).toHaveBeenCalledWith(CALL, expect.objectContaining({ operatorId: null, manualOperator: true }));
  });
  it("rejects a malformed id without touching the DB", async () => {
    expect((await setCallOperator("x' OR 1=1", OP)).ok).toBe(false);
    expect(q.updateCallOperator).not.toHaveBeenCalled();
  });
  it("reports a missing call", async () => {
    q.updateCallOperator.mockResolvedValueOnce(false);
    expect((await setCallOperator(CALL, OP)).ok).toBe(false);
  });
});

describe("saveOperator", () => {
  it("splits aliases on commas, trims and drops empties", async () => {
    expect(await saveOperator({ name: " Ірина ", aliases: "Іра, Ира ," })).toEqual({ ok: true, id: "op-1" });
    expect(q.upsertOperator).toHaveBeenCalledWith({
      id: undefined, name: "Ірина", aliases: ["Іра", "Ира"], role: "admin", active: true,
    });
  });
  it("rejects an empty name", async () => {
    expect((await saveOperator({ name: "  ", aliases: "" })).ok).toBe(false);
    expect(q.upsertOperator).not.toHaveBeenCalled();
  });
  it("archives instead of deleting", async () => {
    await archiveOperator(OP);
    expect(q.setOperatorActive).toHaveBeenCalledWith(OP, false);
  });
});

describe("schedule inputs", () => {
  it("line assignment: digits only, to >= from", async () => {
    expect((await saveLineAssignment({ line: "70a", operatorId: OP, fromDate: "2026-12-01", toDate: null })).ok).toBe(false);
    expect((await saveLineAssignment({ line: "701", operatorId: OP, fromDate: "2026-12-05", toDate: "2026-12-01" })).ok).toBe(false);
    expect((await saveLineAssignment({ line: "701", operatorId: OP, fromDate: "2026-12-01", toDate: "" })).ok).toBe(true);
    expect(q.upsertLineAssignment).toHaveBeenCalledWith(expect.objectContaining({ line: "701", toDate: null }));
  });
  it("shift: weekday 1-7 and end after start", async () => {
    expect((await saveShift({ operatorId: OP, weekday: 8, start: "09:00", end: "18:00" })).ok).toBe(false);
    expect((await saveShift({ operatorId: OP, weekday: 1, start: "18:00", end: "09:00" })).ok).toBe(false);
    expect((await saveShift({ operatorId: OP, weekday: 1, start: "09:00", end: "18:00" })).ok).toBe(true);
  });
  it("override: a day off has no times; a working day needs both", async () => {
    expect((await saveShiftOverride({ operatorId: OP, date: "2026-12-08", start: null, end: null })).ok).toBe(true);
    expect((await saveShiftOverride({ operatorId: OP, date: "2026-12-08", start: "09:00", end: null })).ok).toBe(false);
    expect((await saveShiftOverride({ operatorId: OP, date: "2026-12-08", start: "10:00", end: "16:00" })).ok).toBe(true);
  });
});

describe("feedback and review", () => {
  it("votes on a given analysis with the session user's name", async () => {
    expect(await voteOnJudgement(CALL, AN, "criterion:greeting", -1)).toEqual({ ok: true });
    expect(q.analysisBelongsToCall).toHaveBeenCalledWith(AN, CALL);
    expect(q.upsertCallFeedback).toHaveBeenCalledWith(CALL, AN, "criterion:greeting", -1, "Олена");
  });
  it("rejects a vote other than ±1 or without a valid analysis id", async () => {
    expect((await voteOnJudgement(CALL, AN, "verdict", 0 as 1)).ok).toBe(false);
    expect((await voteOnJudgement(CALL, "nope", "verdict", 1)).ok).toBe(false);
    expect(q.upsertCallFeedback).not.toHaveBeenCalled();
  });
  it("rejects an analysis that belongs to another call", async () => {
    q.analysisBelongsToCall.mockResolvedValueOnce(false);
    expect((await voteOnJudgement(CALL, AN, "turningPoint", 1)).ok).toBe(false);
    expect(q.upsertCallFeedback).not.toHaveBeenCalled();
  });
  it("confirmReview clears the flag", async () => {
    expect(await confirmReview(CALL)).toEqual({ ok: true });
    expect(q.clearCallReview).toHaveBeenCalledWith(CALL);
  });
});

describe("reanalyze", () => {
  it("requeues one call with the current settings", async () => {
    expect(await reanalyze({ callId: CALL })).toEqual({ ok: true, queued: 2 });
    expect(q.requeueCalls).toHaveBeenCalledWith({ ids: [CALL] }, { minSeconds: 30, analyzeDirections: ["in"] });
  });
  it("requeues a Kyiv date range (to inclusive)", async () => {
    await reanalyze({ from: "2026-12-01", to: "2026-12-07" });
    const [filter] = q.requeueCalls.mock.calls[0] as unknown as [{ from: Date; to: Date }];
    expect(filter.from.toISOString()).toBe("2026-11-30T22:00:00.000Z");
    expect(filter.to.toISOString()).toBe("2026-12-07T22:00:00.000Z");
  });
  it("needs a call or a valid range", async () => {
    expect((await reanalyze({})).ok).toBe(false);
    expect((await reanalyze({ from: "2026-12-07", to: "2026-12-01" })).ok).toBe(false);
    expect(q.requeueCalls).not.toHaveBeenCalled();
  });
});

describe("syncNow", () => {
  it("syncs then processes up to three queued calls", async () => {
    const r = await syncNow();
    expect(r).toEqual({ ok: true, inserted: 2, processed: 1, failed: 0 });
    expect(pipe.processQueue).toHaveBeenCalledWith(3, expect.any(Number));
  });
  it("still processes the queue when Binotel fails, and reports the error", async () => {
    sync.syncLines.mockRejectedValueOnce(new Error("Binotel down"));
    const r = await syncNow();
    expect(r.ok).toBe(false);
    expect(r.error).toBeTruthy();
    expect(pipe.processQueue).toHaveBeenCalled();
  });
});

describe("pull a period", () => {
  const MONTH = { from: "2026-12-01T10:00:00.000Z", to: "2026-12-31T10:00:00.000Z" };
  it("imports at most one day per request", async () => {
    expect(await pullImport(DAY)).toEqual({ ok: true, inserted: 7 });
    expect((await pullImport(MONTH)).ok).toBe(false);
    expect(sync.importRange).toHaveBeenCalledTimes(1);
  });
  it("estimates without analysing or re-queueing anything", async () => {
    expect(await pullEstimate(MONTH)).toEqual({ ok: true, count: 40, costUsd: 6 });
    expect(q.requeueFailedCalls).not.toHaveBeenCalled();
    expect(pipe.processCall).not.toHaveBeenCalled();
  });
  it("rejects a reversed or too long period", async () => {
    expect((await pullEstimate({ from: DAY.to, to: DAY.from })).ok).toBe(false);
    expect((await pullStart({ from: "2020-01-01T00:00:00.000Z", to: DAY.to })).ok).toBe(false);
    expect(q.requeueFailedCalls).not.toHaveBeenCalled();
  });
  it("analyses one call inside the period, then reports none", async () => {
    expect(await pullAnalyzeNext({ ...DAY, excludeIds: [OP] })).toEqual({ ok: true, result: "done", callId: CALL });
    expect(q.claimNextCall).toHaveBeenCalledWith([OP], { from: new Date(DAY.from), to: new Date(DAY.to) });
    q.claimNextCall.mockResolvedValueOnce(null);
    expect(await pullAnalyzeNext({ ...DAY, excludeIds: [] })).toEqual({ ok: true, result: "none" });
  });
  it("syncNow reports an empty AI balance", async () => {
    pipe.processQueue.mockResolvedValueOnce({ processed: 0, failed: 0, blocked: true });
    const r = await syncNow();
    expect(r.ok).toBe(false);
    expect(r.error).toContain("баланс");
  });
});

describe("settings and criteria", () => {
  it("validates pipeline settings", async () => {
    vi.stubEnv("BINOTEL_LINES", "701");
    expect((await saveCallsSettingsAction({ lines: ["702"], minSeconds: 30, analyzeDirections: ["in"], autoPoll: true })).ok).toBe(false);
    expect((await saveCallsSettingsAction({ lines: [], minSeconds: 30, analyzeDirections: ["in"], autoPoll: true })).ok).toBe(false);
    expect(st.saveCallsSettings).not.toHaveBeenCalled();
    expect((await saveCallsSettingsAction({ lines: ["701"], minSeconds: 45, analyzeDirections: ["in"], autoPoll: false })).ok).toBe(true);
    expect(st.saveCallsSettings).toHaveBeenCalledWith(
      { lines: ["701"], minSeconds: 45, analyzeDirections: ["in"], autoPoll: false }, "e@x",
    );
  });
  it("saves a criterion with its steps", async () => {
    const input = {
      key: "greeting", title: "Привітання", description: "", kind: "checklist" as const, sortOrder: 10, active: true,
      weights: { in_booking: 15 }, steps: [{ label: "Привіталась", done: "добрий день", na: "" }],
    };
    expect(await saveCriterion(input)).toEqual({ ok: true });
    expect(q.upsertCriterion).toHaveBeenCalledWith(expect.objectContaining({ key: "greeting", steps: input.steps }));
    expect((await saveCriterion({ ...input, steps: [] })).ok).toBe(false);
  });
});
