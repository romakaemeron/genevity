/**
 * ТЗ #21 — new metatags for the two rows that are existing pages
 * (diastasis-correction, labiaplasty). Meta only: their copy, sections and
 * admin edits are untouched (re-running the page seed would discard those).
 * Input: scripts/tz21/meta-existing.json, written by build.mjs.
 *
 * Run: npx tsx scripts/tz21/seed-meta-existing.ts [--dry]
 */
import postgres from "postgres";
import * as fs from "fs";
import * as path from "path";

const env: Record<string, string> = {};
fs.readFileSync(path.resolve(__dirname, "../../.env.local"), "utf-8").split("\n").forEach((l) => {
  const [k, ...v] = l.split("=");
  if (k && v.length) env[k.trim()] = v.join("=").trim();
});
const sql = postgres(env.DATABASE_URL!);
const DRY = process.argv.includes("--dry");

type L = { uk: string; ru: string; en: string };
const rows = JSON.parse(fs.readFileSync(path.resolve(__dirname, "meta-existing.json"), "utf-8")) as
  { slug: string; category: string; seoTitle: L; seoDescription: L }[];

sql.begin(async (tx) => {
  for (const r of rows) {
    const res = await tx`
      UPDATE services s SET
        seo_title_uk = ${r.seoTitle.uk}, seo_title_ru = ${r.seoTitle.ru}, seo_title_en = ${r.seoTitle.en},
        seo_desc_uk = ${r.seoDescription.uk}, seo_desc_ru = ${r.seoDescription.ru}, seo_desc_en = ${r.seoDescription.en},
        updated_at = now()
      FROM service_categories c
      WHERE c.id = s.category_id AND c.slug = ${r.category} AND s.slug = ${r.slug}`;
    if (res.count !== 1) throw new Error(`${r.category}/${r.slug}: matched ${res.count}`);
    console.log(`  ✓ ${r.category}/${r.slug}`);
  }
  if (DRY) throw new Error("--dry: rolled back");
})
  .then(async () => { console.log("done"); await sql.end(); })
  .catch(async (e) => { console.log(e.message); await sql.end(); if (!DRY) process.exit(1); });
