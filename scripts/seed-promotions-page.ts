/**
 * Seeds the /promotions page: its SEO/heading row, its editable labels, and the
 * Stellar M22 2=3 offer copied from the pop-up of the same name.
 *   npx tsx scripts/seed-promotions-page.ts
 * Needs migration 036. Idempotent: whatever already exists is left as it is.
 */
import * as fs from "fs";
import * as path from "path";
import postgres from "postgres";

const env: Record<string, string> = {};
fs.readFileSync(path.resolve(__dirname, "../.env.local"), "utf-8").split("\n").forEach((l) => {
  const [k, ...v] = l.split("=");
  if (k && v.length) env[k.trim()] = v.join("=").trim();
});
const sql = postgres(env.DATABASE_URL!);
const POPUP = "Акція Stellar M22 2=3";

async function main() {
  // Imported here so the page's own fallback copy stays the single source.
  const { PROMOTIONS_COPY: c } = await import("../src/lib/promotions-copy");

  const page = await sql`
    INSERT INTO static_pages (slug, title_uk, title_ru, title_en, h1_uk, h1_ru, h1_en,
      summary_uk, summary_ru, summary_en, seo_title_uk, seo_title_ru, seo_title_en, seo_desc_uk, seo_desc_ru, seo_desc_en)
    SELECT 'promotions', ${c.ua.crumb}, ${c.ru.crumb}, ${c.en.crumb}, ${c.ua.h1}, ${c.ru.h1}, ${c.en.h1},
      ${c.ua.intro}, ${c.ru.intro}, ${c.en.intro}, ${c.ua.seoTitle}, ${c.ru.seoTitle}, ${c.en.seoTitle},
      ${c.ua.seoDescription}, ${c.ru.seoDescription}, ${c.en.seoDescription}
    WHERE NOT EXISTS (SELECT 1 FROM static_pages WHERE slug = 'promotions')
    RETURNING id`;
  console.log(page.length ? "✓ static page" : "↷ static page exists");

  const keys = ["home", "crumb", "until", "book", "details", "empty", "services"] as const;
  const labels = Object.fromEntries(keys.map((k) => [k, { uk: c.ua[k], ru: c.ru[k], en: c.en[k] }]));
  // `data` may hold the tree or the tree as a JSON string; the reader accepts both, and it is
  // written back the way it was. md5 guards against an admin saving texts in between.
  const [row] = await sql`SELECT data, jsonb_typeof(data) AS kind, md5(data::text) AS hash FROM ui_strings WHERE id = 1`;
  const tree = (typeof row.data === "string" ? JSON.parse(row.data) : row.data) as Record<string, unknown>;
  let texts: unknown[] = [];
  if (!tree.promotionsPage) {
    const json = JSON.stringify({ ...tree, promotionsPage: labels });
    texts = row.kind === "string"
      ? await sql`UPDATE ui_strings SET data = to_jsonb(${json}::text) WHERE id = 1 AND md5(data::text) = ${row.hash} RETURNING id`
      : await sql`UPDATE ui_strings SET data = (${json}::text)::jsonb WHERE id = 1 AND md5(data::text) = ${row.hash} RETURNING id`;
    if (!texts.length) throw new Error("ui_strings changed meanwhile, run again");
  }
  console.log(texts.length ? "✓ labels" : "↷ labels exist");

  // Poster artwork is 4:5 with text on it; the homepage card would crop it, so it stays off there.
  const offer = await sql`
    INSERT INTO promotions (badge_uk, badge_ru, badge_en, title_uk, title_ru, title_en,
      description_uk, description_ru, description_en, chips_uk, chips_ru, chips_en,
      interest_uk, interest_ru, interest_en, cta_label_uk, cta_label_ru, cta_label_en,
      image_url, image_focal_point, cta_href, valid_until, is_published, show_on_home)
    SELECT eyebrow_uk, eyebrow_ru, eyebrow_en, title_uk, title_ru, title_en,
      text_uk, text_ru, text_en, chips_uk, chips_ru, chips_en,
      interest_uk, interest_ru, interest_en, cta_label_uk, cta_label_ru, cta_label_en,
      image_url, '50% 50%', cta_href, valid_until, true, false
    FROM site_popups p
    WHERE p.name = ${POPUP} AND NOT EXISTS (SELECT 1 FROM promotions x WHERE x.title_uk = p.title_uk)
    RETURNING id`;
  console.log(offer.length ? "✓ M22 offer" : "↷ M22 offer exists (or no such pop-up)");
  await sql.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
