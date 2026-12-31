/**
 * Extra fields for the /promotions page.
 * Run: npx tsx scripts/run-migration-036.ts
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
    path.resolve(__dirname, "migrations/036_promotions_page.sql"), "utf-8");
  await sql.unsafe(migration);
  console.log("✓ Migration 036 applied: promotions");

  const cols = await sql`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'promotions'
      AND (column_name LIKE 'chips_%' OR column_name LIKE 'interest_%' OR column_name = 'show_on_home')
    ORDER BY column_name`;
  console.log(`  ${cols.map((c) => c.column_name).join(", ")}`);
  await sql.end();
}

run().catch((e) => { console.error(e); process.exit(1); });
