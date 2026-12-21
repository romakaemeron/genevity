/**
 * ТЗ #21 — clinic approved the drafted copy (2026-12-21): make the 23 pages
 * indexable (clears seo_noindex; they then enter the sitemap).
 * Run: npx tsx scripts/tz21/publish.ts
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
const slugs = fs.readdirSync(path.resolve(__dirname, "../data/tz21")).map((f) => f.replace(/\.json$/, ""));

(async () => {
  const res = await sql`
    UPDATE services SET seo_noindex = false, updated_at = now()
    WHERE slug IN ${sql(slugs)} AND seo_noindex = true`;
  console.log(`published ${res.count} of ${slugs.length}`);
  await sql.end();
})();
