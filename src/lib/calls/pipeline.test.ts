import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./binotel", () => ({ getRecordUrl: vi.fn(async () => "https://rec.example/a.mp3") }));
vi.mock("./transcribe", () => ({ transcribeAudio: vi.fn() }));
vi.mock("./analyze", () => ({ analyzeTranscript: vi.fn() }));
vi.mock("./clinic-facts", () => ({ loadClinicFacts: vi.fn(async () => "facts") }));
vi.mock("./criteria", () => ({
  loadCriteria: vi.fn(async () => [{ key: "c1" }]),
  weightsForType: vi.fn(() => ({ c1: 1 })),
}));
vi.mock("./notify", () => ({ notifyRedFlag: vi.fn(async () => {}) }));
vi.mock("@/lib/db/queries/calls", () => ({
  claimNextCall: vi.fn(), failCall: vi.fn(), finishCall: vi.fn(), getTranscript: vi.fn(),
  loadAttributionContext: vi.fn(async () => ({
    operators: [{ id: "op-anna", name: "Анна", aliases: [], role: "admin", active: true }],
    assignments: [], shifts: [], overrides: [],
  })),
  saveAnalysis: vi.fn(async () => ({ isFirst: true })), saveTranscript: vi.fn(),
  setCallStatus: vi.fn(), skipCall: vi.fn(), returnCallToQueue: vi.fn(),
}));

import { processCall, processQueue } from "./pipeline";
import { getRecordUrl } from "./binotel";
import { transcribeAudio } from "./transcribe";
import { analyzeTranscript } from "./analyze";
import { notifyRedFlag } from "./notify";
import * as q from "@/lib/db/queries/calls";

const call = (o: Partial<q.CallRow> = {}): q.CallRow => ({
  id: "11111111-1111-1111-1111-111111111111", generalCallId: "g1", line: "701", direction: "in",
  startedAt: new Date("2026-11-25T10:00:00Z"), billsec: 60, isNewCaller: false, status: "transcribing",
  attempts: 1, operatorId: null, manualOperator: false, ...o,
});

const result = (o: Record<string, unknown> = {}) => ({
  operatorSpeaker: "ch0", speakerIsAdmin: true, heardOperatorName: "Анна", introducedName: true,
  callType: "in_booking", graded: true, outcome: "booked", verdict: "ok", redFlags: [],
  criteria: [{ key: "c1", score: 80 }], ...o,
});
const analysis = (o: Record<string, unknown> = {}) => ({
  result: result(o), usage: { input: 1, cachedInput: 0, output: 1 }, costUsd: 0.1, model: "m", promptVersion: "p",
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(q.getTranscript).mockResolvedValue(null);
  vi.mocked(transcribeAudio).mockResolvedValue({
    language: "uk", channels: 2, segments: [{ start: 0, end: 1, speaker: "ch0", text: "Алло" }],
  });
  vi.mocked(analyzeTranscript).mockResolvedValue(analysis() as never);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array([1, 2, 3]))));
});

describe("processCall", () => {
  it("happy path: audio goes straight to transcription, score computed, attribution method passed", async () => {
    expect(await processCall(call())).toBe("done");
    expect(vi.mocked(transcribeAudio).mock.calls[0][0]).toBeInstanceOf(ArrayBuffer);
    const f = vi.mocked(q.finishCall).mock.calls[0][1];
    expect(f.score).toBe(80);
    expect(f.callType).toBe("in_booking");
    expect(f.attributionMethod).toBe("greeting");
    expect(f.operatorId).toBe("op-anna");
  });

  it("empty transcript is skipped and never analysed", async () => {
    vi.mocked(transcribeAudio).mockResolvedValue({ language: "uk", channels: 2, segments: [] });
    expect(await processCall(call())).toBe("skipped");
    expect(q.skipCall).toHaveBeenCalledWith(expect.any(String), "порожній запис");
    expect(analyzeTranscript).not.toHaveBeenCalled();
  });

  it("analysis error: failCall and 'failed'", async () => {
    vi.mocked(analyzeTranscript).mockRejectedValue(new Error("boom"));
    expect(await processCall(call())).toBe("failed");
    expect(q.failCall).toHaveBeenCalledWith(expect.any(String), "boom");
    expect(q.finishCall).not.toHaveBeenCalled();
  });

  it("manual_operator keeps the operator", async () => {
    await processCall(call({ manualOperator: true, operatorId: "op-manual" }));
    expect(vi.mocked(q.finishCall).mock.calls[0][1].operatorId).toBe("op-manual");
  });

  it("ungraded call has a null score", async () => {
    vi.mocked(analyzeTranscript).mockResolvedValue(analysis({ callType: "out_reminder", graded: false }) as never);
    await processCall(call());
    expect(vi.mocked(q.finishCall).mock.calls[0][1].score).toBeNull();
  });

  it("red flag on first analysis notifies once, link only", async () => {
    vi.mocked(analyzeTranscript).mockResolvedValue(
      analysis({ redFlags: [{ kind: "rude", at: 0, detail: "тел 0501234567" }] }) as never,
    );
    await processCall(call());
    expect(notifyRedFlag).toHaveBeenCalledTimes(1);
    expect(notifyRedFlag).toHaveBeenCalledWith("11111111-1111-1111-1111-111111111111");
  });

  it("red flag on a re-analysis does not notify again", async () => {
    vi.mocked(q.saveAnalysis).mockResolvedValue({ isFirst: false });
    vi.mocked(analyzeTranscript).mockResolvedValue(
      analysis({ redFlags: [{ kind: "rude", at: 0, detail: "x" }] }) as never,
    );
    await processCall(call());
    expect(notifyRedFlag).not.toHaveBeenCalled();
  });

  it("existing transcript with no segments is skipped without transcribing", async () => {
    vi.mocked(q.getTranscript).mockResolvedValue({ language: "uk", channels: 2, segments: [] });
    expect(await processCall(call())).toBe("skipped");
    expect(transcribeAudio).not.toHaveBeenCalled();
  });
});

describe("record download", () => {
  it("existing transcript: no download at all", async () => {
    vi.mocked(q.getTranscript).mockResolvedValue({
      language: "uk", channels: 2, segments: [{ start: 0, end: 1, speaker: "ch0", text: "x" }],
    });
    await processCall(call());
    expect(getRecordUrl).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("Binotel 404 on the record: failCall with a clear error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    expect(await processCall(call())).toBe("failed");
    expect(q.failCall).toHaveBeenCalledWith(expect.any(String), expect.stringContaining("Binotel не віддав запис"));
    expect(transcribeAudio).not.toHaveBeenCalled();
  });
  it("getRecordUrl error: failCall", async () => {
    vi.mocked(getRecordUrl).mockRejectedValueOnce(new Error("no record"));
    expect(await processCall(call())).toBe("failed");
    expect(q.failCall).toHaveBeenCalledWith(expect.any(String), expect.stringContaining("no record"));
  });
});

describe("processQueue", () => {
  it("stops when less than 90 s remain before the deadline", async () => {
    vi.mocked(q.claimNextCall).mockResolvedValue(call());
    const r = await processQueue(5, Date.now() + 60_000);
    expect(r).toEqual({ processed: 0, failed: 0 });
    expect(q.claimNextCall).not.toHaveBeenCalled();
  });

  it("processes until the queue is empty and excludes calls that failed in this run", async () => {
    vi.mocked(q.claimNextCall).mockResolvedValueOnce(call({ id: "a" })).mockResolvedValueOnce(null);
    vi.mocked(analyzeTranscript).mockRejectedValueOnce(new Error("x"));
    const r = await processQueue(5, Date.now() + 280_000);
    expect(r).toEqual({ processed: 0, failed: 1 });
    expect(vi.mocked(q.claimNextCall).mock.calls[1][0]).toEqual(["a"]);
  });

  it("out of AI credits: stops at once and the call keeps its attempts", async () => {
    vi.mocked(q.claimNextCall).mockResolvedValue(call());
    vi.mocked(analyzeTranscript).mockRejectedValueOnce(new Error("Failed after 3 attempts. Last error: You have no credits remaining."));
    expect(await processQueue(5, Date.now() + 280_000)).toEqual({ processed: 0, failed: 0, blocked: true });
    expect(q.claimNextCall).toHaveBeenCalledTimes(1);
    expect(q.returnCallToQueue).toHaveBeenCalledTimes(1);
    expect(q.failCall).not.toHaveBeenCalled();
  });

  it("respects the limit", async () => {
    vi.mocked(q.claimNextCall).mockResolvedValue(call());
    const r = await processQueue(2, Date.now() + 280_000);
    expect(r.processed).toBe(2);
  });
});
