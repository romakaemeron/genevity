/**
 * call_feedback.analysis_id + unique vote per (call, analysis, target, user).
 * Run: npx tsx scripts/run-migration-033.ts
 */
import postgres from "postgres";
import * as fs from "fs";
import * as path from "path";

const envContent = fs.readFileSync(path.resolve(__dirname, "../.env.local"), "utf-8");
const env: Record<string, string> = {};
envContent.split("\n").forEach((l) => {
  const [k, ...v] = l.split("=");
  if (k && v.length) env[k.trim()] = v.join("=").trim();
});

const sql = postgres(env.DATABASE_URL!);

async function run() {
  const migration = fs.readFileSync(
    path.resolve(__dirname, "migrations/033_call_feedback_analysis.sql"), "utf-8");
  await sql.unsafe(migration);
  console.log("✓ Migration 033 applied: call_feedback.analysis_id");

  const cols = await sql`
    SELECT column_name, data_type FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'call_feedback' AND column_name = 'analysis_id'`;
  for (const c of cols) console.log(`  ${c.column_name}: ${c.data_type}`);
  const idx = await sql`SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'call_feedback' AND indexdef ILIKE '%UNIQUE%'`;
  for (const i of idx) console.log(`  ${i.indexname}: ${i.indexdef}`);
  await sql.end();
}

run().catch((e) => { console.error(e); process.exit(1); });
