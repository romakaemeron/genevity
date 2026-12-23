import { sql } from "../client";

/**
 * Site-wide promo pop-ups (gift certificates, seasonal offers).
 *
 * Out-of-window pop-ups are dropped in SQL, and the client checks the dates
 * again: pages are cached for up to a day, so a pop-up that ends tonight would
 * otherwise linger until the next revalidation.
 */

function lang(locale: string) { return locale === "ua" ? "uk" : locale; }
function pick(row: Record<string, unknown>, field: string, l: string): string {
  const v = row[`${field}_${l}`];
  if (typeof v === "string" && v.trim()) return v;
  const fallback = row[`${field}_uk`];
  return typeof fallback === "string" ? fallback : "";
}
function isoDate(v: unknown): string | null {
  return v ? new Date(v as string).toISOString().slice(0, 10) : null;
}

export interface PopupView {
  id: string;
  /** Changes on every save, so an edited pop-up shows again to people who dismissed the old one. */
  version: string;
  eyebrow: string;
  title: string;
  text: string;
  textMobile: string;
  chips: string[];
  ctaLabel: string;
  ctaHref: string;
  interest: string;
  showPhone: boolean;
  imageUrl: string | null;
  imageFocalPoint: string;
  imageMobileUrl: string | null;
  imageMobileFocalPoint: string;
  delaySeconds: number;
  snoozeDays: number;
  validFrom: string | null;
  validUntil: string | null;
}

export async function getActivePopups(locale: string): Promise<PopupView[]> {
  const l = lang(locale);
  try {
    const rows = await sql`
      SELECT * FROM site_popups
      WHERE is_published = true
        AND title_uk <> ''
        AND (valid_until IS NULL OR valid_until >= CURRENT_DATE)
      ORDER BY sort_order, created_at
    `;
    return rows.map((r) => {
      const text = pick(r, "text", l);
      const title = pick(r, "title", l);
      return {
        id: r.id as string,
        version: new Date(r.updated_at as string).getTime().toString(36),
        eyebrow: pick(r, "eyebrow", l),
        title,
        text,
        textMobile: pick(r, "text_mobile", l) || text,
        chips: pick(r, "chips", l).split("\n").map((s) => s.trim()).filter(Boolean),
        ctaLabel: pick(r, "cta_label", l),
        ctaHref: (r.cta_href as string) || "",
        interest: pick(r, "interest", l) || title,
        showPhone: r.show_phone !== false,
        imageUrl: (r.image_url as string) || null,
        imageFocalPoint: (r.image_focal_point as string) || "50% 50%",
        imageMobileUrl: (r.image_mobile_url as string) || null,
        imageMobileFocalPoint: (r.image_mobile_focal_point as string) || "50% 50%",
        delaySeconds: Number(r.delay_seconds ?? 6),
        snoozeDays: Number(r.snooze_days ?? 3),
        validFrom: isoDate(r.valid_from),
        validUntil: isoDate(r.valid_until),
      };
    });
  } catch (e) {
    // A missing table or a DB hiccup must never take the whole layout down.
    console.error("getActivePopups failed:", e);
    return [];
  }
}

/* ── Admin ─────────────────────────────────────────────────────────────── */

export const POPUP_TEXT_FIELDS = [
  "eyebrow_uk", "eyebrow_ru", "eyebrow_en",
  "title_uk", "title_ru", "title_en",
  "text_uk", "text_ru", "text_en",
  "text_mobile_uk", "text_mobile_ru", "text_mobile_en",
  "chips_uk", "chips_ru", "chips_en",
  "cta_label_uk", "cta_label_ru", "cta_label_en",
  "interest_uk", "interest_ru", "interest_en",
] as const;
type PopupTextField = (typeof POPUP_TEXT_FIELDS)[number];

export type PopupInput = { [K in PopupTextField]: string } & {
  id?: string;
  name: string;
  cta_href: string;
  show_phone: boolean;
  image_url: string;
  image_focal_point: string;
  image_mobile_url: string;
  image_mobile_focal_point: string;
  delay_seconds: number;
  snooze_days: number;
  valid_from: string;
  valid_until: string;
  is_published: boolean;
};

export async function adminGetPopups(): Promise<PopupInput[]> {
  const rows = await sql`SELECT * FROM site_popups ORDER BY sort_order, created_at`;
  return rows.map((r) => {
    const out: Record<string, unknown> = {
      id: r.id as string,
      name: (r.name as string) || "",
      cta_href: (r.cta_href as string) || "",
      show_phone: r.show_phone !== false,
      image_url: (r.image_url as string) || "",
      image_focal_point: (r.image_focal_point as string) || "50% 50%",
      image_mobile_url: (r.image_mobile_url as string) || "",
      image_mobile_focal_point: (r.image_mobile_focal_point as string) || "50% 50%",
      delay_seconds: Number(r.delay_seconds ?? 6),
      snooze_days: Number(r.snooze_days ?? 3),
      valid_from: isoDate(r.valid_from) || "",
      valid_until: isoDate(r.valid_until) || "",
      is_published: r.is_published !== false,
    };
    for (const f of POPUP_TEXT_FIELDS) out[f] = (r[f] as string) || "";
    return out as unknown as PopupInput;
  });
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function dateOrNull(v: string): string | null {
  const s = (v || "").trim();
  return DATE_RE.test(s) ? s : null;
}
function clampInt(v: unknown, min: number, max: number, dflt: number): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
}

/** Full replace, same contract as the promotions editor. */
export async function adminSavePopups(items: PopupInput[]): Promise<void> {
  const clean = items.filter((it) => (it.title_uk || "").trim());
  const keptIds = clean.map((it) => it.id).filter((id): id is string => Boolean(id));

  if (keptIds.length > 0) {
    await sql`DELETE FROM site_popups WHERE id <> ALL(${keptIds}::uuid[])`;
  } else {
    await sql`DELETE FROM site_popups`;
  }

  for (let i = 0; i < clean.length; i++) {
    const it = clean[i];
    const text: Record<string, string> = {};
    for (const f of POPUP_TEXT_FIELDS) text[f] = (it[f] || "").trim();
    // Internal links only — an absolute URL would quietly send traffic off-site.
    const href = (it.cta_href || "").trim();
    const row = {
      name: (it.name || "").trim(),
      cta_href: href.startsWith("/") && !href.startsWith("//") ? href : "",
      show_phone: it.show_phone !== false,
      image_url: (it.image_url || "").trim() || null,
      image_focal_point: (it.image_focal_point || "").trim() || "50% 50%",
      image_mobile_url: (it.image_mobile_url || "").trim() || null,
      image_mobile_focal_point: (it.image_mobile_focal_point || "").trim() || "50% 50%",
      delay_seconds: clampInt(it.delay_seconds, 0, 120, 6),
      snooze_days: clampInt(it.snooze_days, 0, 365, 3),
      valid_from: dateOrNull(it.valid_from),
      valid_until: dateOrNull(it.valid_until),
      is_published: it.is_published !== false,
      sort_order: i,
    };

    const t = (f: PopupTextField) => text[f];
    if (it.id) {
      await sql`
        UPDATE site_popups SET
          name = ${row.name},
          eyebrow_uk = ${t("eyebrow_uk")}, eyebrow_ru = ${t("eyebrow_ru")}, eyebrow_en = ${t("eyebrow_en")},
          title_uk = ${t("title_uk")}, title_ru = ${t("title_ru")}, title_en = ${t("title_en")},
          text_uk = ${t("text_uk")}, text_ru = ${t("text_ru")}, text_en = ${t("text_en")},
          text_mobile_uk = ${t("text_mobile_uk")}, text_mobile_ru = ${t("text_mobile_ru")}, text_mobile_en = ${t("text_mobile_en")},
          chips_uk = ${t("chips_uk")}, chips_ru = ${t("chips_ru")}, chips_en = ${t("chips_en")},
          cta_label_uk = ${t("cta_label_uk")}, cta_label_ru = ${t("cta_label_ru")}, cta_label_en = ${t("cta_label_en")},
          interest_uk = ${t("interest_uk")}, interest_ru = ${t("interest_ru")}, interest_en = ${t("interest_en")},
          cta_href = ${row.cta_href}, show_phone = ${row.show_phone},
          image_url = ${row.image_url}, image_focal_point = ${row.image_focal_point},
          image_mobile_url = ${row.image_mobile_url}, image_mobile_focal_point = ${row.image_mobile_focal_point},
          delay_seconds = ${row.delay_seconds}, snooze_days = ${row.snooze_days},
          valid_from = ${row.valid_from}, valid_until = ${row.valid_until},
          is_published = ${row.is_published}, sort_order = ${row.sort_order}, updated_at = now()
        WHERE id = ${it.id}
      `;
    } else {
      await sql`
        INSERT INTO site_popups (
          name,
          eyebrow_uk, eyebrow_ru, eyebrow_en, title_uk, title_ru, title_en,
          text_uk, text_ru, text_en, text_mobile_uk, text_mobile_ru, text_mobile_en,
          chips_uk, chips_ru, chips_en, cta_label_uk, cta_label_ru, cta_label_en,
          interest_uk, interest_ru, interest_en,
          cta_href, show_phone, image_url, image_focal_point, image_mobile_url, image_mobile_focal_point,
          delay_seconds, snooze_days, valid_from, valid_until, is_published, sort_order
        ) VALUES (
          ${row.name},
          ${t("eyebrow_uk")}, ${t("eyebrow_ru")}, ${t("eyebrow_en")}, ${t("title_uk")}, ${t("title_ru")}, ${t("title_en")},
          ${t("text_uk")}, ${t("text_ru")}, ${t("text_en")}, ${t("text_mobile_uk")}, ${t("text_mobile_ru")}, ${t("text_mobile_en")},
          ${t("chips_uk")}, ${t("chips_ru")}, ${t("chips_en")}, ${t("cta_label_uk")}, ${t("cta_label_ru")}, ${t("cta_label_en")},
          ${t("interest_uk")}, ${t("interest_ru")}, ${t("interest_en")},
          ${row.cta_href}, ${row.show_phone}, ${row.image_url}, ${row.image_focal_point}, ${row.image_mobile_url}, ${row.image_mobile_focal_point},
          ${row.delay_seconds}, ${row.snooze_days}, ${row.valid_from}, ${row.valid_until}, ${row.is_published}, ${row.sort_order}
        )
      `;
    }
  }
}
