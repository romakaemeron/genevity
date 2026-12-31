import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { mapBinotelCall, normalizeCallDetails, listCallsForLine, BinotelError } from "./binotel";

const fixture = {
  generalCallID: "123", callType: "1", disposition: "ANSWER", startTime: "1795690002",
  billsec: "64", waitsec: "5", externalNumber: "0671234567", isNewCall: "1", whoHungUp: "client",
};

describe("mapBinotelCall", () => {
  it("maps an outgoing call and coerces numbers", () => {
    const c = mapBinotelCall(fixture, "701");
    expect(c.direction).toBe("out");
    expect(c.billsec).toBe(64);
    expect(c.waitsec).toBe(5);
    expect(c.startedAt.getTime()).toBe(1795690002000);
    expect(c.isNewCaller).toBe(true);
    expect(c.line).toBe("701");
    expect(c.generalCallId).toBe("123");
    expect(c.whoHungUp).toBe("client");
  });
  it("maps callType 0 to in and empty whoHungUp to null", () => {
    const c = mapBinotelCall({ ...fixture, callType: "0", whoHungUp: "", isNewCall: "0" }, "701");
    expect(c.direction).toBe("in");
    expect(c.whoHungUp).toBeNull();
    expect(c.isNewCaller).toBe(false);
  });
});

describe("normalizeCallDetails", () => {
  it("handles object map and array", () => {
    expect(normalizeCallDetails({ a: { x: 1 }, b: { x: 2 } })).toHaveLength(2);
    expect(normalizeCallDetails([{ x: 1 }])).toHaveLength(1);
    expect(normalizeCallDetails(undefined)).toEqual([]);
  });
});

describe("listCallsForLine", () => {
  beforeEach(() => { process.env.BINOTEL_API_KEY = "k"; process.env.BINOTEL_API_SECRET = "s"; });
  afterEach(() => vi.unstubAllGlobals());
  it("retries 3 times then throws BinotelError", async () => {
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ status: "error", code: "104" }) }));
    vi.stubGlobal("fetch", f);
    const sleep = vi.fn(async () => {});
    await expect(listCallsForLine("701", new Date(0), new Date(1000), sleep)).rejects.toBeInstanceOf(BinotelError);
    expect(f).toHaveBeenCalledTimes(3);
  });
  it("returns mapped calls on success", async () => {
    const f = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ status: "success", callDetails: { "1": fixture } }) }));
    vi.stubGlobal("fetch", f);
    const r = await listCallsForLine("701", new Date(0), new Date(1000), async () => {});
    expect(r).toHaveLength(1);
    expect(r[0].line).toBe("701");
  });
});

describe("retryAfterMs", () => {
  it("reads the wait Binotel asks for, capped at 30 s", async () => {
    const { retryAfterMs } = await import("./binotel");
    expect(retryAfterMs("Requests are too frequent. You can do this request after 9 sec.")).toBe(10_000);
    expect(retryAfterMs("... after 600 sec")).toBe(30_000);
    expect(retryAfterMs(undefined)).toBe(0);
  });
});
