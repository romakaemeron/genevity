import Image from "next/image";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import type { PromotionView } from "@/lib/db/queries/promotions";
import { PROMOTIONS_COPY } from "@/lib/promotions-copy";
import Breadcrumbs from "@/components/ui/Breadcrumbs";
import BookingCTA from "@/components/ui/BookingCTA";
import ClinicPhoneLink from "@/components/ui/ClinicPhoneLink";

/** "2027-01-07" → "07.01.2027" */
const fmtDate = (ymd: string) => ymd.split("-").reverse().join(".");

// <Button size="lg"> as a locale-aware link (Button's own href skips the /ru and /en prefix).
const linkButton =
  "btn-press inline-flex items-center justify-center whitespace-nowrap rounded-[var(--radius-button)] bg-main px-9 py-4 text-base font-medium text-champagne hover:bg-main-dark";

export default function PromotionsPage({
  promotions, heading, intro, texts, locale,
}: {
  promotions: PromotionView[];
  heading?: string;
  intro?: string;
  texts?: Record<string, string>;
  locale: Locale;
}) {
  const copy = PROMOTIONS_COPY[locale] ?? PROMOTIONS_COPY.ua;
  const t = (key: keyof typeof copy): string => texts?.[key]?.trim() || copy[key];

  return (
    <>
      <section className="bg-champagne">
        <div className="max-w-container mx-auto px-4 sm:px-6 lg:px-12 pt-header pb-10 lg:pb-14">
          <Breadcrumbs
            items={[{ label: t("home"), href: "/" }, { label: t("crumb"), href: "/promotions" }]}
            locale={locale}
          />
          <h1 className="heading-1 text-black mt-6">{heading || copy.h1}</h1>
          <p className="body-l text-black-60 mt-4 max-w-[640px]">{intro || copy.intro}</p>
        </div>
      </section>

      <section className="max-w-container mx-auto px-4 sm:px-6 lg:px-12 pb-16 lg:pb-[120px]">
        {promotions.length === 0 ? (
          <div className="flex flex-col items-start gap-6 rounded-[var(--radius-card)] bg-champagne-dark p-6 sm:p-10">
            <p className="body-l text-black-60 max-w-[560px]">{t("empty")}</p>
            <div className="flex flex-wrap gap-3">
              <Link href="/services" className={linkButton}>{t("services")}</Link>
              <ClinicPhoneLink />
            </div>
          </div>
        ) : (
          <ul className="flex flex-col gap-8 lg:gap-12">
            {promotions.map((p, i) => {
              const eyebrow = p.badge || (p.validUntil ? `${t("until")} ${fmtDate(p.validUntil)}` : "");
              return (
                <li
                  key={p.id}
                  id={`offer-${p.id}`}
                  className={`grid scroll-mt-28 overflow-hidden rounded-[var(--radius-card)] bg-champagne-dark ${p.imageUrl ? "md:grid-cols-2 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]" : ""}`}
                >
                  {p.imageUrl && (
                    // 4:5 like the poster artwork, so text on it is never cropped.
                    <div className="relative aspect-[4/5] self-start bg-champagne-darker">
                      <Image
                        src={p.imageUrl}
                        alt={p.title}
                        title={p.title}
                        fill
                        priority={i === 0}
                        sizes="(max-width: 768px) 100vw, (max-width: 1024px) 50vw, 520px"
                        className="object-cover"
                        style={{ objectPosition: p.imageFocalPoint }}
                      />
                    </div>
                  )}
                  <div className="flex flex-col justify-center gap-6 p-6 sm:p-10 lg:p-14">
                    <div className="flex flex-col gap-3">
                      {eyebrow && (
                        <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-main">{eyebrow}</span>
                      )}
                      <h2 className="heading-2 text-ink [overflow-wrap:break-word]">{p.title}</h2>
                      {p.description && (
                        <p className="body-l whitespace-pre-line text-stone max-w-[560px]">{p.description}</p>
                      )}
                    </div>
                    {p.chips.length > 0 && (
                      <ul className="flex flex-wrap gap-2">
                        {p.chips.map((c) => (
                          <li key={c} className="rounded-full border border-main-lighter px-3.5 py-1.5 text-[13px] font-medium whitespace-nowrap text-ink">
                            {c}
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                      {p.ctaHref ? (
                        <Link href={p.ctaHref} className={linkButton}>{p.ctaLabel || t("details")}</Link>
                      ) : (
                        <BookingCTA ctaKey="promotionsPage" size="lg" initialInterest={p.interest}>
                          {p.ctaLabel || t("book")}
                        </BookingCTA>
                      )}
                      <ClinicPhoneLink />
                    </div>
                    {p.terms && <p className="body-s text-black-40 leading-relaxed">{p.terms}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
