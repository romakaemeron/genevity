import Image from "next/image";
import { ChevronRight } from "lucide-react";
import { Link } from "@/i18n/navigation";
import ArticleBody from "@/components/blog/ArticleBody";
import BookingCTA from "@/components/ui/BookingCTA";
import BookingForm from "@/components/ui/BookingForm";
import { getServicesBySlugs } from "@/lib/db/queries";
import { getPromotions, type PromotionView } from "@/lib/db/queries/promotions";
import { isPreOptimized } from "@/lib/image-src";
import { splitArticle, type CtaBlock, type ServicesBlock } from "@/lib/blog-blocks";

/**
 * ТЗ #23 §2–3 — renders an article body with the editor's in-content blocks
 * (recommended services, CTA button / inline form / promotion banner) in
 * place. Prose runs between blocks keep the regular ArticleBody styling.
 *
 * Everything the blocks need is fetched in two queries for the whole article,
 * however many blocks it has.
 */

const COPY = {
  ua: {
    services: "Рекомендовані процедури",
    learnMore: "Детальніше",
    ctaHeading: "Запишіться на консультацію до лікаря без черг, у зручний для вас час",
    ctaButton: "Записатися на прийом",
    formHeading: "Залишилися питання?",
    formText: "Залиште контакти — адміністратор зателефонує, відповість на запитання та підбере зручний час візиту.",
    promoBook: "Записатися за акцією",
    until: "Діє до",
  },
  ru: {
    services: "Рекомендуемые процедуры",
    learnMore: "Подробнее",
    ctaHeading: "Запишитесь на консультацию к врачу без очередей, в удобное для вас время",
    ctaButton: "Записаться на приём",
    formHeading: "Остались вопросы?",
    formText: "Оставьте контакты — администратор перезвонит, ответит на вопросы и подберёт удобное время визита.",
    promoBook: "Записаться по акции",
    until: "Действует до",
  },
  en: {
    services: "Recommended treatments",
    learnMore: "Learn more",
    ctaHeading: "Book a consultation with a doctor at a time that suits you, no queues",
    ctaButton: "Book an appointment",
    formHeading: "Still have questions?",
    formText: "Leave your details — our administrator will call you back, answer your questions and find a convenient time.",
    promoBook: "Book this offer",
    until: "Valid until",
  },
} as const;

type Copy = (typeof COPY)[keyof typeof COPY];

function formatDate(iso: string, locale: string): string {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return "";
  const tag = locale === "ru" ? "ru-RU" : locale === "en" ? "en-US" : "uk-UA";
  return d.toLocaleDateString(tag, { day: "numeric", month: "long", year: "numeric" });
}

export default async function ArticleContent({ html, locale }: { html: string; locale: string }) {
  const segments = splitArticle(html);
  const hasBlocks = segments.some((s) => s.kind !== "html");
  if (!hasBlocks) return <ArticleBody html={html} />;

  const t = COPY[locale as keyof typeof COPY] ?? COPY.ua;
  const slugs = [...new Set(segments.flatMap((s) => (s.kind === "services" ? s.services : [])))];
  const needsPromos = segments.some((s) => s.kind === "cta" && s.variant === "promo");

  const [services, promotions] = await Promise.all([
    slugs.length ? getServicesBySlugs(locale, slugs) : Promise.resolve([]),
    needsPromos ? getPromotions(locale) : Promise.resolve([] as PromotionView[]),
  ]);
  const serviceBySlug = new Map(services.map((s) => [s.slug, s]));
  const promoById = new Map(promotions.map((p) => [p.id, p]));

  return (
    <>
      {segments.map((seg, i) => {
        if (seg.kind === "html") return <ArticleBody key={i} html={seg.html} />;
        if (seg.kind === "services") {
          // In the editor's order; slugs of deleted services are skipped.
          const cards = seg.services.map((s) => serviceBySlug.get(s)).filter((s) => s !== undefined);
          return <ServicesGrid key={i} block={seg} cards={cards} t={t} />;
        }
        if (seg.variant === "promo") {
          const promo = promoById.get(seg.promo);
          // An expired or unpublished offer silently drops out of every article.
          return promo ? <PromoBanner key={i} promo={promo} t={t} locale={locale} /> : null;
        }
        if (seg.variant === "form") return <InlineForm key={i} block={seg} t={t} />;
        return <CtaStrip key={i} block={seg} t={t} />;
      })}
    </>
  );
}

type ServiceCard = Awaited<ReturnType<typeof getServicesBySlugs>>[number];

function serviceHref(s: ServiceCard) {
  return s.slug === s.categorySlug ? `/services/${s.categorySlug}` : `/services/${s.categorySlug}/${s.slug}`;
}

function ServicesGrid({ block, cards, t }: { block: ServicesBlock; cards: ServiceCard[]; t: Copy }) {
  if (!cards.length) return null;
  return (
    <aside className="my-10" aria-label={block.heading || t.services}>
      <p className="heading-3 text-black mb-5">{block.heading || t.services}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {cards.map((s) => (
          <Link
            key={s._id}
            href={serviceHref(s)}
            className="group flex flex-col overflow-hidden rounded-[var(--radius-card)] bg-champagne-dark hover:bg-champagne-darker transition-colors"
          >
            {s.cardImage && (
              <div className="relative aspect-[4/3] bg-champagne-darker">
                <Image
                  src={s.cardImage}
                  unoptimized={isPreOptimized(s.cardImage)}
                  alt={s.title}
                  title={s.title}
                  fill
                  className="object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                  sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 300px"
                />
              </div>
            )}
            <div className="flex flex-1 flex-col gap-1.5 p-4">
              <span className="body-strong text-black group-hover:text-main transition-colors">{s.title}</span>
              {s.priceFrom && <span className="body-s text-main">{s.priceFrom}</span>}
              <span className="mt-auto pt-2 inline-flex items-center gap-1 body-s text-main">
                {t.learnMore}
                <ChevronRight className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
              </span>
            </div>
          </Link>
        ))}
      </div>
    </aside>
  );
}

function CtaStrip({ block, t }: { block: CtaBlock; t: Copy }) {
  return (
    <aside className="my-10 flex flex-col gap-5 rounded-[var(--radius-card)] bg-champagne-dark p-6 sm:p-8 md:flex-row md:items-center md:justify-between">
      <div className="flex flex-col gap-2 md:max-w-[60%]">
        <p className="heading-3 text-black text-balance">{block.heading || t.ctaHeading}</p>
        {block.text && <p className="body-m text-black-60">{block.text}</p>}
      </div>
      <BookingCTA ctaKey="blogInlineCta" variant="primary" size="lg" className="shrink-0 self-start md:self-auto">
        {block.button || t.ctaButton}
      </BookingCTA>
    </aside>
  );
}

function InlineForm({ block, t }: { block: CtaBlock; t: Copy }) {
  return (
    <aside className="my-10 grid grid-cols-1 gap-6 rounded-[var(--radius-card)] bg-main p-6 sm:p-8 lg:grid-cols-2 lg:gap-10">
      <div className="flex flex-col gap-3">
        <p className="heading-2 text-champagne text-balance">{block.heading || t.formHeading}</p>
        <p className="body-m text-champagne/75 leading-relaxed">{block.text || t.formText}</p>
      </div>
      <div className="rounded-[var(--radius-card)] bg-champagne p-5 sm:p-6">
        <BookingForm ctaKey="blogInlineForm" submitLabel={block.button || undefined} />
      </div>
    </aside>
  );
}

function PromoBanner({ promo, t, locale }: { promo: PromotionView; t: Copy; locale: string }) {
  return (
    <aside className="my-10 grid grid-cols-1 overflow-hidden rounded-[var(--radius-card)] bg-champagne-dark md:grid-cols-[1fr_minmax(0,42%)]">
      <div className="flex flex-col gap-3 p-6 sm:p-8">
        {promo.badge && (
          <span className="self-start rounded-full bg-main px-3 py-1 text-[12px] font-semibold uppercase tracking-wider text-champagne">
            {promo.badge}
          </span>
        )}
        <p className="heading-2 text-black text-balance">{promo.title}</p>
        {promo.description && <p className="body-m text-black-70 leading-relaxed">{promo.description}</p>}
        {promo.validUntil && (
          <p className="body-s text-black-50">{t.until}&nbsp;{formatDate(promo.validUntil, locale)}</p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <BookingCTA ctaKey="blogPromo" variant="primary" size="md" initialInterest={promo.title}>
            {t.promoBook}
          </BookingCTA>
          {promo.ctaHref && (
            <Link
              href={promo.ctaHref}
              className="group inline-flex items-center gap-1.5 body-strong text-main hover:text-main-dark transition-colors"
            >
              {promo.ctaLabel || t.learnMore}
              <ChevronRight size={16} className="transition-transform group-hover:translate-x-0.5" />
            </Link>
          )}
        </div>
        {promo.terms && <p className="body-s text-black-40 leading-relaxed">{promo.terms}</p>}
      </div>
      {promo.imageUrl && (
        <div className="relative min-h-[220px] bg-champagne-darker">
          <Image
            src={promo.imageUrl}
            unoptimized={isPreOptimized(promo.imageUrl)}
            alt={promo.title}
            title={promo.title}
            fill
            sizes="(max-width: 768px) 100vw, 380px"
            className="object-cover"
            style={{ objectPosition: promo.imageFocalPoint }}
          />
        </div>
      )}
    </aside>
  );
}
