import { NextRequest } from "next/server";
import { requireCallsApiSession } from "@/lib/auth/calls-access";
import { getRecordUrl } from "@/lib/calls/binotel";
import { getCallById } from "@/lib/db/queries/calls";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RANGE_RE = /^bytes=\d*-\d*$/;
/** Time allowed for Binotel's storage to start answering; the body itself may stream longer. */
const UPSTREAM_HEADERS_TIMEOUT_MS = 20_000;
/** Binotel record links are short-lived; reuse one only briefly (seeking fires several range requests). */
const URL_TTL_MS = 2 * 60_000;

const urlCache = new Map<string, { url: string; at: number }>();

async function recordUrl(generalCallId: string, fresh: boolean): Promise<string> {
  const hit = urlCache.get(generalCallId);
  if (!fresh && hit && Date.now() - hit.at < URL_TTL_MS) return hit.url;
  const url = await getRecordUrl(generalCallId);
  urlCache.set(generalCallId, { url, at: Date.now() });
  if (urlCache.size > 200) urlCache.delete(urlCache.keys().next().value!);
  return url;
}

async function fetchUpstream(url: string, range: string | null, clientSignal: AbortSignal): Promise<Response> {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), UPSTREAM_HEADERS_TIMEOUT_MS);
  try {
    return await fetch(url, {
      headers: range ? { Range: range } : {},
      signal: AbortSignal.any([clientSignal, timeout.signal]),
      cache: "no-store",
    });
  } finally {
    clearTimeout(timer);
  }
}

const gone = () =>
  Response.json({ error: "Запис більше недоступний у Binotel" }, { status: 410, headers: { "Cache-Control": "no-store" } });

/**
 * Streams a call recording from Binotel. Recordings are never stored by us (spec §7.8): each request
 * gets a fresh record link and proxies it, forwarding Range so the player can seek.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireCallsApiSession();
  if ("response" in auth) return auth.response;

  const { id } = await params;
  if (!UUID_RE.test(id)) return Response.json({ error: "Not found" }, { status: 404 });
  const call = await getCallById(id);
  if (!call) return Response.json({ error: "Not found" }, { status: 404 });

  const rawRange = req.headers.get("range");
  const range = rawRange && RANGE_RE.test(rawRange) ? rawRange : null;

  let upstream: Response | null = null;
  for (const fresh of [false, true]) {
    let url: string;
    try {
      url = await recordUrl(call.generalCallId, fresh);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "unknown";
      if (msg.includes("not set")) return Response.json({ error: "Binotel не налаштовано" }, { status: 503 });
      // Transport problems are not "gone": Binotel itself did not answer.
      if (msg.startsWith("HTTP ") || msg.includes("request failed")) {
        return Response.json({ error: "Binotel не відповів" }, { status: 502 });
      }
      // Binotel answers an API error (or no link) for records it no longer keeps.
      return gone();
    }
    try {
      upstream = await fetchUpstream(url, range, req.signal);
    } catch {
      return Response.json({ error: "Binotel не відповів" }, { status: 502 });
    }
    // A cached link may have expired: retry once with a fresh one.
    if (upstream.ok || fresh) break;
    await upstream.body?.cancel();
    urlCache.delete(call.generalCallId);
  }
  if (!upstream) return gone();

  if (upstream.status === 404 || upstream.status === 403 || upstream.status === 410) {
    await upstream.body?.cancel();
    return gone();
  }
  if (upstream.status === 416) {
    const headers = new Headers({ "Cache-Control": "no-store" });
    const cr = upstream.headers.get("content-range");
    if (cr) headers.set("Content-Range", cr);
    await upstream.body?.cancel();
    return new Response(null, { status: 416, headers });
  }
  if (!upstream.ok || !upstream.body) {
    await upstream.body?.cancel();
    return Response.json({ error: "Binotel не віддав запис" }, { status: 502 });
  }

  const headers = new Headers({
    "Content-Type": "audio/mpeg",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  });
  for (const h of ["content-range", "content-length", "accept-ranges"]) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  return new Response(upstream.body, { status: upstream.status, headers });
}
