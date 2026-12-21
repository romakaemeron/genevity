import { sql } from "../client";
import type { ServiceFinalCta, DoctorReview, ServiceReviewer } from "../types";

function lang(locale: string) { return locale === "ua" ? "uk" : locale; }
function pick(row: any, field: string, l: string) {
  return row[`${field}_${l}`] ?? row[`${field}_uk`] ?? null;
}
function pickLocalized(v: unknown, l: string): string | undefined {
  if (!v || typeof v !== "object") return undefined;
  const obj = v as Record<string, unknown>;
  const raw = obj[l] ?? obj.uk;
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}
function resolveFinalCta(raw: unknown, l: string): ServiceFinalCta {
  if (!raw || typeof raw !== "object") {
    return { bgType: null, bgColor: null, bgImage: null, bgFocalPoint: null, heading: null, subtitle: null, buttonText: null };
  }
  const src = raw as Record<string, unknown>;
  const bgType = src.bgType === "color" || src.bgType === "image" ? src.bgType : null;
  return {
    bgType,
    bgColor: typeof src.bgColor === "string" && src.bgColor.trim() ? src.bgColor.trim() : null,
    bgImage: typeof src.bgImage === "string" && src.bgImage.trim() ? src.bgImage.trim() : null,
    bgFocalPoint: typeof src.bgFocalPoint === "string" && src.bgFocalPoint.trim() ? src.bgFocalPoint.trim() : null,
    heading: pickLocalized(src.heading, l) ?? null,
    subtitle: pickLocalized(src.subtitle, l) ?? null,
    buttonText: pickLocalized(src.buttonText, l) ?? null,
  };
}

/**
 * Real reviewer names stay as written; only the anonymous placeholder is
 * translated, so an EN/RU page never shows a Ukrainian author label.
 */
const ANONYMOUS_UK = "Анонімний пацієнт";
const ANONYMOUS: Record<string, string> = {
  ua: ANONYMOUS_UK,
  ru: "Анонимный пациент",
  en: "Anonymous patient",
};
function localizeReviewer(name: string, l: string): string {
  return name === ANONYMOUS_UK ? ANONYMOUS[l] ?? ANONYMOUS_UK : name;
}

export interface EducationEntry {
  institution_uk: string; institution_ru: string; institution_en: string;
  degree_uk: string; degree_ru: string; degree_en: string;
  /** A single year (2003) or a span ("1994–2000"). */
  year: number | string | null;
}
/**
 * One workplace in the doctor's career chronology ("Досвід роботи").
 * `period` is free text so it can read "2013–2020" or "з 2020".
 */
export interface WorkHistoryEntry {
  period: string;
  place_uk: string; place_ru?: string; place_en?: string;
  role_uk?: string; role_ru?: string; role_en?: string;
}
export interface WorkHistoryView { period: string; place: string; role: string }

function resolveWorkHistory(raw: unknown, l: string): WorkHistoryView[] {
  if (!Array.isArray(raw)) return [];
  const out: WorkHistoryView[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    const place = String(e[`place_${l}`] || e.place_uk || "").trim();
    if (!place) continue;
    out.push({
      period: String(e.period ?? "").trim(),
      place,
      role: String(e[`role_${l}`] || e.role_uk || "").trim(),
    });
  }
  return out;
}
export interface CertEntry {
  title_uk: string; title_ru: string; title_en: string;
  issuer_uk?: string; issuer_ru?: string; issuer_en?: string;
  year?: number;
}

export interface CertificateImage {
  url: string;
  type: "image" | "pdf";
  alt_uk: string;
  alt_ru: string;
  alt_en: string;
}

/**
 * ТЗ #15 §1 — one entry of the doctor's "Наукові публікації / Наукова
 * діяльність" block. Stored as an ordered JSONB array on `doctors.publications`.
 *
 * `kind` keeps the taxonomy out of the editor's hands: the public component
 * renders a localized chip for it, so an admin never has to translate
 * "співавторство" three times. `url` is optional — a publication without a
 * public page is still worth listing, it just renders as plain text.
 */
export type PublicationKind =
  | "article"   // наукова стаття
  | "coauthor"  // стаття у співавторстві
  | "journal"   // публікація в українському / міжнародному журналі
  | "research"  // участь у науковому дослідженні
  | "method"    // авторство / співавторство методики
  | "profile";  // профіль у науковій базі (Scopus, ORCID, PubMed…)

export interface PublicationEntry {
  kind: PublicationKind;
  title_uk: string; title_ru: string; title_en: string;
  /** Journal, conference or database the work appeared in. */
  source_uk?: string; source_ru?: string; source_en?: string;
  year?: number | string | null;
  /** Link to the primary source. Rendered rel="nofollow" per the spec. */
  url?: string;
}

/** Locale-resolved publication handed to the public component. */
export interface PublicationView {
  kind: PublicationKind;
  title: string;
  source: string;
  year: string;
  url: string | null;
}

const PUBLICATION_KINDS: readonly PublicationKind[] = [
  "article", "coauthor", "journal", "research", "method", "profile",
];

/** Only http(s) links are rendered as anchors — anything else becomes text. */
function safePublicationUrl(url: unknown): string | null {
  if (typeof url !== "string" || !url.trim()) return null;
  try {
    const u = new URL(url.trim());
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

function resolvePublications(raw: unknown, l: string): PublicationView[] {
  if (!Array.isArray(raw)) return [];
  const out: PublicationView[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const e = item as Record<string, unknown>;
    const title = String(e[`title_${l}`] ?? e.title_uk ?? "").trim();
    if (!title) continue; // an entry with no title in any locale is noise
    const kind = PUBLICATION_KINDS.includes(e.kind as PublicationKind)
      ? (e.kind as PublicationKind)
      : "article";
    const yearRaw = e.year;
    out.push({
      kind,
      title,
      source: String(e[`source_${l}`] ?? e.source_uk ?? "").trim(),
      year: yearRaw === null || yearRaw === undefined ? "" : String(yearRaw).trim(),
      url: safePublicationUrl(e.url),
    });
  }
  return out;
}

export interface DoctorProfileData {
  _id: string;
  slug: string;
  name: string;
  role: string;
  experience: string;
  specialties: string[];
  bio: string;
  photoCard: string | null;
  photoFull: string | null;
  photoCircle: string | null;
  profileFocalPoint: string;
  profileScale: number;
  education: (EducationEntry & { institution: string; degree: string })[];
  certifications: (CertEntry & { title: string; issuer?: string })[];
  certificateImages: CertificateImage[];
  /** ТЗ #15 §1 — scientific publications, locale-resolved and link-sanitized. */
  publications: PublicationView[];
  /** Career chronology, oldest first as entered in admin. */
  workHistory: WorkHistoryView[];
  /** First-consultation price in UAH; null hides the "від N грн" badge. */
  consultationPrice: number | null;
  services: { slug: string; categorySlug: string; title: string }[];
  reviews: DoctorReview[];
  seoTitle: string | null;
  seoDescription: string | null;
  finalCta: ServiceFinalCta;
}

export async function getDoctorBySlug(locale: string, slug: string): Promise<DoctorProfileData | null> {
  const l = lang(locale);
  const rows = await sql`SELECT * FROM doctors WHERE slug = ${slug} AND is_published = true LIMIT 1`;
  if (!rows.length) return null;
  const r = rows[0];

  const [serviceRows, reviewRows] = await Promise.all([
    sql`
    SELECT s.slug, s.title_uk, s.title_ru, s.title_en, c.slug AS category_slug
    FROM service_doctors sd
    JOIN services s ON s.id = sd.service_id
    JOIN service_categories c ON c.id = s.category_id
    WHERE sd.doctor_id = ${r.id}
    ORDER BY sd.sort_order
  `,
    sql`
    SELECT dr.id, dr.reviewer_name,
      dr.procedure_tag, dr.procedure_tag_ru, dr.procedure_tag_en,
      dr.rating,
      dr.review_text, dr.review_text_ru, dr.review_text_en,
      dr.reviewed_at::text AS reviewed_at,
      s.slug AS service_slug, c.slug AS service_category_slug
    FROM doctor_reviews dr
    LEFT JOIN services s ON s.id = dr.service_id
    LEFT JOIN service_categories c ON c.id = s.category_id
    WHERE dr.doctor_id = ${r.id} AND dr.is_published = true
    ORDER BY dr.sort_order, dr.reviewed_at DESC
  `,
  ]);

  const edu: EducationEntry[] = (r.education as EducationEntry[] | null) || [];
  const certs: CertEntry[] = (r.certifications as CertEntry[] | null) || [];
  const certImgs: CertificateImage[] = (r.certificate_images as CertificateImage[] | null) || [];

  return {
    _id: r.id,
    slug: r.slug,
    name: pick(r, "name", l) || "",
    role: pick(r, "role", l) || "",
    experience: pick(r, "experience", l) || "",
    specialties: (r[`specialties_${l}`] || r.specialties_uk || []) as string[],
    bio: pick(r, "bio", l) || "",
    photoCard: r.photo_card || null,
    photoFull: r.photo_full || null,
    photoCircle: r.photo_circle || null,
    profileFocalPoint: (r.profile_focal_point as string) || "center top",
    profileScale: (() => { const s = parseFloat(String(r.profile_scale ?? "1")); return Number.isFinite(s) && s > 0 ? s : 1; })(),
    education: edu.map((e) => ({
      ...e,
      institution: e[`institution_${l}` as keyof EducationEntry] as string || e.institution_uk,
      degree: e[`degree_${l}` as keyof EducationEntry] as string || e.degree_uk,
    })),
    certifications: certs.map((c) => ({
      ...c,
      title: c[`title_${l}` as keyof CertEntry] as string || c.title_uk,
      issuer: c[`issuer_${l}` as keyof CertEntry] as string | undefined || c.issuer_uk,
    })),
    certificateImages: certImgs.map((ci) => ({
      ...ci,
      alt: ci[`alt_${l}` as keyof CertificateImage] as string || ci.alt_uk,
    })) as CertificateImage[],
    publications: resolvePublications(r.publications, l),
    workHistory: resolveWorkHistory(r.work_history, l),
    consultationPrice:
      typeof r.consultation_price === "number" && r.consultation_price > 0 ? r.consultation_price : null,
    reviews: reviewRows.map((rv) => {
      const pick = (uk: unknown, ru: unknown, en: unknown) => {
        if (l === "ru") return (ru as string) || (uk as string) || "";
        if (l === "en") return (en as string) || (uk as string) || "";
        return (uk as string) || "";
      };
      return {
        _id: rv.id as string,
        reviewerName: localizeReviewer(rv.reviewer_name as string, l),
        procedureTag: pick(rv.procedure_tag, rv.procedure_tag_ru, rv.procedure_tag_en) || null,
        rating: rv.rating as number,
        reviewText: pick(rv.review_text, rv.review_text_ru, rv.review_text_en),
        reviewedAt: rv.reviewed_at as string,
        // Hub services (slug === category) live at /services/<category>.
        serviceHref: rv.service_slug
          ? rv.service_slug === rv.service_category_slug
            ? `/services/${rv.service_category_slug}`
            : `/services/${rv.service_category_slug}/${rv.service_slug}`
          : null,
      };
    }),
    services: serviceRows.map((s) => ({
      slug: s.slug,
      categorySlug: s.category_slug as string,
      title: (pick(s, "title", l) || "") as string,
    })),
    seoTitle: pick(r, "seo_title", l),
    seoDescription: pick(r, "seo_desc", l),
    finalCta: resolveFinalCta(r.final_cta, l),
  };
}

/**
 * Resolves a published doctor's public reviewer-badge fields (name, slug,
 * role, photo) for the requested locale. Used by the E-E-A-T reviewer byline
 * on services and blog posts.
 */
export async function getReviewer(doctorId: string | null, l: string): Promise<ServiceReviewer | null> {
  if (!doctorId) return null;
  const rows = await sql`
    SELECT slug, role_uk, role_ru, role_en, name_uk, name_ru, name_en, photo_circle
    FROM doctors WHERE id = ${doctorId} AND is_published = true LIMIT 1
  `;
  if (!rows.length) return null;
  const r = rows[0];
  return {
    name: pick(r, "name", l) || "",
    slug: r.slug || null,
    role: pick(r, "role", l) || "",
    photoCircle: r.photo_circle || null,
  };
}

export async function getAllDoctorSlugs(): Promise<string[]> {
  const rows = await sql`SELECT slug FROM doctors WHERE slug IS NOT NULL AND is_published = true ORDER BY sort_order`;
  return rows.map((r) => r.slug as string);
}

/**
 * Lightweight {id, name} list of published doctors, used by the admin service
 * form's "reviewer" selector (E-E-A-T byline). Ordered like the public site.
 */
export async function getDoctorOptions(locale: string): Promise<{ id: string; name: string }[]> {
  const l = lang(locale);
  const rows = await sql`SELECT id, name_uk, name_ru, name_en FROM doctors WHERE is_published = true ORDER BY sort_order`;
  return rows.map((r) => ({ id: r.id, name: r[`name_${l}`] ?? r.name_uk ?? "" }));
}
