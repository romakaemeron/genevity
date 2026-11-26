/**
 * Manual smoke test for the call pipeline (no DB writes):
 * one real queued call → Binotel record → ElevenLabs transcript → AI analysis → score.
 * Prints only counts, a short masked transcript excerpt, the verdict and the score.
 * Run: npx tsx scripts/calls-smoke.ts [generalCallId]
 */
import * as fs from "fs";
import * as path from "path";

fs.readFileSync(path.resolve(__dirname, "../.env.local"), "utf-8").split("\n").forEach((l) => {
  const [k, ...v] = l.split("=");
  if (k && v.length && !process.env[k.trim()]) process.env[k.trim()] = v.join("=").trim();
});

const mask = (s: string) => s.replace(/\d[\d\s()-]{4,}\d/g, "•••");

async function main() {
  const { sql } = await import("../src/lib/db/client");
  const { getRecordUrl } = await import("../src/lib/calls/binotel");
  const { transcribeAudio } = await import("../src/lib/calls/transcribe");
  const { loadClinicFacts } = await import("../src/lib/calls/clinic-facts");
  const { DEFAULT_CRITERIA, weightsForType } = await import("../src/lib/calls/criteria");
  const { analyzeTranscript, fmtTime } = await import("../src/lib/calls/analyze");
  const { computeScore } = await import("../src/lib/calls/scoring");

  const wanted = process.argv[2];
  const rows = wanted
    ? await sql`SELECT general_call_id, direction, started_at, billsec, is_new_caller FROM calls WHERE general_call_id = ${wanted}`
    : await sql`SELECT general_call_id, direction, started_at, billsec, is_new_caller FROM calls
                WHERE status = 'queued' AND billsec BETWEEN 60 AND 240 ORDER BY random() LIMIT 1`;
  const call = rows[0];
  if (!call) throw new Error("No queued call found");
  console.log(`call ${call.general_call_id}, billsec ${call.billsec}`);

  const url = await getRecordUrl(String(call.general_call_id));
  const audio = await (await fetch(url)).arrayBuffer(); // kept in memory only
  const t0 = Date.now();
  const tr = await transcribeAudio(audio, `${call.general_call_id}.mp3`);
  const chars = tr.segments.reduce((n, s) => n + s.text.length, 0);
  console.log(`transcript: lang=${tr.language} channels=${tr.channels} segments=${tr.segments.length} chars=${chars} (${Date.now() - t0} ms)`);
  for (const s of tr.segments.slice(0, 3)) console.log(`  [${fmtTime(s.start)}] ${s.speaker}: ${mask(s.text).slice(0, 140)}`);

  const facts = await loadClinicFacts();
  console.log(`clinic facts: ${facts.length} chars`);

  if (!process.env.OPENAI_API_KEY) {
    console.log("analysis: SKIPPED (OPENAI_API_KEY is empty)");
    return;
  }
  const t1 = Date.now();
  const a = await analyzeTranscript({
    segments: tr.segments,
    facts,
    criteria: DEFAULT_CRITERIA, // not loadCriteria(): that seeds the table, and the smoke writes nothing
    meta: { direction: call.direction, startedAt: new Date(call.started_at), billsec: Number(call.billsec), isNewCaller: Boolean(call.is_new_caller) },
  });
  const r = a.result;
  const score = computeScore(r.criteria, weightsForType(DEFAULT_CRITERIA, r.callType), r.redFlags.length > 0);
  console.log(`model=${a.model} prompt=${a.promptVersion} ${Date.now() - t1} ms tokens in=${a.usage.input} (cached ${a.usage.cachedInput}) out=${a.usage.output} cost=$${a.costUsd?.toFixed(4) ?? "?"}`);
  console.log(`type=${r.callType} graded=${r.graded} outcome=${r.outcome} score=${score} operator=${r.operatorSpeaker} name=${r.heardOperatorName ?? "-"} introduced=${r.introducedName} admin=${r.speakerIsAdmin}`);
  console.log(`verdict: ${mask(r.verdict)}`);
  console.log(`patient: ${mask(r.patient.intent)} (${r.patient.readiness})`);
  if (r.turningPoint) {
    const tp = r.turningPoint;
    console.log(`turning point #${tp.at} [${fmtTime(tr.segments[tp.at]?.start ?? 0)}]: «${mask(tp.quote)}»\n  why: ${mask(tp.whyItMattered)}\n  better: ${mask(tp.betterPhrase)}`);
  }
  for (const i of r.improvements) console.log(`improve (${i.impact}): ${mask(i.issue)}\n  → ${mask(i.phrase)}`);
  for (const s of r.strengths) console.log(`strength: ${mask(s)}`);
  for (const o of r.objections) console.log(`objection ${o.category} #${o.patientAt} handled=${o.handled} q=${o.quality}: ${mask(o.betterAnswer)}`);
  for (const m of r.missedRevenue) console.log(`missed ${m.kind}: ${mask(m.detail)} → ${mask(m.suggestion)}`);
  for (const c of r.criteria) console.log(`  ${c.key}: ${c.score ?? "null"} — ${mask(c.comment)}`);
  for (const f of r.facts) console.log(`fact ${f.status}: ${mask(f.claim)} (${mask(f.note)})`);
  for (const f of r.redFlags) console.log(`RED FLAG ${f.kind}: ${mask(f.detail)}`);
}

main().catch((e) => {
  console.error("smoke failed:", (e as Error).message);
  process.exit(1);
});
