import { getHomepageData, getHeroSlides, getStaticPageSeo, getGalleryItems, getMediaMentions } from "@/lib/db/queries";
import { getClinicReviews, getReviewsSummary } from "@/lib/db/queries/reviews";
import { getBeforeAfterCases, HOMEPAGE_BEFORE_AFTER_KEY } from "@/lib/db/queries/before-after";
import { getPromotions } from "@/lib/db/queries/promotions";
import { getHomepageCta } from "@/lib/db/queries/homepage-cta";
import { generatePageMetadata } from "@/lib/seo";
import { getTranslations , setRequestLocale} from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { OrganizationSchema } from "@/components/seo/OrganizationSchema";
import dynamic from "next/dynamic";
import Hero from "@/components/home/Hero";
import MegaMenuHeader from "@/components/layout/MegaMenuHeader";

// All below-fold sections are dynamically imported — keeps initial bundle minimal
const About        = dynamic(() => import("@/components/home/About"));
const Equipment    = dynamic(() => import("@/components/home/Equipment"));
const Advantages   = dynamic(() => import("@/components/home/Advantages"));
const Doctors      = dynamic(() => import("@/components/home/Doctors"));
const ReviewsBlock = dynamic(() => import("@/components/reviews/ReviewsBlock"));
const HomeFaq      = dynamic(() => import("@/components/home/HomeFaq"));
const MediaCoverage = dynamic(() => import("@/components/home/MediaCoverage"));
const Contacts     = dynamic(() => import("@/components/home/Contacts"));
// ТЗ #16 §1.1–1.3 — conversion blocks. Each renders null when its CMS table is
// empty, so an unconfigured block costs nothing but the (lazy) chunk.
const BeforeAfterBlock = dynamic(() => import("@/components/before-after/BeforeAfterBlock"));
const Promotions   = dynamic(() => import("@/components/home/Promotions"));
const FinalCta     = dynamic(() => import("@/components/home/FinalCta"));
import { Link } from "@/i18n/navigation";
import Button from "@/components/ui/Button";
import { ChevronRight } from "lucide-react";

export const revalidate = 86400;

/** Labels for the "expand a clamped Google review" toggle, until eeat.reviewsMore/Less are seeded. */
const REVIEW_MORE_FALLBACK: Record<string, string> = {
  uk: "Читати повністю",
  ru: "Читать полностью",
  en: "Read full review",
};
const REVIEW_LESS_FALLBACK: Record<string, string> = {
  uk: "Згорнути",
  ru: "Свернуть",
  en: "Show less",
};

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const seo = await getStaticPageSeo(locale, "home");
  return generatePageMetadata({
    title: seo?.title || "",
    description: seo?.description || "",
    ogImage: seo?.ogImage,
    noindex: seo?.noindex,
    locale: locale as Locale,
    path: "/",
  });
}

export default async function HomePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const [
    data, tLabels, heroSlides, homepageAboutGallery, advantagesBentoItems,
    reviews, reviewsSummary, mediaMentions, beforeAfterCases, promotions, finalCta,
  ] = await Promise.all([
    getHomepageData(locale),
    getTranslations("labels"),
    getHeroSlides(locale),
    getGalleryItems("homepage_about", locale),
    getGalleryItems("advantages_bento", locale),
    getClinicReviews(5),
    getReviewsSummary(),
    getMediaMentions(locale),
    getBeforeAfterCases(HOMEPAGE_BEFORE_AFTER_KEY, locale),
    getPromotions(locale, { homeOnly: true }),
    getHomepageCta(locale),
  ]);

  return (
    <>
      <OrganizationSchema locale={locale} />
      {/* Sticky solid header — slides in once the hero scrolls past */}
      <MegaMenuHeader variant="solid" position="fixed" hideUntilScrollPastId="hero-end-sentinel" />
      <div className="flex flex-col gap-16 lg:gap-[120px]">
        <Hero data={data.hero} slides={heroSlides} />
        <div id="about"><About data={data.about} gallery={homepageAboutGallery} /></div>
        {promotions.length > 0 && (
          <div className="cv-auto">
            <Promotions promotions={promotions} locale={locale} />
          </div>
        )}
        <div id="equipment" className="cv-auto">
          <Equipment items={data.equipment} ui={data.ui.equipment} />
        </div>
        <div id="advantages" className="cv-auto">
          <Advantages bentoImage={advantagesBentoItems[0] ?? null} />
        </div>
        {beforeAfterCases.length > 0 && (
          <div className="cv-auto">
            <BeforeAfterBlock cases={beforeAfterCases} locale={locale} />
          </div>
        )}
        <div id="doctors" className="cv-auto">
          <Doctors doctors={data.doctors} ui={data.ui.doctors} detailsLabel={data.ui.equipment.details} />
          <div className="max-w-container mx-auto px-4 sm:px-6 lg:px-12 mt-6">
            <Link href="/doctors">
              <Button variant="outline" size="sm">
                {tLabels("allDoctors")}
                <ChevronRight className="w-3.5 h-3.5" />
              </Button>
            </Link>
          </div>
        </div>
        {reviews.length > 0 && (
          <div id="reviews" className="cv-auto">
            <ReviewsBlock
              reviews={reviews}
              // Fall back to the CMS "maps_url" so the "all reviews" link works
              // before the Places refresh has cached a googleMapsUri.
              summary={{
                ...reviewsSummary,
                profileUrl: reviewsSummary.profileUrl || data.settings.mapsUrl || null,
              }}
              heading={data.ui.eeat.reviewsHeading}
              countLabel={data.ui.eeat.reviewsCount}
              allReviewsLabel={data.ui.eeat.reviewsAll}
              // Fallbacks keep the toggle labelled if the DB seed hasn't run yet.
              moreLabel={data.ui.eeat.reviewsMore || REVIEW_MORE_FALLBACK[locale] || REVIEW_MORE_FALLBACK.uk}
              lessLabel={data.ui.eeat.reviewsLess || REVIEW_LESS_FALLBACK[locale] || REVIEW_LESS_FALLBACK.uk}
              locale={locale}
            />
          </div>
        )}
        <div id="faq" className="cv-auto">
          <HomeFaq />
        </div>
        {mediaMentions.length > 0 && (
          <div id="media" className="cv-auto">
            <MediaCoverage mentions={mediaMentions} locale={locale} />
          </div>
        )}
        <div id="contacts" className="cv-auto">
          <Contacts data={{ settings: data.settings, ui: data.ui.contacts }} />
        </div>
        {finalCta.isEnabled && (
          <div className="cv-auto">
            <FinalCta data={finalCta} />
          </div>
        )}
      </div>
    </>
  );
}
