import { describe, it, expect, vi, beforeEach } from "vitest";

const sqlMock = vi.fn();
vi.mock("@/lib/db/client", () => ({ sql: (...a: unknown[]) => sqlMock(...a) }));
import { getCallsSettings } from "./settings";

describe("getCallsSettings", () => {
  beforeEach(() => {
    sqlMock.mockReset();
    process.env.BINOTEL_LINES = "701";
    delete process.env.CALL_MIN_SECONDS;
    delete process.env.CALL_AUDIO_RETENTION_DAYS;
  });
  it("falls back to env defaults when no row", async () => {
    sqlMock.mockResolvedValue([]);
    expect(await getCallsSettings()).toEqual({
      lines: ["701"], minSeconds: 30, analyzeDirections: ["in"], autoPoll: true, audioRetentionDays: 90,
    });
  });
  it("maps the stored row", async () => {
    sqlMock.mockResolvedValue([{ lines: ["702"], min_seconds: 45, analyze_directions: ["in", "out"], auto_poll: false, audio_retention_days: 30 }]);
    expect(await getCallsSettings()).toEqual({
      lines: ["702"], minSeconds: 45, analyzeDirections: ["in", "out"], autoPoll: false, audioRetentionDays: 30,
    });
  });
});
