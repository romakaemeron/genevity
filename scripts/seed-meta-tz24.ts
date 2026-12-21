/**
 * ТЗ #24 — metatags for 8 existing service pages.
 * Source: metatags/genevity.com.ua _ Технічне завдання №24 _ Метатеги - genevity.com.ua.csv
 * (columns: URL RU, Title RU, Desc RU, URL UA, Title UA, Desc UA, URL EN, Title EN, Desc EN).
 *
 * Pages are matched by (category, slug) taken from the UA URL. One fix over
 * the CSV: its EN description for acupulse-co2 is a copy of the Ultraformer
 * row, so it is replaced by an AcuPulse description in the same pattern.
 *
 * Run: npx tsx scripts/seed-meta-tz24.ts [--dry]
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
const DRY = process.argv.includes("--dry");

const CSV = path.resolve(__dirname, "../metatags/genevity.com.ua _ Технічне завдання №24 _ Метатеги - genevity.com.ua.csv");

const EN_DESC_FIX: Record<string, string> = {
  "apparatus-cosmetology/acupulse-co2":
    "CO2 laser resurfacing in Dnipro 🤍 GENEVITY. Recovery 5-10 days, effect lasts 2-5 years ✨ AcuPulse CO2 face resurfacing at an affordable price, book online.",
};

/** RFC-4180 parser: quoted fields may hold commas, quotes ("") and newlines. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}

async function main(tx: postgres.TransactionSql) {
  const [, ...rows] = parseCsv(fs.readFileSync(CSV, "utf-8"));
  for (const [, titleRu, descRu, urlUa, titleUa, descUa, , titleEn, descEnRaw] of rows) {
    const [category, slug] = new URL(urlUa).pathname.replace(/^\/services\//, "").split("/");
    const key = `${category}/${slug}`;
    const descEn = EN_DESC_FIX[key] ?? descEnRaw;
    const res = await tx`
      UPDATE services s SET
        seo_title_uk = ${titleUa.trim()}, seo_title_ru = ${titleRu.trim()}, seo_title_en = ${titleEn.trim()},
        seo_desc_uk = ${descUa.trim()}, seo_desc_ru = ${descRu.trim()}, seo_desc_en = ${descEn.trim()},
        updated_at = now()
      FROM service_categories c
      WHERE c.id = s.category_id AND c.slug = ${category} AND s.slug = ${slug}
    `;
    if (res.count !== 1) throw new Error(`${key}: matched ${res.count} rows`);
    console.log(`  ✓ ${key}${EN_DESC_FIX[key] ? "  (EN description corrected)" : ""}`);
  }
  if (DRY) throw new Error("--dry: rolled back");
}

sql.begin((tx) => main(tx))
  .then(async () => { console.log("done"); await sql.end(); })
  .catch(async (e) => { console.log(e.message); await sql.end(); if (!DRY) process.exit(1); });
