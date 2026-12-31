import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("./binotel", () => ({
  listCallsForLine: vi.fn(),
  BinotelError: class BinotelError extends Error { constructor(m: string, public code?: string) { super(m); } },
}));
vi.mock("./settings", () => ({ getCallsSettings: vi.fn() }));
vi.mock("@/lib/db/queries/calls", () => ({
  getOldestCallStart: vi.fn(async () => null), getSyncState: vi.fn(), setSyncState: vi.fn(), upsertCall: vi.fn(),
}));
vi.mock("@/lib/db/client", () => ({ sql: vi.fn(async () => []) }));

import { computeSyncWindow, importRange, shouldAnalyze, syncLines } from "./sync";
import { listCallsForLine, BinotelError } from "./binotel";
import { getCallsSettings } from "./settings";
import { getOldestCallStart, getSyncState, setSyncState, upsertCall } from "@/lib/db/queries/calls";
import type { BinotelCall } from "./types";

const call = (o: Partial<BinotelCall> = {}): BinotelCall => ({
  generalCallId: "1", line: "701", direction: "in", disposition: "ANSWER", startedAt: new Date(0),
  billsec: 60, waitsec: 1, externalNumber: "0", isNewCaller: false, whoHungUp: null, ...o,
});
const s = { minSeconds: 30, analyzeDirections: ["in"] as ("in" | "out")[] };

describe("computeSyncWindow", () => {
  const now = new Date("2026-11-26T12:00:00Z");
  it("first sync starts 30 days back", () => {
    const w = computeSyncWindow(null, now);
    expect(now.getTime() - w.start.getTime()).toBe(30 * 86_400_000);
    expect(w.stop).toEqual(now);
  });
  it("later sync starts 2h before cursor", () => {
    const t = new Date("2026-11-26T10:00:00Z");
    expect(computeSyncWindow(t, now).start.toISOString()).toBe("2026-11-26T08:00:00.000Z");
  });
});

describe("shouldAnalyze", () => {
  it("rejects non-ANSWER", () => expect(shouldAnalyze(call({ disposition: "CANCEL" }), s)).toBe(false));
  it("respects min seconds", () => {
    expect(shouldAnalyze(call({ billsec: 29 }), s)).toBe(false);
    expect(shouldAnalyze(call({ billsec: 30 }), s)).toBe(true);
  });
  it("respects directions", () => {
    expect(shouldAnalyze(call({ direction: "out", billsec: 120 }), s)).toBe(false);
    expect(shouldAnalyze(call({ direction: "out", billsec: 120 }), { ...s, analyzeDirections: ["in", "out"] })).toBe(true);
  });
});

describe("syncLines", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getCallsSettings).mockResolvedValue({ lines: ["701"], ...s, autoPoll: true });
  });
  it("does not advance cursor when a slice fails", async () => {
    vi.mocked(getSyncState).mockResolvedValue(null);
    vi.mocked(listCallsForLine).mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("boom"));
    await expect(syncLines(new Date("2026-11-26T12:00:00Z"), async () => {})).rejects.toThrow("boom");
    expect(setSyncState).not.toHaveBeenCalled();
  });
  it("slices a 30-day window into slices shorter than 24h", async () => {
    vi.mocked(getSyncState).mockResolvedValue(null);
    vi.mocked(listCallsForLine).mockResolvedValue([]);
    await syncLines(new Date("2026-11-26T12:00:00Z"), async () => {});
    const calls = vi.mocked(listCallsForLine).mock.calls;
    expect(calls).toHaveLength(60);
    for (const [, a, b] of calls) expect(b.getTime() - a.getTime()).toBeLessThan(24 * 3600_000);
  });
  it("retries a slice after a transient BinotelError", async () => {
    vi.mocked(getSyncState).mockResolvedValue(new Date("2026-11-26T11:00:00Z"));
    vi.mocked(listCallsForLine).mockRejectedValueOnce(new BinotelError("x", "106")).mockResolvedValue([]);
    const r = await syncLines(new Date("2026-11-26T12:00:00Z"), async () => {});
    expect(r[0].fetched).toBe(0);
    expect(setSyncState).toHaveBeenCalled();
  });
  it("counts inserted/queued and sets cursor to now", async () => {
    const now = new Date("2026-11-26T12:00:00Z");
    vi.mocked(getSyncState).mockResolvedValue(new Date("2026-11-26T10:00:00Z"));
    vi.mocked(listCallsForLine).mockResolvedValue([call({ generalCallId: "a" }), call({ generalCallId: "b", billsec: 5 })]);
    vi.mocked(upsertCall).mockResolvedValue(true);
    const r = await syncLines(now);
    expect(r).toEqual([{ line: "701", fetched: 2, inserted: 2, queued: 1 }]);
    expect(upsertCall).toHaveBeenCalledWith(expect.objectContaining({ generalCallId: "b" }), "skipped", "коротший за мінімум");
    expect(setSyncState).toHaveBeenCalledWith("701", now);
  });
});

describe("importRange", () => {
  it("imports only the given window and never moves the sync cursor", async () => {
    vi.clearAllMocks();
    vi.mocked(getCallsSettings).mockResolvedValue({ lines: ["701"], ...s, autoPoll: false });
    vi.mocked(listCallsForLine).mockReset().mockResolvedValue([call()]);
    vi.mocked(upsertCall).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const from = new Date("2026-12-01T00:00:00Z");
    const to = new Date("2026-12-02T00:00:00Z");
    expect(await importRange(from, to, async () => {})).toEqual({ inserted: 1 });
    const windows = vi.mocked(listCallsForLine).mock.calls;
    expect(windows).toHaveLength(2);
    expect(windows[0][1]).toEqual(from);
    expect(windows[1][2]).toEqual(to);
    expect(setSyncState).not.toHaveBeenCalled();
  });
  describe("with stored history", () => {
    const day = (d: string) => new Date(`2026-12-${d}T00:00:00Z`);
    beforeEach(() => {
      vi.clearAllMocks();
      vi.mocked(getCallsSettings).mockResolvedValue({ lines: ["701"], ...s, autoPoll: false });
      vi.mocked(listCallsForLine).mockReset().mockResolvedValue([]);
      vi.mocked(getSyncState).mockResolvedValue(new Date("2026-12-20T12:00:00Z"));
      vi.mocked(getOldestCallStart).mockResolvedValue(day("05"));
    });
    it("does not ask Binotel for days regular sync already covered", async () => {
      await importRange(day("10"), day("11"), async () => {});
      expect(listCallsForLine).not.toHaveBeenCalled();
    });
    it("asks only for the part after the cursor, with a 2 h overlap", async () => {
      await importRange(day("20"), day("21"), async () => {});
      expect(vi.mocked(listCallsForLine).mock.calls[0][1]).toEqual(new Date("2026-12-20T10:00:00Z"));
    });
    it("fetches days older than the stored history", async () => {
      await importRange(day("04"), day("05"), async () => {});
      expect(listCallsForLine).toHaveBeenCalledTimes(2);
    });
  });
});
