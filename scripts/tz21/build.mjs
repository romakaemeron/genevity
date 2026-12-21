/**
 * ТЗ #21 — assemble the seed files for the new surgical / intimate pages.
 *
 * Inputs
 *   scripts/data/tz21/<slug>.json   page copy (h1/title/summary/sections/faq/related)
 *   metatags/…№21 _ Метатеги….csv    title/description per locale; rows carry no
 *                                    URL, so they map to ROWS below by position.
 * Outputs
 *   scripts/data/plastic-surgery-tz21.json   (category plastic-surgery)
 *   scripts/data/injectable-tz21.json        (category injectable-cosmetology)
 *   scripts/tz21/meta-existing.json          meta for the 2 rows that are
 *                                            existing pages (applied by seed-meta-tz21.ts)
 *
 * Every new page ships seoNoindex: the copy was drafted in-house and waits for
 * the clinic's clinical review, exactly like the ТЗ #17 breast/body batch.
 *
 * Run: node scripts/tz21/build.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CSV = path.join(root, "metatags/genevity.com.ua _ Технічне завдання №21 _ Метатеги - genevity.com.ua.csv");

const S = "/images/surgery";
const T = "/images/surgery/tz19";
const P = "/images/procedures";
// CSV row order → page. `existing` rows only get their meta updated.
const ROWS = [
  { slug: "double-chin-correction", hero: `${P}/plastic-surgery-consult.webp` },
  { slug: "alar-reduction", hero: `${S}/operating-theatre.webp`, doctors: ["sverhun-valerii", "detsyk-dmytro"] },
  { slug: "revision-rhinoplasty", hero: `${P}/plastic-surgery-consult.webp`, doctors: ["sverhun-valerii", "detsyk-dmytro"] },
  { slug: "septoplasty", hero: `${S}/operating-room.webp`, doctors: ["sverhun-valerii", "detsyk-dmytro"], reviewer: "sverhun-valerii" },
  { slug: "bullhorn-lip-lift", hero: `${S}/operating-theatre.webp` },
  { slug: "abdominal-liposuction", hero: `${T}/umbilicoplasty-hero.webp` },
  { slug: "flank-liposuction", hero: `${T}/thigh-lift-hero.webp` },
  { slug: "thigh-liposuction", hero: `${T}/thigh-lift-hero.webp` },
  { slug: "arm-liposuction", hero: `${S}/operating-room.webp` },
  { slug: "chin-liposuction", hero: `${P}/plastic-surgery-consult.webp` },
  { slug: "back-liposuction", hero: `${T}/buffalo-hump-removal-hero.webp` },
  { slug: "knee-liposuction", hero: `${T}/calf-lipofilling-hero.webp` },
  { slug: "facial-lipofilling", hero: `${T}/endoscopic-surgery-hero.webp` },
  { slug: "buttock-lipofilling", hero: `${T}/buttock-augmentation-hero.webp` },
  { slug: "breast-lipofilling", hero: `${T}/breast-lift-without-implants-hero.webp` },
  { slug: "diastasis-correction", existing: "plastic-surgery" },
  { slug: "brachioplasty", hero: `${S}/operating-theatre.webp` },
  { slug: "cruroplasty", hero: `${T}/calf-lipofilling-hero.webp` },
  { slug: "labiaplasty", existing: "plastic-surgery" },
  { slug: "vaginoplasty", hero: `${P}/gynaecology-consultation.webp` },
  { slug: "perineoplasty", hero: `${P}/gynaecology-consultation.webp` },
  { slug: "colporrhaphy", hero: `${P}/gynaecology-consultation.webp` },
  { slug: "clitoral-hood-reduction", hero: `${T}/monsplasty-hero.webp` },
  { slug: "labia-asymmetry-correction", hero: `${T}/monsplasty-hero.webp` },
  { slug: "intimate-contouring", hero: `${P}/gynaecology-consultation.webp`, category: "injectable-cosmetology",
    doctors: ["kroshka-iryna"], reviewer: "kroshka-iryna" },
];
const FIRST_SORT = 140;

function parseCsv(text) {
  const rows = []; let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { field += '"'; i++; } else if (c === '"') q = false; else field += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(field); field = ""; if (row.some((f) => f.trim())) rows.push(row); row = []; }
    else field += c;
  }
  row.push(field); if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}

const [, ...csv] = parseCsv(fs.readFileSync(CSV, "utf-8"));
if (csv.length !== ROWS.length) throw new Error(`CSV has ${csv.length} rows, ROWS has ${ROWS.length}`);

const nonEmpty = (L, where) => {
  for (const k of ["uk", "ru", "en"]) if (!L?.[k]?.trim()) throw new Error(`${where}: empty ${k}`);
  return { uk: L.uk.trim(), ru: L.ru.trim(), en: L.en.trim() };
};

const out = { "plastic-surgery": [], "injectable-cosmetology": [] };
const existing = [];
ROWS.forEach((r, i) => {
  const [, tRu, dRu, , tUa, dUa, , tEn, dEn] = csv[i];
  const seoTitle = nonEmpty({ uk: tUa, ru: tRu, en: tEn }, `${r.slug} title`);
  const seoDescription = nonEmpty({ uk: dUa, ru: dRu, en: dEn }, `${r.slug} desc`);
  if (r.existing) { existing.push({ slug: r.slug, category: r.existing, seoTitle, seoDescription }); return; }
  const file = path.join(root, "scripts/data/tz21", `${r.slug}.json`);
  const page = JSON.parse(fs.readFileSync(file, "utf-8"));
  if (page.slug !== r.slug) throw new Error(`${file}: slug ${page.slug}`);
  for (const k of ["h1", "title", "summary"]) nonEmpty(page[k], `${r.slug}.${k}`);
  if (!page.sections?.length || !page.faq?.length) throw new Error(`${r.slug}: no sections/faq`);
  // The template shows the picture beside the FIRST section when that section
  // is rich text carrying `heroImage` (services.hero_image alone is only
  // used for cards and OG) — same as the ТЗ #19 pages.
  const first = page.sections[0];
  if (first?.type !== "richText") throw new Error(`${r.slug}: first section must be richText`);
  first.data.heroImage = r.hero;
  out[r.category ?? "plastic-surgery"].push({
    slug: r.slug,
    sortOrder: FIRST_SORT + i,
    seoNoindex: true,
    related: page.related ?? [],
    ...(r.doctors ? { doctors: r.doctors } : {}),
    ...(r.reviewer ? { reviewer: r.reviewer } : {}),
    h1: page.h1, title: page.title, summary: page.summary,
    seoTitle, seoDescription,
    heroImage: r.hero,
    sections: page.sections,
    faq: page.faq,
  });
});

for (const p of Object.values(out).flat()) {
  if (!fs.existsSync(path.join(root, "public", p.heroImage))) throw new Error(`${p.slug}: missing ${p.heroImage}`);
}

fs.writeFileSync(path.join(root, "scripts/data/plastic-surgery-tz21.json"),
  JSON.stringify({ categorySlug: "plastic-surgery", pages: out["plastic-surgery"] }, null, 1) + "\n");
fs.writeFileSync(path.join(root, "scripts/data/injectable-tz21.json"),
  JSON.stringify({ categorySlug: "injectable-cosmetology", pages: out["injectable-cosmetology"] }, null, 1) + "\n");
fs.writeFileSync(path.join(root, "scripts/tz21/meta-existing.json"), JSON.stringify(existing, null, 1) + "\n");
console.log(`plastic-surgery: ${out["plastic-surgery"].length} pages, injectable: ${out["injectable-cosmetology"].length}, existing meta: ${existing.length}`);
