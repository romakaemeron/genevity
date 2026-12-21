import { notFound } from "next/navigation";
import { getDoctorBySlug, getAllDoctorSlugs } from "@/lib/db/queries";
import { generatePageMetadata } from "@/lib/seo";
import type { Locale } from "@/i18n/routing";
import MegaMenuHeader from "@/components/layout/MegaMenuHeader";
import DoctorProfilePage from "@/components/pages/DoctorProfilePage";
import { JsonLd } from "@/components/seo/JsonLd";
import { JsonLdBreadcrumbList } from "@/components/seo/JsonLdBreadcrumbList";
import { setRequestLocale } from "next-intl/server";
import { routing } from "@/i18n/routing";

export const revalidate = 86400;

const EXPERIENCE_WORD: Record<string, string> = { ua: "досвід", ru: "опыт", en: "experience" };

export async function generateStaticParams() {
  const slugs = await getAllDoctorSlugs();
  return routing.locales.flatMap((locale) =>
    slugs.map((slug) => ({ locale, slug }))
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  const doctor = await getDoctorBySlug(locale, slug);
  if (!doctor) return {};
  // §2.1 SEO audit — template fallback when no manual fields set
  const titleFallback =
    locale === "ru"
      ? `${doctor.name} ${doctor.role} с опытом ${doctor.experience}`
      : locale === "en"
      ? `${doctor.name} ${doctor.role} with experience ${doctor.experience}`
      : `${doctor.name} ${doctor.role} з досвідом ${doctor.experience}`;

  const descFallback =
    locale === "ru"
      ? `${doctor.role} ${doctor.name} с опытом работы ${doctor.experience} 🤍 Консультация в GENEVITY 💫 Запись онлайн.`
      : locale === "en"
      ? `${doctor.role} ${doctor.name} with work experience ${doctor.experience} 🤍 Consultation at GENEVITY 💫 Online appointment.`
      : `${doctor.role} ${doctor.name} з досвідом роботи ${doctor.experience} 🤍 Консультація в GENEVITY 💫 Запис онлайн.`;

  return generatePageMetadata({
    title: doctor.seoTitle || titleFallback,
    description: doctor.seoDescription || descFallback,
    locale: locale as Locale,
    path: `/doctors/${slug}`,
  });
}

export default async function DoctorPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  const doctor = await getDoctorBySlug(locale, slug);
  if (!doctor) notFound();

  const doctorUrl = `https://genevity.com.ua${locale === "ua" ? "" : "/" + locale}/doctors/${slug}`;
  const photo = doctor.photoFull || doctor.photoCard;
  const photoUrl = photo
    ? photo.startsWith("http") ? photo : `https://genevity.com.ua${photo}`
    : null;
  const description = doctor.experience
    ? `${doctor.role}, ${EXPERIENCE_WORD[locale] ?? EXPERIENCE_WORD.ua} ${doctor.experience}`
    : doctor.role;

  // Doctor-page optimisation §7: ProfilePage → Person only.
  //  - `Person`, not `Physician`: Physician is a MedicalBusiness → LocalBusiness
  //    subtype, which made Google report a "Local business" on every doctor page.
  //  - No MedicalOrganization node: the clinic is described once, on the home
  //    page (#organization); here it is only referenced from worksFor.
  //  - No AggregateRating / Review: Google shows no stars for Person, and
  //    self-hosted reviews of the clinic's own staff are not eligible anyway.
  //    The reviews stay on the page as plain content.
  const credentials = [
    ...doctor.education.map((e) => ({
      "@type": "EducationalOccupationalCredential",
      name: [e.degree, e.institution].filter(Boolean).join(", "),
      credentialCategory: "degree",
      ...(e.year != null && String(e.year).trim() ? { dateCreated: String(e.year) } : {}),
    })),
    ...doctor.certifications.map((c) => ({
      "@type": "EducationalOccupationalCredential",
      name: c.title,
      credentialCategory: "certificate",
      ...(c.issuer ? { recognizedBy: { "@type": "Organization", name: c.issuer } } : {}),
      ...(c.year ? { dateCreated: String(c.year) } : {}),
    })),
  ];

  // ТЗ #15 §1 — scientific publications stay machine-readable, authored by
  // the doctor (subjectOf). Entries without a URL get a page-scoped @id.
  const publicationNodes = doctor.publications.map((p, i) => ({
    "@type": p.kind === "profile" ? "WebPage" : "ScholarlyArticle",
    "@id": p.url || `${doctorUrl}#publication-${i + 1}`,
    name: p.title,
    ...(p.url ? { url: p.url } : {}),
    ...(p.source ? { isPartOf: { "@type": "Periodical", name: p.source } } : {}),
    ...(/^\d{4}$/.test(p.year) ? { datePublished: p.year } : {}),
  }));

  const person: Record<string, unknown> = {
    "@type": "Person",
    "@id": `${doctorUrl}#person`,
    name: doctor.name,
    url: doctorUrl,
    jobTitle: doctor.role,
    ...(photoUrl ? { image: photoUrl } : {}),
    description,
    ...(doctor.specialties.length > 0 ? { knowsAbout: doctor.specialties } : {}),
    ...(doctor.education.length > 0 ? {
      alumniOf: doctor.education
        .filter((e) => e.institution)
        .map((e) => ({ "@type": "EducationalOrganization", name: e.institution })),
    } : {}),
    ...(credentials.length > 0 ? { hasCredential: credentials } : {}),
    ...(publicationNodes.length > 0 ? { subjectOf: publicationNodes } : {}),
    worksFor: { "@id": "https://genevity.com.ua/#organization" },
  };

  const graph = {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    url: doctorUrl,
    mainEntity: person,
  };

  const localePrefix = locale === "ua" ? "" : `/${locale}`;
  const doctorsLabel = locale === "ru" ? "Врачи" : locale === "en" ? "Doctors" : "Лікарі";

  return (
    <>
      <JsonLdBreadcrumbList items={[
        { name: "GENEVITY", url: "https://genevity.com.ua/" },
        { name: doctorsLabel, url: `https://genevity.com.ua${localePrefix}/doctors` },
        { name: doctor.name, url: doctorUrl },
      ]} />
      <JsonLd data={graph} />
      <MegaMenuHeader variant="solid" position="fixed" />
      <DoctorProfilePage doctor={doctor} locale={locale as Locale} />
    </>
  );
}
