/**
 * ТЗ #25 — assemble the seed file for the 20 new service pages.
 *
 * Inputs
 *   scripts/data/tz25/<slug>.json   page copy (h1/title/summary/sections/faq/related)
 *   metatags/…№25 _ Метатеги….csv    title/description per locale; rows carry no
 *                                    URL, so they map to ROWS below by position.
 * Output
 *   scripts/data/services-tz25.json
 *
 * Every page ships seoNoindex: the copy was drafted in-house and waits for the
 * clinic's review, like ТЗ #21. After approval run scripts/tz25/publish.ts.
 *
 * Run: node scripts/tz25/build.mjs
 *      npx tsx scripts/seed-plastic-surgery-face.ts services-tz25.json --dry
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CSV = path.join(root, "metatags/genevity.com.ua _ Технічне завдання №25 _ Метатеги - genevity.com.ua.csv");
const P = "/images/procedures";
const US = "/images/equipment/ultrasound-logiq.webp";
const US2 = "/images/equipment/ultrasound-logiq-2.webp";
const us = { category: "diagnostics", equipmentFrom: "diagnostics/ultrasound", doctors: ["fedorenko-svitlana"], reviewer: "fedorenko-svitlana" };
const inj = { category: "injectable-cosmetology", doctors: ["beliyanushkin-viktor", "sepkina-hanna"], reviewer: "beliyanushkin-viktor" };
const lesion = { category: "plastic-surgery", doctors: ["harmash-serhii"], reviewer: "harmash-serhii" };
const laser = { category: "laser-hair-removal", equipmentFrom: "laser-hair-removal/laser-face", doctors: ["sepkina-hanna", "beliyanushkin-viktor"], reviewer: "sepkina-hanna" };

// CSV row order → page. `kw` must appear in that row's EN title, so a reordered
// CSV fails loudly instead of giving a page someone else's meta.
const ROWS = [
  { slug: "thyroid-ultrasound", kw: "Thyroid", hero: US, ...us },
  { slug: "breast-ultrasound", kw: "Breast", hero: US2, ...us, doctors: ["fedorenko-svitlana", "demura-iryna"] },
  { slug: "abdominal-ultrasound", kw: "Abdominal", hero: US, ...us },
  { slug: "pelvic-ultrasound", kw: "Pelvic", hero: US2, ...us, doctors: ["fedorenko-svitlana", "demura-iryna", "kroshka-iryna"] },
  { slug: "kidney-bladder-ultrasound", kw: "Kidney", hero: US, ...us },
  { slug: "echocardiography", kw: "Echocardiography", hero: US2, ...us },
  { slug: "leg-vessel-doppler", kw: "Doppler", hero: US, ...us },
  { slug: "pregnancy-care", kw: "Pregnancy", hero: `${P}/gynaecology-consultation.webp`, category: "gynaecology",
    doctors: ["kroshka-iryna", "demura-iryna"], reviewer: "kroshka-iryna" },
  { slug: "filler-dissolving", kw: "Filler", hero: `${P}/cosmetologist-injection.webp`, ...inj },
  { slug: "mesobotox", kw: "Mesobotox", hero: `${P}/injectable-cosmetology.webp`, ...inj },
  { slug: "shockwave-therapy", kw: "Shockwave", hero: "/clinic/semi1287-hdr.webp", category: "apparatus-cosmetology",
    doctors: ["vovk-maksym"], reviewer: "harmash-serhii" },
  { slug: "pressotherapy", kw: "Pressotherapy", hero: "/clinic/semi1256-hdr.webp", category: "apparatus-cosmetology",
    doctors: ["vovk-maksym"], reviewer: "beliyanushkin-viktor" },
  { slug: "smart-lipo", kw: "Smart Lipo", hero: "/images/surgery/operating-theatre.webp", ...lesion },
  { slug: "lipoma-removal", kw: "Lipoma", hero: "/images/surgery/operating-room.webp", ...lesion },
  { slug: "keratoma-removal", kw: "Keratoma", hero: "/clinic/acupulse.webp", ...lesion },
  { slug: "condyloma-removal", kw: "Condyloma", hero: `${P}/plastic-surgery-consult.webp`, ...lesion },
  { slug: "laser-deep-bikini", kw: "Deep Bikini", hero: `${P}/laser-hair-removal-bikini.webp`, ...laser },
  { slug: "laser-upper-lip", kw: "Upper Lip", hero: "/images/equipment/splendor-x.webp", ...laser },
  { slug: "lymphatic-drainage-massage", kw: "Lymphatic Drainage Massage", hero: "/clinic/semi1737-hdr.webp", category: "longevity",
    doctors: ["vovk-maksym"], reviewer: "poleshko-kateryna" },
  { slug: "medical-pedicure", kw: "Pedicure", hero: `${P}/podology.webp`, category: "podology",
    doctors: ["kyrylenko-anzhela"], reviewer: "kyrylenko-anzhela" },
];
const FIRST_SORT = 200;
const TYPES = new Set(["richText", "indicationsContraindications", "steps", "bullets", "alternatives", "callout"]);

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

const errors = [];
/** Walk every {uk,ru,en}: non-empty, right alphabet, no mixed-script words, no hardcoded prices. */
function lint(node, where) {
  if (Array.isArray(node)) return node.forEach((n, i) => lint(n, `${where}[${i}]`));
  if (!node || typeof node !== "object") return;
  if ("uk" in node || "ru" in node || "en" in node) {
    for (const k of ["uk", "ru", "en"]) {
      const v = node[k];
      if (typeof v !== "string" || !v.trim()) { errors.push(`${where}: empty ${k}`); continue; }
      if (/[a-z][а-яіїєґё]|[а-яіїєґё][a-z]/i.test(v)) errors.push(`${where}.${k}: mixed-script word`);
      if (/\d\s*(грн|₴|UAH)/i.test(v)) errors.push(`${where}.${k}: hardcoded price`);
      if (k === "uk" && /[ыэёъ]/i.test(v)) errors.push(`${where}.uk: Russian letters`);
      if (k === "ru" && /[іїєґ]/i.test(v)) errors.push(`${where}.ru: Ukrainian letters`);
      if (k === "en" && /[а-яіїєґё]/i.test(v)) errors.push(`${where}.en: Cyrillic`);
    }
    return;
  }
  for (const [k, v] of Object.entries(node)) lint(v, `${where}.${k}`);
}

const [, ...csv] = parseCsv(fs.readFileSync(CSV, "utf-8"));
if (csv.length !== ROWS.length) throw new Error(`CSV has ${csv.length} rows, ROWS has ${ROWS.length}`);

const pages = ROWS.map((r, i) => {
  const [, tRu, dRu, , tUa, dUa, , tEn, dEn] = csv[i].map((f) => f.trim());
  if (!tEn.includes(r.kw)) throw new Error(`row ${i + 1} is "${tEn}", expected ${r.slug}`);
  const page = JSON.parse(fs.readFileSync(path.join(root, "scripts/data/tz25", `${r.slug}.json`), "utf-8"));
  if (page.slug !== r.slug) throw new Error(`${r.slug}: file says ${page.slug}`);
  if (!page.sections?.length || !page.faq?.length) throw new Error(`${r.slug}: no sections/faq`);
  // The template shows the hero beside the first section, which must be rich text.
  if (page.sections[0].type !== "richText") throw new Error(`${r.slug}: first section must be richText`);
  for (const s of page.sections) if (!TYPES.has(s.type)) errors.push(`${r.slug}: section type ${s.type}`);
  if (!fs.existsSync(path.join(root, "public", r.hero))) throw new Error(`${r.slug}: missing ${r.hero}`);
  const out = {
    slug: r.slug, category: r.category, sortOrder: FIRST_SORT + i, seoNoindex: true, reviewPending: true,
    related: page.related, doctors: r.doctors, reviewer: r.reviewer,
    ...(r.equipmentFrom ? { equipmentFrom: r.equipmentFrom } : {}),
    h1: page.h1, title: page.title, summary: page.summary,
    seoTitle: { uk: tUa, ru: tRu, en: tEn }, seoDescription: { uk: dUa, ru: dRu, en: dEn },
    heroImage: r.hero, sections: page.sections, faq: page.faq,
  };
  lint(out, r.slug);
  page.sections[0].data.heroImage = r.hero;
  return out;
});
if (errors.length) { console.error(errors.join("\n")); process.exit(1); }

fs.writeFileSync(path.join(root, "scripts/data/services-tz25.json"),
  JSON.stringify({ categorySlug: "diagnostics", pages }, null, 1) + "\n");
console.log(`${pages.length} pages written`);
