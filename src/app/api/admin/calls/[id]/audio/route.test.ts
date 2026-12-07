import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const auth = vi.hoisted(() => ({ requireCallsApiSession: vi.fn() }));
vi.mock("@/lib/auth/calls-access", () => auth);
const bin = vi.hoisted(() => ({ getRecordUrl: vi.fn() }));
vi.mock("@/lib/calls/binotel", () => bin);
const q = vi.hoisted(() => ({ getCallById: vi.fn() }));
vi.mock("@/lib/db/queries/calls", () => q);

import { GET } from "./route";

const ID = "22222222-2222-4222-8222-222222222222";
const ok = { session: { userId: "u", email: "e", name: "n", role: "callcenter" } };
const req = (headers: Record<string, string> = {}) =>
  new NextRequest(`https://genevity.com.ua/api/admin/calls/${ID}/audio`, { headers });
const ctx = (id = ID) => ({ params: Promise.resolve({ id }) });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.clearAllMocks();
  auth.requireCallsApiSession.mockResolvedValue(ok);
  q.getCallById.mockResolvedValue({ id: ID, generalCallId: `g-${Math.random()}` });
  bin.getRecordUrl.mockResolvedValue("https://records.binotel.example/x.mp3");
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

describe("GET /api/admin/calls/[id]/audio", () => {
  it("returns the guard's 403 for other roles without touching Binotel", async () => {
    auth.requireCallsApiSession.mockResolvedValue({ response: Response.json({ error: "Forbidden" }, { status: 403 }) });
    expect((await GET(req(), ctx())).status).toBe(403);
    expect(bin.getRecordUrl).not.toHaveBeenCalled();
  });

  it("404s on a malformed id or unknown call", async () => {
    expect((await GET(req(), ctx("nope"))).status).toBe(404);
    q.getCallById.mockResolvedValue(null);
    expect((await GET(req(), ctx())).status).toBe(404);
  });

  it("streams audio and forwards Range and the upstream range headers", async () => {
    fetchMock.mockResolvedValue(new Response("abc", {
      status: 206,
      headers: { "content-range": "bytes 0-2/100", "content-length": "3", "accept-ranges": "bytes" },
    }));
    const res = await GET(req({ range: "bytes=0-2" }), ctx());
    expect(res.status).toBe(206);
    expect(res.headers.get("content-type")).toBe("audio/mpeg");
    expect(res.headers.get("content-range")).toBe("bytes 0-2/100");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.text()).toBe("abc");
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ Range: "bytes=0-2" });
  });

  it("drops a malformed Range header", async () => {
    fetchMock.mockResolvedValue(new Response("abc", { status: 200 }));
    await GET(req({ range: "bytes=0-2, 5-6" }), ctx());
    expect(fetchMock.mock.calls[0][1].headers).toEqual({});
  });

  it("410 when Binotel no longer has the record", async () => {
    bin.getRecordUrl.mockRejectedValue(new Error("Binotel stats/call-record error"));
    expect((await GET(req(), ctx())).status).toBe(410);
  });

  it("410 when the storage link answers 404 even with a fresh link", async () => {
    fetchMock.mockImplementation(async () => new Response("", { status: 404 }));
    expect((await GET(req(), ctx())).status).toBe(410);
  });

  it("502 when Binotel itself is unreachable", async () => {
    bin.getRecordUrl.mockRejectedValue(new Error("Binotel stats/call-record request failed: ECONNRESET"));
    expect((await GET(req(), ctx())).status).toBe(502);
  });
});
