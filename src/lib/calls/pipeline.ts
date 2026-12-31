import { getRecordUrl } from "./binotel";
import { transcribeAudio, type Transcription } from "./transcribe";
import { analyzeTranscript } from "./analyze";
import { loadClinicFacts } from "./clinic-facts";
import { loadCriteria, weightsForType } from "./criteria";
import { computeScore, UNGRADED_TYPES } from "./scoring";
import { resolveOperator } from "./attribution";
import { notifyRedFlag } from "./notify";
import {
  claimNextCall, failCall, finishCall, getTranscript, loadAttributionContext, saveAnalysis, saveTranscript,
  returnCallToQueue, setCallStatus, skipCall, type CallRow,
} from "@/lib/db/queries/calls";

/** Analysis usually takes 25-55 s, but 1.5-6.5 min calls have exceeded 80 s (batch import 2026-12-07). */
const ANALYSIS_TIMEOUT_MS = 150_000;
/** Do not start another call with less than this before the deadline: transcription + a worst-case analysis. */
const MIN_MARGIN_MS = 200_000;

/** OpenAI / ElevenLabs balance or quota is used up: every further call would fail the same way. */
export function isOutOfCredits(message: string): boolean {
  return /no credits remaining|insufficient_quota|exceeded your current quota|quota_exceeded|exceeds your quota/i.test(message);
}

/** Recordings are not copied anywhere: the mp3 goes from Binotel into memory and straight to transcription. */
async function downloadRecord(call: CallRow): Promise<ArrayBuffer> {
  let url: string;
  try {
    url = await getRecordUrl(call.generalCallId);
  } catch (e) {
    throw new Error(`Binotel не віддав запис: ${e instanceof Error ? e.message : "unknown"}`);
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Binotel не віддав запис: HTTP ${res.status}`);
  return res.arrayBuffer();
}

export async function processCall(call: CallRow): Promise<"done" | "skipped" | "failed" | "blocked"> {
  try {
    let transcript: Transcription | null = await getTranscript(call.id);
    if (!transcript) {
      const audio = await downloadRecord(call);
      transcript = await transcribeAudio(audio, `${call.generalCallId}.mp3`);
      await saveTranscript(call.id, transcript);
    }
    if (transcript.segments.length === 0) {
      await skipCall(call.id, "порожній запис");
      return "skipped";
    }

    await setCallStatus(call.id, "analyzing");
    const [facts, criteria, ctx] = await Promise.all([loadClinicFacts(), loadCriteria(), loadAttributionContext()]);
    const analysis = await analyzeTranscript(
      {
        segments: transcript.segments,
        facts,
        criteria,
        meta: { direction: call.direction, startedAt: call.startedAt, billsec: call.billsec, isNewCaller: call.isNewCaller },
      },
      { abortSignal: AbortSignal.timeout(ANALYSIS_TIMEOUT_MS) },
    );
    const a = analysis.result;
    const { isFirst } = await saveAnalysis(call.id, {
      result: a, model: analysis.model, promptVersion: analysis.promptVersion,
      usage: analysis.usage, costUsd: analysis.costUsd,
    });

    const redFlag = a.redFlags.length > 0;
    const graded = a.graded && !UNGRADED_TYPES.has(a.callType);
    const score = graded ? computeScore(a.criteria, weightsForType(criteria, a.callType), redFlag) : null;
    const res = resolveOperator({
      manualOperatorId: call.manualOperator ? call.operatorId : null,
      line: call.line,
      at: call.startedAt,
      heardName: a.heardOperatorName,
      speakerIsAdmin: a.speakerIsAdmin,
      ...ctx,
    });

    await finishCall(call.id, {
      operatorId: call.manualOperator ? call.operatorId : res.operatorId,
      attributionMethod: res.method,
      needsReview: res.needsReview,
      reviewReason: res.reviewReason,
      callType: a.callType,
      graded,
      missedIntroBy: res.missedIntroBy,
      outcome: a.outcome,
      score,
      introducedName: a.introducedName,
      heardName: a.heardOperatorName,
      redFlag,
      verdict: a.verdict,
    });

    if (redFlag && isFirst) {
      try {
        await notifyRedFlag(call.id);
      } catch (e) {
        console.error("[calls] red-flag notify failed", e instanceof Error ? e.message : "unknown");
      }
    }
    return "done";
  } catch (e) {
    const cause = e instanceof Error && e.cause instanceof Error ? ` (${e.cause.message})` : "";
    const msg = (e instanceof Error ? e.message : "unknown error") + cause;
    console.error(`[calls] processing failed for ${call.id}:`, msg);
    const blocked = isOutOfCredits(msg);
    try {
      await (blocked ? returnCallToQueue(call.id, msg) : failCall(call.id, msg));
    } catch (e2) {
      console.error("[calls] failCall failed", e2 instanceof Error ? e2.message : "unknown");
    }
    return blocked ? "blocked" : "failed";
  }
}

/** Processes queued calls one by one; stops when `limit` is reached, the deadline is near or AI credits ran out (`blocked`). */
export async function processQueue(
  limit: number, deadlineMs: number,
): Promise<{ processed: number; failed: number; blocked?: true }> {
  let processed = 0;
  let failed = 0;
  const failedIds: string[] = [];
  while (processed + failed < limit) {
    if (deadlineMs - Date.now() < MIN_MARGIN_MS) break;
    // A call that just failed goes back to the queue; do not burn its remaining attempts in the same run.
    const call = await claimNextCall(failedIds);
    if (!call) break;
    const r = await processCall(call);
    if (r === "blocked") return { processed, failed, blocked: true };
    if (r === "failed") {
      failed++;
      failedIds.push(call.id);
    } else {
      processed++;
    }
  }
  return { processed, failed };
}
