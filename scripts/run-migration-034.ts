/**
 * Doctor consultation price + work history, service SEO-text columns.
 * Run: npx tsx scripts/run-migration-034.ts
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
    path.resolve(__dirname, "migrations/034_doctor_profile_seo_text.sql"), "utf-8");
  await sql.unsafe(migration);
  console.log("✓ Migration 034 applied: doctors.consultation_price/work_history, services.seo_text_*");

  const cols = await sql`
    SELECT table_name, column_name, data_type FROM information_schema.columns
    WHERE table_schema = 'public'
      AND ((table_name = 'doctors' AND column_name IN ('consultation_price', 'work_history'))
        OR (table_name = 'services' AND column_name LIKE 'seo_text%'))
    ORDER BY table_name, column_name`;
  for (const c of cols) console.log(`  ${c.table_name}.${c.column_name}: ${c.data_type}`);
  await sql.end();
}

run().catch((e) => { console.error(e); process.exit(1); });
