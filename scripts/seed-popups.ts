/**
 * Seeds the two holiday pop-ups (gift certificates, Stellar M22 2=3).
 * Images come from the paths given on the command line:
 *   npx tsx scripts/seed-popups.ts <certificates.tiff> <m22.tiff>
 * Idempotent: a pop-up whose name already exists is skipped.
 */
import * as fs from "fs";
import * as path from "path";
import { randomUUID } from "crypto";

const envContent = fs.readFileSync(path.resolve(__dirname, "../.env.local"), "utf-8");
const env: Record<string, string> = {};
envContent.split("\n").forEach((l) => { const [k, ...v] = l.split("="); if (k && v.length) env[k.trim()] = v.join("=").trim(); });
process.env.BLOB_READ_WRITE_TOKEN = env.BLOB_READ_WRITE_TOKEN;

import { put } from "@vercel/blob";
import { neon } from "@neondatabase/serverless";
import sharp from "sharp";

const sql = neon(env.DATABASE_URL!);

async function upload(file: string): Promise<string> {
  const webp = await sharp(fs.readFileSync(file))
    .rotate()
    .resize({ width: 1400, height: 1400, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 86, effort: 5 })
    .toBuffer();
  const res = await put(`popups/${randomUUID()}.webp`, webp, {
    access: "public", addRandomSuffix: false, contentType: "image/webp",
  });
  return res.url;
}

async function run() {
  const [certFile, m22File] = process.argv.slice(2);
  if (!certFile || !m22File) throw new Error("usage: seed-popups.ts <certificates image> <m22 image>");

  const popups = [
    {
      name: "Подарункові сертифікати",
      file: certFile,
      focal: "50% 58%",
      eyebrow: ["Подаруйте турботу про себе", "Подарите заботу о себе", "Give the gift of self-care"],
      title: ["Подарункові сертифікати", "Подарочные сертификаты", "Gift certificates"],
      text: [
        "Сертифікати Genevity — гарний подарунок близьким на свята.",
        "Сертификаты Genevity — прекрасный подарок близким на праздники.",
        "A Genevity certificate is a lovely holiday gift for the people you love.",
      ],
      textMobile: [
        "Турбота про красу й здоров'я для ваших близьких.",
        "Забота о красоте и здоровье для ваших близких.",
        "Beauty and health care for the people you love.",
      ],
      chips: [
        "3 000 грн\n5 000 грн\n10 000 грн",
        "3 000 грн\n5 000 грн\n10 000 грн",
        "3,000 UAH\n5,000 UAH\n10,000 UAH",
      ],
      cta: ["Замовити сертифікат", "Заказать сертификат", "Order a certificate"],
      interest: ["Подарунковий сертифікат", "Подарочный сертификат", "Gift certificate"],
      validUntil: null,
    },
    {
      name: "Акція Stellar M22 2=3",
      file: m22File,
      focal: "50% 22%",
      eyebrow: ["Акція до 07.01.2027", "Акция до 07.01.2027", "Offer until 07.01.2027"],
      title: ["Фотоомолодження Stellar M22", "Фотоомоложение Stellar M22", "Stellar M22 photorejuvenation"],
      text: [
        "Оплачуєте дві процедури — третю отримуєте у подарунок. Stellar M22 від Lumenis вирівнює тон шкіри, зменшує пігментацію та судинну сіточку. Зима — найкращий час для курсу.",
        "Оплачиваете две процедуры — третью получаете в подарок. Stellar M22 от Lumenis выравнивает тон кожи, уменьшает пигментацию и сосудистую сеточку. Зима — лучшее время для курса.",
        "Pay for two sessions and get the third as a gift. Lumenis Stellar M22 evens out skin tone and reduces pigmentation and broken capillaries. Winter is the best time for a course.",
      ],
      textMobile: [
        "Оплачуєте дві процедури — третю отримуєте у подарунок. Діє до 07.01.2027.",
        "Оплачиваете две процедуры — третью получаете в подарок. Действует до 07.01.2027.",
        "Pay for two sessions and get the third as a gift. Valid until 07.01.2027.",
      ],
      chips: [
        "2 = 3\n30–40 хв\nБез відновлення",
        "2 = 3\n30–40 мин\nБез восстановления",
        "2 = 3\n30–40 min\nNo downtime",
      ],
      cta: ["Записатися", "Записаться", "Book now"],
      interest: [
        "Фотоомолодження Stellar M22 (акція 2=3)",
        "Фотоомоложение Stellar M22 (акция 2=3)",
        "Stellar M22 photorejuvenation (2=3 offer)",
      ],
      validUntil: "2027-01-07",
    },
  ];

  const [{ n }] = await sql`SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM site_popups`;
  let order = Number(n);
  for (const p of popups) {
    const exists = await sql`SELECT 1 FROM site_popups WHERE name = ${p.name}`;
    if (exists.length) { console.log(`skip (exists): ${p.name}`); continue; }
    const url = await upload(p.file);
    const [uk, ru, en] = [0, 1, 2];
    await sql`
      INSERT INTO site_popups (
        name, eyebrow_uk, eyebrow_ru, eyebrow_en, title_uk, title_ru, title_en,
        text_uk, text_ru, text_en, text_mobile_uk, text_mobile_ru, text_mobile_en,
        chips_uk, chips_ru, chips_en, cta_label_uk, cta_label_ru, cta_label_en,
        interest_uk, interest_ru, interest_en,
        show_phone, image_url, image_focal_point, image_mobile_focal_point,
        delay_seconds, snooze_days, valid_until, is_published, sort_order
      ) VALUES (
        ${p.name}, ${p.eyebrow[uk]}, ${p.eyebrow[ru]}, ${p.eyebrow[en]}, ${p.title[uk]}, ${p.title[ru]}, ${p.title[en]},
        ${p.text[uk]}, ${p.text[ru]}, ${p.text[en]}, ${p.textMobile[uk]}, ${p.textMobile[ru]}, ${p.textMobile[en]},
        ${p.chips[uk]}, ${p.chips[ru]}, ${p.chips[en]}, ${p.cta[uk]}, ${p.cta[ru]}, ${p.cta[en]},
        ${p.interest[uk]}, ${p.interest[ru]}, ${p.interest[en]},
        true, ${url}, ${p.focal}, ${p.focal},
        6, 3, ${p.validUntil}, true, ${order++}
      )`;
    console.log(`✓ ${p.name} → ${url}`);
  }
}

run().catch((e) => { console.error(e); process.exit(1); });
