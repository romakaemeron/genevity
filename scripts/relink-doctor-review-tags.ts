/**
 * Doctor-page optimisation §6 — review tags under a doctor's reviews now link
 * to the service via doctor_reviews.service_id. Point the tags that pointed at
 * the generic plastic-surgery hub (or nowhere) at their specific page.
 * Only touches reviews whose tag matches exactly; idempotent.
 *
 * Run: npx tsx scripts/relink-doctor-review-tags.ts [--dry]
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

/** procedure_tag (uk) → category/slug */
const MAP: Record<string, string> = {
  "Блефаропластика": "plastic-surgery/blepharoplasty",
  "Ендоскопічна підтяжка обличчя": "plastic-surgery/endoscopic-facelift",
  "Пластика грудей": "plastic-surgery/breast",
  "Пластика живота": "plastic-surgery/abdominoplasty",
  "Гастроентерологія": "diagnostics/gastroenterologist",
  "Дієтологія": "diagnostics/dietician",
  "Нутриціологія": "diagnostics/dietician",
};

async function main(tx: postgres.TransactionSql) {
  for (const [tag, target] of Object.entries(MAP)) {
    const [cat, slug] = target.split("/");
    const [svc] = await tx`
      SELECT s.id FROM services s JOIN service_categories c ON c.id = s.category_id
      WHERE c.slug = ${cat} AND s.slug = ${slug}`;
    if (!svc) throw new Error(`no service ${target}`);
    const res = await tx`
      UPDATE doctor_reviews SET service_id = ${svc.id}
      WHERE procedure_tag = ${tag} AND service_id IS DISTINCT FROM ${svc.id}`;
    console.log(`  ${tag.padEnd(32)} → ${target}  (${res.count})`);
  }
  if (DRY) throw new Error("--dry: rolled back");
}

sql.begin((tx) => main(tx))
  .then(async () => { console.log("done"); await sql.end(); })
  .catch(async (e) => { console.log(e.message); await sql.end(); if (!DRY) process.exit(1); });
