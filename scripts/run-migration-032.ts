/**
 * call_criteria.steps (admin-editable checklist steps; NULL falls back to the code defaults).
 * Run: npx tsx scripts/run-migration-032.ts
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
    path.resolve(__dirname, "migrations/032_call_criteria_steps.sql"), "utf-8");
  await sql.unsafe(migration);
  console.log("✓ Migration 032 applied: call_criteria.steps");

  const cols = await sql`
    SELECT column_name, data_type FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'call_criteria' AND column_name = 'steps'`;
  for (const c of cols) console.log(`  ${c.column_name}: ${c.data_type}`);
  await sql.end();
}

run().catch((e) => { console.error(e); process.exit(1); });
