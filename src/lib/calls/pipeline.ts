import { put, get } from "@vercel/blob";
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
  setBlobPathname, setCallStatus, skipCall, type CallRow,
} from "@/lib/db/queries/calls";

/** Analysis takes 25-55 s; leave room before the function limit. */
const ANALYSIS_TIMEOUT_MS = 80_000;
/** Do not start another call with less than this before the deadline. */
const MIN_MARGIN_MS = 90_000;

async function downloadAndStoreAudio(call: CallRow): Promise<ArrayBuffer> {
  const url = await getRecordUrl(call.generalCallId);
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Record download failed: HTTP ${res.status}`);
  const audio = await res.arrayBuffer();
  const stored = await put(`calls/${call.generalCallId}.mp3`, audio, {
    access: "private",
    contentType: "audio/mpeg",
    addRandomSuffix: false,
    allowOverwrite: true,
  });
  await setBlobPathname(call.id, stored.pathname);
  return audio;
}

async function readStoredAudio(call: CallRow): Promise<ArrayBuffer> {
  if (call.audioDeletedAt || !call.blobPathname) throw new Error("Audio no longer available and no transcript");
  const blob = await get(call.blobPathname, { access: "private" });
  if (!blob || blob.statusCode !== 200) throw new Error("Stored audio not found");
  return new Response(blob.stream).arrayBuffer();
}

export async function processCall(call: CallRow): Promise<"done" | "skipped" | "failed"> {
  try {
    let audio: ArrayBuffer | null = null;
    if (!call.blobPathname) audio = await downloadAndStoreAudio(call);

    let transcript: Transcription | null = await getTranscript(call.id);
    if (!transcript) {
      audio ??= await readStoredAudio(call);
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
    const msg = e instanceof Error ? e.message : "unknown error";
    console.error(`[calls] processing failed for ${call.id}:`, msg);
    try {
      await failCall(call.id, msg);
    } catch (e2) {
      console.error("[calls] failCall failed", e2 instanceof Error ? e2.message : "unknown");
    }
    return "failed";
  }
}

/** Processes queued calls one by one; stops when `limit` is reached or the deadline is near. */
export async function processQueue(limit: number, deadlineMs: number): Promise<{ processed: number; failed: number }> {
  let processed = 0;
  let failed = 0;
  const failedIds: string[] = [];
  while (processed + failed < limit) {
    if (deadlineMs - Date.now() < MIN_MARGIN_MS) break;
    // A call that just failed goes back to the queue; do not burn its remaining attempts in the same run.
    const call = await claimNextCall(failedIds);
    if (!call) break;
    const r = await processCall(call);
    if (r === "failed") {
      failed++;
      failedIds.push(call.id);
    } else {
      processed++;
    }
  }
  return { processed, failed };
}
