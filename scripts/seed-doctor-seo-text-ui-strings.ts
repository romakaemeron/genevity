/**
 * ui_strings for the doctor-page optimisation (consultation price, work
 * history) and the service-page SEO-text block (task 3).
 *
 * Safe to re-run — existing keys are kept, so admin edits survive.
 * Run: npx tsx scripts/seed-doctor-seo-text-ui-strings.ts
 */
import postgres from "postgres";
import * as fs from "fs";
import * as path from "path";

const env: Record<string, string> = {};
fs.readFileSync(path.resolve(__dirname, "../.env.local"), "utf-8").split("\n").forEach((l) => {
  const [k, ...v] = l.split("=");
  if (k && v.length) env[k.trim()] = v.join("=").trim();
});
const sql = postgres(env.DATABASE_URL!);

type L = { uk: string; ru: string; en: string };
const KEYS: Record<string, Record<string, L>> = {
  doctorProfile: {
    consultationFrom: { uk: "Консультація від {price} грн", ru: "Консультация от {price} грн", en: "Consultation from {price} UAH" },
    workHistory: { uk: "Досвід роботи", ru: "Опыт работы", en: "Work experience" },
  },
  seoText: {
    readMore: { uk: "Читати далі", ru: "Читать далее", en: "Read more" },
    collapse: { uk: "Згорнути", ru: "Свернуть", en: "Show less" },
  },
};

async function main() {
  const [row] = await sql`SELECT data FROM ui_strings WHERE id = 1`;
  const tree = typeof row.data === "string" ? JSON.parse(row.data) : row.data;
  let added = 0;
  for (const [ns, keys] of Object.entries(KEYS)) {
    tree[ns] = tree[ns] || {};
    for (const [k, v] of Object.entries(keys)) {
      if (!tree[ns][k]) { tree[ns][k] = v; added++; }
    }
  }
  await sql`UPDATE ui_strings SET data = ${JSON.stringify(tree)}::jsonb WHERE id = 1`;
  console.log(`added ${added} keys`);
  await sql.end();
}
main().catch(async (e) => { console.error(e); await sql.end(); process.exit(1); });
