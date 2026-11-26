import { afterEach, describe, expect, it, vi } from "vitest";
import { getCallsConfig, isAutoPollEnabled } from "./config";

afterEach(() => vi.unstubAllEnvs());

describe("getCallsConfig", () => {
  it("parses BINOTEL_LINES as a trimmed list", () => {
    vi.stubEnv("BINOTEL_LINES", "701, 702");
    expect(getCallsConfig().lines).toEqual(["701", "702"]);
  });
  it("defaults minSeconds to 30", () => {
    vi.stubEnv("CALL_MIN_SECONDS", "");
    expect(getCallsConfig().minSeconds).toBe(30);
  });
  it("defaults retentionDays to 90", () => {
    vi.stubEnv("CALL_AUDIO_RETENTION_DAYS", "");
    expect(getCallsConfig().retentionDays).toBe(90);
  });
  it("reads overrides", () => {
    vi.stubEnv("CALL_MIN_SECONDS", "45");
    vi.stubEnv("CALL_AUDIO_RETENTION_DAYS", "30");
    const c = getCallsConfig();
    expect([c.minSeconds, c.retentionDays]).toEqual([45, 30]);
  });
});

describe("isAutoPollEnabled", () => {
  it("true only in production", () => {
    vi.stubEnv("VERCEL_ENV", "production");
    expect(isAutoPollEnabled()).toBe(true);
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(isAutoPollEnabled()).toBe(false);
    vi.stubEnv("VERCEL_ENV", "");
    expect(isAutoPollEnabled()).toBe(false);
  });
});
