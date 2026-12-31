import type { BinotelCall } from "./types";

const BASE = "https://api.binotel.com/api/4.0";
const MIN_SPACING_MS = 1000;
const TRIES = 3;

export class BinotelError extends Error {
  constructor(message: string, public code?: string) {
    super(message);
    this.name = "BinotelError";
  }
}

/** Error 106 says how long to wait: "Requests are too frequent. You can do this request after 9 sec." */
export function retryAfterMs(message: unknown): number {
  const m = typeof message === "string" ? /after (\d+) sec/i.exec(message) : null;
  return m ? Math.min(Number(m[1]) + 1, 30) * 1000 : 0;
}

type Sleeper = (ms: number) => Promise<void>;
const realSleep: Sleeper = (ms) => new Promise((r) => setTimeout(r, ms));

let lastRequestAt = 0;

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function mapBinotelCall(raw: Record<string, unknown>, line: string): BinotelCall {
  const who = raw.whoHungUp;
  return {
    generalCallId: String(raw.generalCallID ?? ""),
    line,
    direction: String(raw.callType) === "1" ? "out" : "in",
    disposition: String(raw.disposition ?? ""),
    startedAt: new Date(num(raw.startTime) * 1000),
    billsec: num(raw.billsec),
    waitsec: num(raw.waitsec),
    externalNumber: String(raw.externalNumber ?? ""),
    isNewCaller: String(raw.isNewCall) === "1",
    whoHungUp: who === undefined || who === null || who === "" ? null : String(who),
  };
}

export function normalizeCallDetails(details: unknown): Record<string, unknown>[] {
  if (Array.isArray(details)) return details as Record<string, unknown>[];
  if (details && typeof details === "object") return Object.values(details) as Record<string, unknown>[];
  return [];
}

async function request(endpoint: string, params: Record<string, unknown>, sleep: Sleeper): Promise<Record<string, unknown>> {
  const key = process.env.BINOTEL_API_KEY;
  const secret = process.env.BINOTEL_API_SECRET;
  if (!key || !secret) throw new BinotelError("BINOTEL_API_KEY / BINOTEL_API_SECRET not set");

  let lastErr: BinotelError = new BinotelError("unknown");
  let askedToWait = 0;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    if (attempt > 0) await sleep(Math.max(2000 * 2 ** (attempt - 1), askedToWait)); // 2s, 4s, or as long as Binotel asks
    const wait = lastRequestAt + MIN_SPACING_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
    askedToWait = 0;
    try {
      const res = await fetch(`${BASE}/${endpoint}.json`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, secret, ...params }),
      });
      if (!res.ok) {
        lastErr = new BinotelError(`HTTP ${res.status} from ${endpoint}`, String(res.status));
        continue;
      }
      const body = (await res.json()) as Record<string, unknown>;
      if (body.status !== "success") {
        askedToWait = retryAfterMs(body.message);
        lastErr = new BinotelError(`Binotel ${endpoint} error`, body.code === undefined ? undefined : String(body.code));
        continue;
      }
      return body;
    } catch (e) {
      lastErr = new BinotelError(`Binotel ${endpoint} request failed: ${(e as Error).message}`);
    }
  }
  throw lastErr;
}

export async function listCallsForLine(line: string, start: Date, stop: Date, sleep: Sleeper = realSleep): Promise<BinotelCall[]> {
  const body = await request(
    "stats/list-of-calls-by-internal-number-for-period",
    { internalNumber: line, startTime: Math.floor(start.getTime() / 1000), stopTime: Math.floor(stop.getTime() / 1000) },
    sleep,
  );
  return normalizeCallDetails(body.callDetails).map((r) => mapBinotelCall(r, line));
}

export async function getRecordUrl(generalCallId: string, sleep: Sleeper = realSleep): Promise<string> {
  const body = await request("stats/call-record", { generalCallID: generalCallId }, sleep);
  const url = body.url;
  if (typeof url !== "string" || !url) throw new BinotelError("No record url in response");
  return url;
}
