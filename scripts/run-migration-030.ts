/**
 * Call analytics schema (operators, shifts, calls, transcripts, analyses, criteria, feedback, briefings, sync state).
 * Idempotent (IF NOT EXISTS throughout); prints the created tables for verification.
 * Run: npx tsx scripts/run-migration-030.ts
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
    path.resolve(__dirname, "migrations/030_call_analytics.sql"), "utf-8");
  await sql.unsafe(migration);
  console.log("✓ Migration 030 applied: call_analytics");

  const tables = await sql`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND (table_name = 'calls' OR table_name LIKE 'call\_%')
    ORDER BY table_name`;
  for (const t of tables) console.log(`  ${t.table_name}`);
  console.log(`  total: ${tables.length}`);
  await sql.end();
}

run().catch((e) => { console.error(e); process.exit(1); });
