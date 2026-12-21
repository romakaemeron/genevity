import type { BeforeAfterCase } from "./before-after-keys";

// ---- Sanity document types for the homepage ----

/** A service landing page the device is used for — rendered as a link inside
 *  the equipment modal so visitors can go from "which machine is this" to
 *  "book this procedure". Sourced from the `service_equipment` join table. */
export interface EquipmentServiceLink {
  slug: string;
  categorySlug: string;
  title: string;
}

/** One scanned page of a conformity certificate, already resolved to a locale.
 *  Stored on `equipment.certificates`, so the same upload serves every service
 *  page that links the device. */
export interface EquipmentCertificate {
  url: string;
  /** Name of the document, e.g. "Сертифікат відповідності на обладнання BTL". */
  doc: string;
  /** Body that issued it. */
  issuer: string;
  /** Registry number as printed on the scan; empty when the document has none. */
  number: string;
  /** Validity as printed; empty when the document states none. */
  validUntil: string;
  alt: string;
  /** 1-based page within its source document, and that document's page count. */
  page: number;
  pageCount: number;
}

export interface EquipmentItem {
  _id: string;
  category: string;
  name: string;
  shortDescription: string;
  description: string;
  suits: string[];
  results: string[];
  note: string;
  photo: string | null;
  /** Empty when the device has no linked service pages yet. */
  services: EquipmentServiceLink[];
  /** Empty when no conformity documents have been uploaded for the device. */
  certificates: EquipmentCertificate[];
}

export interface DoctorReview {
  _id: string;
  reviewerName: string;
  procedureTag: string | null;
  rating: number;
  reviewText: string;
  reviewedAt: string;
  /** Page of the service the review is about (via doctor_reviews.service_id),
   *  so the procedure tag can link to it. Absent on service-page reviews. */
  serviceHref?: string | null;
}

/** A review shown on a service page — a DoctorReview plus the doctor who
 *  performed the procedure ("Лікар, який надав послугу"). */
export interface ServiceReview extends DoctorReview {
  doctorName: string;
  doctorSlug: string | null;
}

export interface DoctorItem {
  _id: string;
  slug: string | null;
  name: string;
  role: string;
  experience: string;
  specialties: string[];
  photoCard: string | null;
  photoModal: string | null;
  photoCircle: string | null;
  cardPosition: string;
  modalPosition: string;
}

export interface FaqItem {
  _id: string;
  question: string;
  answer: string;
}

export interface HeroData {
  title: string;
  subtitle: string;
  cta: string;
  location: string;
}

export interface AboutData {
  title: string;
  text1: string;
  text2: string;
  diagnostics: string;
  requisites?: string;
  licenseImage?: string | null;
  directorPhoto?: string | null;
  directorName?: string | null;
  directorRole?: string | null;
  statsNote?: string | null;
}

export interface SiteSettingsData {
  phone1: string;
  phone2: string;
  address: string;
  instagram: string;
  hours: string;
  /** Shareable Google Maps link — opens the listing in a new tab when the user
   *  clicks the address card. Used across ContactsPage and the Footer. */
  mapsUrl: string;
  /** Embed URL for the <iframe> on the contacts page. Derived from mapsUrl
   *  when possible so admins only have to configure one field. */
  mapsEmbedUrl: string;
  /** Site-wide default Open Graph image. Used whenever a page doesn't have
   *  its own seo_og_image set. 1200×630 recommended. */
  ogImage: string;
}

export interface UiStringsData {
  nav: {
    about: string;
    services: string;
    doctors: string;
    contacts: string;
    cta: string;
  };
  equipment: {
    title: string;
    details: string;
    showMore: string;
    showLess: string;
    suitsTitle: string;
    resultsTitle: string;
    servicesTitle: string;
    tabs: Record<string, string>;
  };
  doctors: {
    title: string;
    subtitle: string;
    cta: string;
    experience: string;
  };
  contacts: {
    title: string;
    instagramLabel: string;
  };
  ctaForm: {
    title: string;
    titleAlt: string;
    name: string;
    phone: string;
    submit: string;
    success: string;
  };
  footer: {
    description: string;
    license: string;
    useful: string;
    contact: string;
    rights: string;
  };
  meta: {
    title: string;
    description: string;
  };
  eeat: {
    reviewedBy: string;
    updated: string;
    disclaimer: string;
    reviewsHeading: string;
    reviewsCount: string;
    reviewsAll: string;
    reviewsMore: string;
    reviewsLess: string;
    serviceReviewsHeading: string;
  };
  /** Online appointment wizard (/booking). Keys mirror scripts/seed-inweb-10-11-ui-strings.ts. */
  booking: {
    title: string;
    subtitle: string;
    navLabel: string;
  };
  faq: {
    title: string;
    heading: string;
    subtitle: string;
    navLabel: string;
    categories: {
      booking: string;
      preparation: string;
      payment: string;
      safety: string;
      lab: string;
      visit: string;
    };
  };
}

export interface HomepageData {
  hero: HeroData;
  about: AboutData;
  equipment: EquipmentItem[];
  doctors: DoctorItem[];
  faq: FaqItem[];
  settings: SiteSettingsData;
  ui: UiStringsData;
}

// ---- v2 types: services, categories, static pages, navigation ----

export interface FaqItemData {
  question: string;
  answer: string;
}

// Content section discriminated union
export interface SectionRichText {
  _type: "section.richText";
  _key: string;
  heading: string;
  body: string;
  /** Optional secondary paragraph rendered inside a highlighted card. */
  calloutBody?: string;
  /** When present (and this is the first rich-text section), triggers the
   *  hero-image side-by-side layout; otherwise the section renders normally. */
  heroImage?: string;
  heroImageFocalPoint?: string;
}

export interface SectionBullets {
  _type: "section.bullets";
  _key: string;
  heading: string;
  items: string[];
}

export interface SectionSteps {
  _type: "section.steps";
  _key: string;
  heading: string;
  steps: { title: string; description: string }[];
}

export interface SectionCompareTable {
  _type: "section.compareTable";
  _key: string;
  heading: string;
  columns: string[];
  rows: { label: string; values: string[] }[];
}

export interface SectionPriceTable {
  _type: "section.priceTable";
  _key: string;
  heading: string;
  rows: { label: string; price: string }[];
  note?: string;
}

export interface SectionIndicationsContraindications {
  _type: "section.indicationsContraindications";
  _key: string;
  title?: string;
  indicationsHeading: string;
  indications: string[];
  contraindicationsHeading: string;
  contraindications: string[];
}

export interface SectionPriceTeaser {
  _type: "section.priceTeaser";
  _key: string;
  heading: string;
  intro: string;
  ctaLabel: string;
}

export interface SectionCallout {
  _type: "section.callout";
  _key: string;
  tone: "info" | "warning" | "success";
  body: string;
}

export interface SectionImageGallery {
  _type: "section.imageGallery";
  _key: string;
  heading: string;
  images: { url: string; alt?: string }[];
}

export interface SectionShowcaseGallery {
  _type: "section.showcaseGallery";
  _key: string;
  heading: string;
  subtitle?: string;
  images: { url: string; alt?: string; focalPoint?: string; span?: "1" | "2"; title?: string; subtitle?: string }[];
}

export interface SectionRelatedDoctors {
  _type: "section.relatedDoctors";
  _key: string;
  heading: string;
  doctors: DoctorItem[];
}

export interface SectionCta {
  _type: "section.cta";
  _key: string;
  heading: string;
  body: string;
  ctaLabel: string;
  ctaHref: string;
}

/**
 * ТЗ #16 §2.2 — "Порівняння з альтернативами".
 *
 * Two halves in one block: what makes this procedure unique (`unique`), and a
 * row-per-alternative comparison explaining why a hesitating patient should
 * pick it over the obvious substitutes. Both halves are optional so a page can
 * use only the part it has content for.
 */
export interface SectionAlternatives {
  _type: "section.alternatives";
  _key: string;
  heading: string;
  intro?: string;
  uniqueHeading?: string;
  unique: string[];
  comparisonHeading?: string;
  /** One row per competing option. */
  alternatives: { name: string; theirs: string; ours: string }[];
  conclusion?: string;
}

export interface SectionSources {
  _type: "section.sources";
  _key: string;
  heading: string;
  items: { label: string; url: string }[];
}

export type ContentSection =
  | SectionRichText
  | SectionBullets
  | SectionSteps
  | SectionCompareTable
  | SectionPriceTable
  | SectionIndicationsContraindications
  | SectionPriceTeaser
  | SectionCallout
  | SectionImageGallery
  | SectionShowcaseGallery
  | SectionRelatedDoctors
  | SectionCta
  | SectionAlternatives
  | SectionSources;

export interface ServiceCategoryData {
  _id: string;
  title: string;
  slug: string;
  summary: string;
  heroImage: string | null;
  parent: { _id: string; slug: string; title: string } | null;
  order: number;
  clickable: boolean;
  iconKey: string | null;
  seoTitle?: string;
  seoDescription?: string;
  seoNoindex?: boolean;
  sections?: ContentSection[];
  faq?: FaqItemData[];
  gallery?: string[];
}

/** Per-service heading overrides for each reorderable block. Resolved to the
 *  request locale by the loader — empty / undefined means "use the global
 *  ui_strings label". */
export interface ServiceBlockHeadings {
  faq?: string;
  reviews?: string;
  /** ТЗ #16 §2.1 — "До / Після" block. */
  beforeAfter?: string;
  doctors?: string;
  equipment?: string;
  certificates?: string;
  relatedServices?: string;
  finalCTA?: string;
}

/** Final CTA background configuration. `bgType` picks between a global CSS
 *  token color or an uploaded image; the other fields are mutually exclusive
 *  depending on which type is selected. Null = use template default (bg-main). */
export interface ServiceFinalCta {
  bgType: "color" | "image" | null;
  /** CSS custom-property name (without `var(--…)`), e.g. "color-main",
   *  "color-champagne-dark", "color-ink". Template wraps it in `var(--…)`. */
  bgColor: string | null;
  bgImage: string | null;
  /** object-position string (e.g. "50% 30%") for the bg image crop. */
  bgFocalPoint: string | null;
  /** Per-service heading override (locale-resolved). Falls back to blockHeadings.finalCTA → ui_strings. */
  heading: string | null;
  /** Per-service subtitle override (locale-resolved). Falls back to ui_strings ctaSubtitle. */
  subtitle: string | null;
  /** Per-service CTA button text override (locale-resolved). Falls back to ui_strings bookConsultation. */
  buttonText: string | null;
}

export interface ServiceReviewer {
  name: string;
  slug: string | null;
  role: string;
  photoCircle: string | null;
}

export interface ServiceData {
  _id: string;
  title: string;
  h1: string;
  slug: string;
  category: { _id: string; slug: string; title: string };
  summary: string;
  heroImage: string | null;
  procedureLength: string | null;
  effectDuration: string | null;
  sessionsRecommended: string | null;
  priceFrom: string | null;
  priceUnit: string | null;
  seoTitle?: string;
  seoDescription?: string;
  /** Drafts awaiting review are served `noindex, nofollow` and kept out of
   *  the sitemap until an editor clears the flag in /admin. */
  seoNoindex?: boolean;
  /** Long-form SEO copy supplied by the agency (task 3), rendered as the
   *  `seoText` block. Per-locale only — never falls back to Ukrainian. */
  seoText?: { heading: string | null; body: string } | null;
  sections: ContentSection[];
  faq: FaqItemData[];
  relatedDoctors: DoctorItem[];
  relatedServices: { _id: string; title: string; slug: string; summary: string; heroImage: string | null }[];
  relatedEquipment: EquipmentItem[];
  /** Ordered list of block keys that controls what renders below the hero and
   *  in what order. Empty / null = use the template's default order. See
   *  SERVICE_BLOCKS in ServiceDetailTemplate for valid keys. */
  blockOrder: string[] | null;
  /** Per-service heading overrides (already resolved to the request locale). */
  blockHeadings: ServiceBlockHeadings;
  /** Per-service Final CTA background config. */
  finalCta: ServiceFinalCta;
  /** Medical reviewer doctor for this page (null = not set). */
  reviewer: ServiceReviewer | null;
  /** ISO date (YYYY-MM-DD) the medical content was last reviewed, or null. */
  lastReviewedAt: string | null;
  /** Up to 10 most recent published reviews bound to this service. */
  reviews: ServiceReview[];
  /** ТЗ #16 §2.1 — before/after proof cases attached to this service. */
  beforeAfterCases: BeforeAfterCase[];
}

export interface ServiceCardData {
  _id: string;
  title: string;
  slug: string;
  summary: string;
  heroImage: string | null;
  /** Best available picture for a card: service hero → service OG → category hero. */
  cardImage?: string | null;
  categorySlug: string;
  priceFrom: string | null;
}

export interface StaticPageData {
  _id: string;
  slug: string;
  title: string;
  h1: string;
  summary: string;
  heroImage: string | null;
  sections: ContentSection[];
  faq: FaqItemData[];
}

export interface NavItemData {
  label: string;
  href: string | null;
  isMegaMenu: boolean;
  categorySlug: string | null;
  order: number;
}

export interface NavigationData {
  items: NavItemData[];
  cta: { label: string; href: string };
}
