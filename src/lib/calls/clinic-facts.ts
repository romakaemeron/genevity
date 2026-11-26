import { sql } from "@/lib/db/client";
import { postalAddress } from "@/lib/schema-address";

/**
 * Compact text of GENEVITY's own facts (doctors, services, prices) for the analysis prompt.
 * The model checks what the operator said against this; anything absent here is "unverified".
 */
const TTL_MS = 10 * 60_000;
let cache: { at: number; text: string } | null = null;

const ADDR = postalAddress("ua", { region: false });
/**
 * Hours as published on the live site. Source: src/components/seo/OrganizationSchema.tsx
 * (openingHoursSpecification: every day 08:00–20:00), same as src/lib/chat/agent.md.
 * No shared constant exists; keep these in sync if the clinic changes its hours.
 */
const HOURS = "щодня, Пн–Нд 08:00–20:00";
/** Phones as on the site (agent.md / OrganizationSchema default telephone). */
const PHONES = "+380 73 000 0150, +380 93 000 0150";

/** Static contacts, only facts the live site publishes. */
const CONTACTS = [
  "КОНТАКТИ:",
  `- GENEVITY, центр довголіття та естетичної медицини, ${ADDR.addressLocality}, ${ADDR.streetAddress}`,
  `- Графік роботи: ${HOURS}`,
  `- Телефони: ${PHONES}`,
  "- Є денний стаціонар (сторінка «Денний стаціонар» на сайті)",
].join("\n");

export type ClinicFactsData = {
  doctors: { name: string; role: string | null; specialties: string[] }[];
  services: { title: string; priceFrom: string | null; priceUnit: string | null }[];
  prices: { category: string | null; name: string; price: string | null; currency: string | null }[];
};

export function formatClinicFacts(d: ClinicFactsData): string {
  const out: string[] = [CONTACTS, "", "ЛІКАРІ:"];
  for (const doc of d.doctors) {
    const spec = doc.specialties.length ? ` (${doc.specialties.join(", ")})` : "";
    out.push(`- ${doc.name}${doc.role ? ` — ${doc.role}` : ""}${spec}`);
  }
  out.push("", "ПОСЛУГИ (ціна «від» з сайту):");
  for (const s of d.services) {
    const price = s.priceFrom ? ` — ${s.priceFrom}${s.priceUnit ? ` ${s.priceUnit}` : ""}` : "";
    out.push(`- ${s.title}${price}`);
  }
  out.push("", "ПРАЙС:");
  let lastCat: string | null | undefined;
  for (const p of d.prices) {
    if (p.category !== lastCat) {
      out.push(`[${p.category ?? "Інше"}]`);
      lastCat = p.category;
    }
    const price = p.price ? ` — ${p.price}${p.currency && !p.price.includes(p.currency) ? ` ${p.currency}` : ""}` : "";
    out.push(`- ${p.name}${price}`);
  }
  return out.join("\n");
}

export async function loadClinicFacts(): Promise<string> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.text;
  const [doctors, services, prices] = await Promise.all([
    sql`SELECT name_uk, role_uk, specialties_uk FROM doctors WHERE is_published = true ORDER BY sort_order`,
    sql`SELECT title_uk, price_from_uk, price_unit_uk FROM services WHERE title_uk IS NOT NULL ORDER BY sort_order, title_uk`,
    sql`
      SELECT c.label_uk AS category, p.name_uk, p.price, p.currency
      FROM price_items p LEFT JOIN price_categories c ON c.id = p.category_id
      WHERE p.is_visible = true AND (c.id IS NULL OR c.is_visible = true)
      ORDER BY c.sort_order NULLS LAST, p.sort_order, p.name_uk`,
  ]);
  const text = formatClinicFacts({
    doctors: doctors.map((r) => ({
      name: String(r.name_uk), role: (r.role_uk as string | null) ?? null, specialties: (r.specialties_uk as string[] | null) ?? [],
    })),
    services: services.map((r) => ({
      title: String(r.title_uk), priceFrom: (r.price_from_uk as string | null) || null, priceUnit: (r.price_unit_uk as string | null) || null,
    })),
    prices: prices.map((r) => ({
      category: (r.category as string | null) ?? null, name: String(r.name_uk), price: (r.price as string | null) || null, currency: (r.currency as string | null) || null,
    })),
  });
  cache = { at: Date.now(), text };
  return text;
}
