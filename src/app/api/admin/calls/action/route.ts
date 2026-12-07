import { NextRequest } from "next/server";
import { ZodError } from "zod";
import { requireCallsApiSession } from "@/lib/auth/calls-access";
import { callsActionHandlers, type CallsActionName } from "@/lib/calls/admin-actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// syncNow analyses up to three calls (~60 s each).
export const maxDuration = 300;

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

function isActionName(name: unknown): name is CallsActionName {
  return typeof name === "string" && Object.prototype.hasOwnProperty.call(callsActionHandlers, name);
}

/**
 * The single write entry point of the Дзвінки section: POST { name, input }.
 * Roles admin | callcenter only; `name` must be in the explicit allow-list. The calls functions are
 * not server actions, so no next-action id reaches them; each one re-checks the role itself.
 */
export async function POST(req: NextRequest) {
  // Only JSON: a cross-site HTML form cannot send it without a CORS preflight.
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return json({ error: "Unsupported Media Type" }, 415);
  }
  const auth = await requireCallsApiSession();
  if ("response" in auth) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const name = (body as { name?: unknown } | null)?.name;
  if (!isActionName(name)) return json({ error: "Unknown action" }, 400);
  const input = (body as { input?: unknown }).input ?? {};

  try {
    return json(await callsActionHandlers[name](input));
  } catch (e) {
    if (e instanceof ZodError) return json({ error: "Invalid input" }, 400);
    if (e instanceof Error && e.message === "Forbidden") return json({ error: "Forbidden" }, 403);
    console.error(`[calls] action ${name} failed:`, e instanceof Error ? e.message : "unknown");
    return json({ error: "Internal error" }, 500);
  }
}
