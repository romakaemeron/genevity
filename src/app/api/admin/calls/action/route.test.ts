import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Real guard chain (calls-access → admin-actions); only the session, role lookup and DB are mocked.
let currentSession: { userId: string; email: string; name: string; role: string } | null = null;
vi.mock("server-only", () => ({}));
vi.mock("@/app/(admin)/admin/_actions/auth", () => ({ getSession: async () => currentSession }));
vi.mock("@/lib/db/queries/users", () => ({
  getUserAccess: async () => (currentSession ? { role: currentSession.role } : null),
}));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(`REDIRECT:${to}`); } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/db/client", () => ({ sql: vi.fn(async () => []) }));
vi.mock("@/lib/audit", () => ({ logChange: vi.fn(async () => {}) }));
const q = vi.hoisted(() => ({ updateCallOperator: vi.fn(async () => true) }));
vi.mock("@/lib/db/queries/calls", () => q);
const sync = vi.hoisted(() => ({ syncLines: vi.fn(async () => [{ line: "701", fetched: 0, inserted: 0, queued: 0 }]) }));
vi.mock("@/lib/calls/sync", () => sync);
vi.mock("@/lib/calls/pipeline", () => ({ processQueue: vi.fn(async () => ({ processed: 0, failed: 0 })) }));

import { POST, maxDuration } from "./route";

const CALL = "22222222-2222-4222-8222-222222222222";
const OP = "33333333-3333-4333-8333-333333333333";
const as = (role: string | null) => {
  currentSession = role ? { userId: "11111111-1111-4111-8111-111111111111", email: "e@x", name: "N", role } : null;
};
const post = (body: unknown, contentType = "application/json") =>
  POST(new NextRequest("https://genevity.com.ua/api/admin/calls/action", {
    method: "POST", headers: { "content-type": contentType }, body: typeof body === "string" ? body : JSON.stringify(body),
  }));

beforeEach(() => {
  vi.clearAllMocks();
  as("callcenter");
});

describe("POST /api/admin/calls/action", () => {
  it("allows 300 s (syncNow)", () => expect(maxDuration).toBe(300));

  it("callcenter can set a call's operator", async () => {
    const res = await post({ name: "setCallOperator", input: { callId: CALL, operatorId: OP } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(q.updateCallOperator).toHaveBeenCalledWith(CALL, expect.objectContaining({ operatorId: OP, manualOperator: true }));
  });

  it("callcenter can sync", async () => {
    const res = await post({ name: "syncNow", input: {} });
    expect(res.status).toBe(200);
    expect(sync.syncLines).toHaveBeenCalled();
  });

  it.each(["marketing", "support", "frontdesk"])("%s gets 403 and nothing runs", async (role) => {
    as(role);
    const res = await post({ name: "setCallOperator", input: { callId: CALL, operatorId: OP } });
    expect(res.status).toBe(403);
    expect(q.updateCallOperator).not.toHaveBeenCalled();
  });

  it("401 without a session", async () => {
    as(null);
    expect((await post({ name: "syncNow", input: {} })).status).toBe(401);
  });

  it.each(["deleteService", "toString", "__proto__", "constructor", ""])("unknown name %j → 400", async (name) => {
    expect((await post({ name, input: {} })).status).toBe(400);
  });

  it("400 on a malformed body or input shape", async () => {
    expect((await post("not json")).status).toBe(400);
    expect((await post({ name: "setCallOperator", input: { callId: 5 } })).status).toBe(400);
    expect(q.updateCallOperator).not.toHaveBeenCalled();
  });

  it("415 unless the body is JSON (no simple cross-site form posts)", async () => {
    expect((await post({ name: "syncNow", input: {} }, "text/plain")).status).toBe(415);
  });

  it("returns validation failures as 200 { ok: false }", async () => {
    const res = await post({ name: "setCallOperator", input: { callId: "nope", operatorId: OP } });
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(false);
  });
});
