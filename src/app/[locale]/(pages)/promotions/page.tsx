import { setRequestLocale } from "next-intl/server";
import type { Locale } from "@/i18n/routing";
import { getStaticPage, getStaticPageSeo, getUiStringsData } from "@/lib/db/queries";
import { getPromotions } from "@/lib/db/queries/promotions";
import { generatePageMetadata } from "@/lib/seo";
import MegaMenuHeader from "@/components/layout/MegaMenuHeader";
import PromotionsPage from "@/components/pages/PromotionsPage";
import { PROMOTIONS_COPY } from "@/lib/promotions-copy";

// Hourly, so an offer that ends today does not linger until tomorrow night.
export const revalidate = 3600;

type Params = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Params) {
  const { locale } = await params;
  setRequestLocale(locale);
  const seo = await getStaticPageSeo(locale, "promotions");
  const copy = PROMOTIONS_COPY[locale as Locale] ?? PROMOTIONS_COPY.ua;
  return generatePageMetadata({
    title: seo?.title || copy.seoTitle,
    description: seo?.description || copy.seoDescription,
    ogImage: seo?.ogImage,
    noindex: seo?.noindex,
    locale: locale as Locale,
    path: "/promotions",
  });
}

export default async function Page({ params }: Params) {
  const { locale } = await params;
  setRequestLocale(locale);
  const [page, promotions, ui] = await Promise.all([
    getStaticPage(locale, "promotions"),
    getPromotions(locale),
    getUiStringsData(locale),
  ]);
  // Labels are edited at /admin/pages/promotions; the built-in copy is the fallback.
  const texts = (ui as unknown as Record<string, unknown>).promotionsPage as Record<string, string> | undefined;

  return (
    <>
      <MegaMenuHeader variant="solid" position="fixed" />
      <PromotionsPage
        promotions={promotions}
        heading={page?.h1}
        intro={page?.summary}
        texts={texts}
        locale={locale as Locale}
      />
    </>
  );
}
