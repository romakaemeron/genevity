import { describe, it, expect, vi, beforeEach } from "vitest";

const sqlMock = vi.fn();
vi.mock("@/lib/db/client", () => ({ sql: (...a: unknown[]) => sqlMock(...a) }));
import { getCallsSettings } from "./settings";

describe("getCallsSettings", () => {
  beforeEach(() => {
    sqlMock.mockReset();
    process.env.BINOTEL_LINES = "701";
    delete process.env.CALL_MIN_SECONDS;
  });
  it("falls back to env defaults when no row", async () => {
    sqlMock.mockResolvedValue([]);
    expect(await getCallsSettings()).toEqual({
      lines: ["701"], minSeconds: 30, analyzeDirections: ["in"], autoPoll: true,
    });
  });
  it("maps the stored row", async () => {
    sqlMock.mockResolvedValue([{ lines: ["702"], min_seconds: 45, analyze_directions: ["in", "out"], auto_poll: false }]);
    expect(await getCallsSettings()).toEqual({
      lines: ["702"], minSeconds: 45, analyzeDirections: ["in", "out"], autoPoll: false,
    });
  });
});

describe("callsSettingsSchema", () => {
  beforeEach(() => { process.env.BINOTEL_LINES = "701, 702"; });
  const ok = { lines: ["701"], minSeconds: 30, analyzeDirections: ["in"], autoPoll: true };
  it("rejects lines that are not in BINOTEL_LINES", async () => {
    const { callsSettingsSchema } = await import("./settings");
    const r = callsSettingsSchema.safeParse({ ...ok, lines: ["701", "999"] });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toContain("999");
  });
  it("rejects every line when BINOTEL_LINES is empty", async () => {
    process.env.BINOTEL_LINES = "";
    const { callsSettingsSchema } = await import("./settings");
    expect(callsSettingsSchema.safeParse(ok).success).toBe(false);
  });
  it("accepts valid settings and trims lines", async () => {
    const { callsSettingsSchema } = await import("./settings");
    expect(callsSettingsSchema.parse({ ...ok, lines: [" 701 ", "702"] }).lines).toEqual(["701", "702"]);
  });
  it.each([
    [{ lines: [] }],
    [{ lines: ["70a"] }],
    [{ lines: [""] }],
    [{ minSeconds: -1 }],
    [{ minSeconds: 601 }],
    [{ minSeconds: 1.5 }],
    [{ analyzeDirections: [] }],
    [{ analyzeDirections: ["sideways"] }],
    [{ autoPoll: "yes" }],
  ])("rejects %j", async (patch) => {
    const { callsSettingsSchema } = await import("./settings");
    expect(callsSettingsSchema.safeParse({ ...ok, ...patch }).success).toBe(false);
  });
  it("dedupes directions and drops unknown keys such as retention", async () => {
    const { callsSettingsSchema } = await import("./settings");
    const r = callsSettingsSchema.parse({ ...ok, analyzeDirections: ["in", "out", "in"], audioRetentionDays: 90 });
    expect(r.analyzeDirections).toEqual(["in", "out"]);
    expect(r).not.toHaveProperty("audioRetentionDays");
  });
});

describe("saveCallsSettings", () => {
  beforeEach(() => { sqlMock.mockReset(); process.env.BINOTEL_LINES = "701"; });
  it("refuses invalid settings without touching the DB", async () => {
    const { saveCallsSettings } = await import("./settings");
    await expect(saveCallsSettings({ lines: [], minSeconds: 30, analyzeDirections: ["in"], autoPoll: true }, "x")).rejects.toThrow();
    expect(sqlMock).not.toHaveBeenCalled();
  });
  it("writes valid settings", async () => {
    sqlMock.mockResolvedValue([]);
    const { saveCallsSettings } = await import("./settings");
    await saveCallsSettings({ lines: ["701"], minSeconds: 30, analyzeDirections: ["in"], autoPoll: true }, "x");
    expect(sqlMock).toHaveBeenCalledTimes(1);
  });
});
