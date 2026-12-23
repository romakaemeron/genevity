/**
 * Site-wide promo pop-ups table.
 * Run: npx tsx scripts/run-migration-035.ts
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
    path.resolve(__dirname, "migrations/035_site_popups.sql"), "utf-8");
  await sql.unsafe(migration);
  console.log("✓ Migration 035 applied: site_popups");

  const tables = await sql`
    SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND (table_name = 'site_popups')
    ORDER BY table_name`;
  for (const t of tables) console.log(`  ${t.table_name}`);
  console.log(`  total: ${tables.length}`);
  await sql.end();
}

run().catch((e) => { console.error(e); process.exit(1); });
