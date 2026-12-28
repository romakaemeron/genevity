/**
 * ТЗ #25 — run only after the clinic approves the drafted copy: makes the 20 pages
 * indexable (they then enter the sitemap) and sets the reviewing doctor and date.
 * Run: npx tsx scripts/tz25/publish.ts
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
const { pages } = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../data/services-tz25.json"), "utf-8"),
) as { pages: { slug: string; category: string; reviewer: string }[] };

sql.begin(async (tx) => {
  for (const p of pages) {
    const res = await tx`
      UPDATE services SET
        seo_noindex = false,
        reviewer_doctor_id = (SELECT id FROM doctors WHERE slug = ${p.reviewer} AND is_published = true),
        last_reviewed_at = now(), updated_at = now()
      WHERE slug = ${p.slug}
        AND category_id = (SELECT id FROM service_categories WHERE slug = ${p.category})`;
    if (res.count !== 1) throw new Error(`${p.category}/${p.slug}: matched ${res.count} rows`);
  }
  console.log(`published ${pages.length}`);
}).then(() => sql.end(), async (e) => { console.error(e); await sql.end(); process.exit(1); });
