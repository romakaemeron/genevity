/**
 * Manual batch import of call recordings (until the live Binotel cron runs in production).
 *
 * Layout: <folder>/<operator>/<YYYY-MM-DD>_<HH-mm>_<phone>_incoming.mp3 — the subfolder names the operator
 * who took the call (the clinic sorted them), time is Europe/Kyiv.
 *
 * Each file is matched to the call already synced from Binotel (same phone, ±3 min, incoming). The folder's
 * operator is set as a manual attribution, the local mp3 is transcribed (no Binotel download needed) and the
 * normal analysis runs. Calls shorter than the min-seconds setting are analysed too: the clinic chose them.
 * Audio is never stored. Red-flag Telegram pings are off unless --notify (these are old calls).
 *
 * Run: npx tsx scripts/calls-import-batch.ts <folder> [--notify] [--dry-run] [--reanalyze]
 */
import * as fs from "fs";
import * as path from "path";

fs.readFileSync(path.resolve(__dirname, "../.env.local"), "utf-8")
  .split("\n")
  .forEach((l) => {
    const [k, ...v] = l.split("=");
    if (k && v.length && !process.env[k.trim()])
      process.env[k.trim()] = v.join("=").trim();
  });

const args = process.argv.slice(2);
const folder = args.find((a) => !a.startsWith("--"));
const notify = args.includes("--notify");
const dryRun = args.includes("--dry-run");
const reanalyze = args.includes("--reanalyze");
if (!folder)
  throw new Error(
    "Usage: npx tsx scripts/calls-import-batch.ts <folder> [--notify] [--dry-run] [--reanalyze]",
  );
if (!notify) delete process.env.TELEGRAM_BOT_TOKEN; // sendTelegram soft-skips when unconfigured

/** Folder name (any spelling) → canonical operator name and greeting aliases. */
const KNOWN: Record<string, { name: string; aliases: string[] }> = {
  ирина: {
    name: "Ірина",
    aliases: ["Ирина", "Іра", "Ира", "Іринка", "Иришка"],
  },
  софия: { name: "Софія", aliases: ["София", "Софья", "Соня", "Софійка"] },
};
const norm = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[іїы]/g, "и")
    .replace(/є/g, "е")
    .replace(/ё/g, "е");

const FILE_RE =
  /^(\d{4}-\d\d-\d\d)_(\d\d)-(\d\d)_(\d+)_(incoming|outgoing)\.mp3$/i;

async function main() {
  const { sql } = await import("../src/lib/db/client");
  const { transcribeAudio } = await import("../src/lib/calls/transcribe");
  const { processCall } = await import("../src/lib/calls/pipeline");
  const { getCallById, getTranscript, saveTranscript } =
    await import("../src/lib/db/queries/calls");

  const ops = await sql`SELECT id, name, aliases FROM call_operators`;
  async function operatorFor(dir: string): Promise<string> {
    const known = KNOWN[norm(dir)];
    const name = known?.name ?? dir;
    const hit = ops.find((o) =>
      [o.name as string, ...((o.aliases as string[]) ?? [])].some(
        (n) => norm(n) === norm(name) || norm(n) === norm(dir),
      ),
    );
    if (hit) return hit.id as string;
    if (dryRun) return `(new ${name})`;
    const [row] =
      await sql`INSERT INTO call_operators (name, aliases, role) VALUES (${name}, ${known?.aliases ?? []}, 'admin') RETURNING id, name, aliases`;
    ops.push(row);
    console.log(`+ operator ${name}`);
    return row.id as string;
  }

  const results: string[] = [];
  for (const dir of fs
    .readdirSync(folder!)
    .filter((d) => fs.statSync(path.join(folder!, d)).isDirectory())) {
    const operatorId = await operatorFor(dir);
    for (const file of fs.readdirSync(path.join(folder!, dir)).sort()) {
      const m = file.match(FILE_RE);
      if (!m) {
        results.push(`? ${dir}/${file}: unrecognised name`);
        continue;
      }
      const local = `${m[1]} ${m[2]}:${m[3]}`;
      const direction = m[5].toLowerCase() === "incoming" ? "in" : "out";
      const tail = m[4].slice(-9);
      const rows = await sql`
        SELECT id, status FROM calls
        WHERE direction = ${direction} AND right(external_number, 9) = ${tail}
          AND started_at BETWEEN (${local}::timestamp AT TIME ZONE 'Europe/Kyiv') - interval '3 min'
                             AND (${local}::timestamp AT TIME ZONE 'Europe/Kyiv') + interval '3 min'
        ORDER BY abs(extract(epoch FROM started_at - (${local}::timestamp AT TIME ZONE 'Europe/Kyiv')))`;
      if (rows.length === 0) {
        results.push(
          `✗ ${dir}/${file}: no synced call (run the Binotel sync first)`,
        );
        continue;
      }
      const callId = rows[0].id as string;
      if (rows[0].status === "done" && !reanalyze) {
        results.push(`= ${dir}/${file}: already done`);
        continue;
      }
      if (dryRun) {
        results.push(`· ${dir}/${file} → ${callId} (${rows[0].status})`);
        continue;
      }

      try {
        await sql`UPDATE calls SET operator_id = ${operatorId}, manual_operator = true, status = 'transcribing',
                  attempts = attempts + 1, error = NULL, updated_at = now() WHERE id = ${callId}`;
        if (!(await getTranscript(callId))) {
          const audio = fs.readFileSync(path.join(folder!, dir, file)); // in memory only
          const t = await transcribeAudio(
            new Blob([audio], { type: "audio/mpeg" }),
            file,
          );
          await saveTranscript(callId, t);
        }
        const call = (await getCallById(callId))!;
        const outcome = await processCall(call);
        const [r] =
          await sql`SELECT score, call_type, outcome, red_flag, heard_name, error FROM calls WHERE id = ${callId}`;
        results.push(
          `${outcome === "done" ? "✓" : "!"} ${dir}/${file}: ${outcome} type=${r.call_type ?? "-"} score=${r.score ?? "-"} outcome=${r.outcome ?? "-"} heard=${r.heard_name ?? "-"}${r.red_flag ? " RED FLAG" : ""}${r.error ? ` error=${r.error}` : ""}`,
        );
      } catch (e) {
        // processCall handles its own errors; this covers the local transcription step.
        const msg = e instanceof Error ? e.message : "unknown";
        await sql`UPDATE calls SET status = CASE WHEN attempts < 3 THEN 'queued' ELSE 'failed' END,
                    error = ${msg.slice(0, 500)}, updated_at = now() WHERE id = ${callId}`;
        results.push(`! ${dir}/${file}: failed (${msg})`);
      }
      console.log(results[results.length - 1]);
    }
  }
  console.log("\n" + results.join("\n"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
