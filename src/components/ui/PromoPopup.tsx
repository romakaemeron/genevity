"use client";

/**
 * Site-wide promo pop-up (gift certificates, seasonal offers), managed at
 * /admin/settings/popups.
 *
 * Desktop: a centred dialog, photo left and copy right.
 * Mobile:  a vaul bottom drawer, photo on top, swipe down to dismiss.
 *
 * One pop-up per visit at most: the first live one, in admin order, that this
 * visitor has not dismissed within its snooze window. Dismissal is keyed by the
 * pop-up's version, so an edit in the admin shows it again. Dates are checked
 * here as well as in SQL because pages stay cached for up to a day.
 *
 * A button without a link swaps the copy for the booking form in place, so the
 * visitor never ends up with a modal stacked on a modal.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import { useLocale, useMessages, useTranslations } from "next-intl";
import { Dialog } from "@base-ui/react/dialog";
import { Drawer } from "vaul";
import { X } from "lucide-react";
import { Link } from "@/i18n/navigation";
import Button from "@/components/ui/Button";
import BookingForm from "@/components/ui/BookingForm";
import { useSiteSettings } from "@/components/providers/SiteSettingsProvider";
import type { PopupView } from "@/lib/db/queries/popups";

const SNOOZE_PREFIX = "genevity:popup:";
const SESSION_KEY = "genevity:popup:session";
const DESKTOP_QUERY = "(min-width: 768px)";
const EASE_OUT = "ease-[cubic-bezier(0.23,1,0.32,1)]";

/* ── helpers ───────────────────────────────────────────────────────────── */

function kyivToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Kyiv" }).format(new Date());
}

function isSnoozed(p: PopupView): boolean {
  try {
    const raw = localStorage.getItem(SNOOZE_PREFIX + p.id);
    if (!raw) return false;
    const s = JSON.parse(raw) as { v?: string; until?: number };
    return s.v === p.version && typeof s.until === "number" && s.until > Date.now();
  } catch {
    return false;
  }
}

function snooze(p: PopupView) {
  try {
    localStorage.setItem(
      SNOOZE_PREFIX + p.id,
      JSON.stringify({ v: p.version, until: Date.now() + p.snoozeDays * 86_400_000 }),
    );
  } catch { /* private mode: it just shows again next visit */ }
}

function track(event: string, p: PopupView, extra: Record<string, string> = {}) {
  (window.dataLayer = window.dataLayer || []).push({ event, popup_id: p.id, popup_title: p.title, ...extra });
}

function useIsDesktop(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(DESKTOP_QUERY);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => true,
  );
}

function readString(messages: Record<string, unknown>, path: string[]): string | undefined {
  let cur: unknown = messages;
  for (const k of path) cur = (cur as Record<string, unknown> | undefined)?.[k];
  return typeof cur === "string" && cur.trim() ? cur : undefined;
}

/* ── component ─────────────────────────────────────────────────────────── */

export default function PromoPopup({ popups }: { popups: PopupView[] }) {
  const [popup, setPopup] = useState<PopupView | null>(null);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"offer" | "form">("offer");
  const [submitted, setSubmitted] = useState(false);
  const isDesktop = useIsDesktop();
  const locale = useLocale();

  // Pick the pop-up and arm its timer once, after hydration.
  useEffect(() => {
    if (popups.length === 0) return;
    try {
      if (sessionStorage.getItem(SESSION_KEY)) return;
    } catch { /* ignore */ }

    const today = kyivToday();
    const next = popups.find(
      (p) =>
        (!p.validFrom || p.validFrom <= today) &&
        (!p.validUntil || p.validUntil >= today) &&
        !isSnoozed(p),
    );
    if (!next) return;

    let timer: ReturnType<typeof setTimeout>;
    const tryOpen = () => {
      // Never land on top of a booking modal or the search the visitor opened.
      const b = document.body.classList;
      if (b.contains("modal-open") || b.contains("nav-open") || document.hidden) {
        timer = setTimeout(tryOpen, 2000);
        return;
      }
      try { sessionStorage.setItem(SESSION_KEY, next.id); } catch { /* ignore */ }
      setPopup(next);
      setOpen(true);
      track("popup_view", next);
    };
    timer = setTimeout(tryOpen, Math.max(0, next.delaySeconds) * 1000);
    return () => clearTimeout(timer);
  }, [popups]);

  // Floating widgets and the cookie banner hide while the pop-up is up (globals.css).
  useEffect(() => {
    if (!open) return;
    document.body.classList.add("promo-popup-open");
    return () => document.body.classList.remove("promo-popup-open");
  }, [open]);

  const close = useCallback(() => {
    setOpen(false);
    if (popup) {
      snooze(popup);
      if (!submitted) track("popup_close", popup, { popup_step: view });
    }
  }, [popup, submitted, view]);

  if (!popup) return null;

  const onOpenChange = (next: boolean) => { if (!next) close(); };
  const content = (
    <PopupBody
      popup={popup}
      view={view}
      onBook={() => {
        track("popup_click", popup, { popup_action: "booking" });
        snooze(popup);
        setView("form");
      }}
      onSubmitted={() => setSubmitted(true)}
      submitted={submitted}
      compact={!isDesktop}
    />
  );

  if (isDesktop) {
    return (
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <Dialog.Backdrop
            className={`fixed inset-0 z-[1000] bg-black/60 transition-opacity duration-250 ${EASE_OUT} data-[starting-style]:opacity-0 data-[ending-style]:opacity-0 data-[ending-style]:duration-150`}
          />
          <Dialog.Popup
            className={`fixed left-1/2 top-1/2 z-[1001] grid max-h-[calc(100dvh-48px)] w-[min(900px,calc(100vw-48px))] -translate-x-1/2 -translate-y-1/2 grid-cols-[minmax(0,8fr)_minmax(0,7fr)] overflow-hidden rounded-[var(--radius-card)] bg-champagne shadow-2xl outline-none transition-[opacity,scale] duration-300 ${EASE_OUT} data-[starting-style]:scale-[0.96] data-[starting-style]:opacity-0 data-[ending-style]:scale-[0.98] data-[ending-style]:opacity-0 data-[ending-style]:duration-150`}
          >
            <div className="relative min-h-[420px] bg-champagne-dark">
              {popup.imageUrl && (
                <Image
                  src={popup.imageUrl}
                  alt=""
                  fill
                  sizes="480px"
                  className="object-cover"
                  style={{ objectPosition: popup.imageFocalPoint }}
                  priority
                />
              )}
            </div>
            <div className="relative overflow-y-auto">
              <Dialog.Close
                aria-label={closeLabel(locale)}
                className="absolute right-4 top-4 z-10 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full bg-champagne-dark text-ink transition-[background-color,scale] duration-150 ease-out hover:bg-champagne-darker active:scale-[0.94]"
              >
                <X className="h-4 w-4" />
              </Dialog.Close>
              <div className="flex min-h-full flex-col justify-center gap-6 px-9 py-11">
                <Dialog.Title className="sr-only">{popup.title}</Dialog.Title>
                {content}
              </div>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }

  const mobileImage = popup.imageMobileUrl || popup.imageUrl;
  const mobileFocal = popup.imageMobileUrl ? popup.imageMobileFocalPoint : popup.imageFocalPoint;

  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange} repositionInputs={false}>
      <Drawer.Portal>
        <Drawer.Overlay className="fixed inset-0 z-[1000] bg-black/60" />
        <Drawer.Content className="fixed inset-x-0 bottom-0 z-[1001] flex max-h-[92dvh] flex-col overflow-hidden rounded-t-[20px] bg-champagne outline-none">
          <Drawer.Title className="sr-only">{popup.title}</Drawer.Title>
          <Drawer.Description className="sr-only">{popup.textMobile}</Drawer.Description>
          {view === "offer" && mobileImage ? (
            <div className="relative h-[min(36dvh,280px)] shrink-0 bg-champagne-dark">
              <Image
                src={mobileImage}
                alt=""
                fill
                sizes="100vw"
                className="object-cover"
                style={{ objectPosition: mobileFocal }}
                priority
              />
              <Drawer.Handle className="!absolute !left-1/2 !top-2.5 !-translate-x-1/2 !bg-white/90 !shadow-[0_0_6px_rgba(0,0,0,0.45)]" />
              <MobileClose onClick={close} label={closeLabel(locale)} light />
            </div>
          ) : (
            <div className="relative h-12 shrink-0">
              <Drawer.Handle className="!absolute !left-1/2 !top-2.5 !-translate-x-1/2 !bg-stone-lighter" />
              <MobileClose onClick={close} label={closeLabel(locale)} />
            </div>
          )}
          <div className="overflow-y-auto px-5 pt-5 pb-[max(20px,env(safe-area-inset-bottom))]">
            {content}
          </div>
        </Drawer.Content>
      </Drawer.Portal>
    </Drawer.Root>
  );
}

/* ── pieces ────────────────────────────────────────────────────────────── */

function closeLabel(locale: string): string {
  return locale === "en" ? "Close" : locale === "ru" ? "Закрыть" : "Закрити";
}

function MobileClose({ onClick, label, light }: { onClick: () => void; label: string; light?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={`absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full transition-[scale] duration-150 ease-out active:scale-[0.94] ${
        light ? "bg-black/45 text-white backdrop-blur-sm" : "bg-champagne-dark text-ink"
      }`}
    >
      <X className="h-4 w-4" />
    </button>
  );
}

function PopupBody({
  popup, view, onBook, onSubmitted, submitted, compact,
}: {
  popup: PopupView;
  view: "offer" | "form";
  onBook: () => void;
  onSubmitted: () => void;
  submitted: boolean;
  compact: boolean;
}) {
  const settings = useSiteSettings();
  const t = useTranslations("ctaForm");
  const messages = useMessages() as Record<string, unknown>;
  const phone = settings?.phone1?.trim();
  const tel = phone ? `tel:${phone.replace(/[^\d+]/g, "")}` : "";
  const bodyRef = useRef<HTMLDivElement>(null);

  // Keep focus inside the popup when the copy swaps for the form.
  useEffect(() => {
    if (view === "form") bodyRef.current?.querySelector<HTMLElement>("input, button")?.focus({ preventScroll: true });
  }, [view]);

  if (view === "form") {
    const title = readString(messages, ["cta", "promoPopup", "modalTitle"]) || t("modalTitle");
    const subtitle = readString(messages, ["cta", "promoPopup", "modalSubtitle"]) || t("modalSubtitle");
    const submitLabel = readString(messages, ["cta", "promoPopup", "submitLabel"]) || t("submit");
    return (
      <div ref={bodyRef} className="flex flex-col gap-5">
        {!submitted && (
          <div className="flex flex-col gap-1">
            <h3 className="heading-3 text-ink">{title}</h3>
            <p className="body-m text-stone">{subtitle}</p>
          </div>
        )}
        <BookingForm
          initialInterest={popup.interest}
          submitLabel={submitLabel}
          ctaKey="promoPopup"
          onSubmitted={onSubmitted}
        />
      </div>
    );
  }

  const text = compact ? popup.textMobile : popup.text;
  // Same look as <Button size="lg">, but as anchors: Button drops onClick when it gets an href.
  const btn = "btn-press inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-button)] px-9 py-4 text-base font-medium cursor-pointer";
  const btnPrimary = `${btn} bg-main text-champagne hover:bg-main-dark`;
  const btnOutline = `${btn} border border-main text-black hover:bg-main hover:text-champagne`;

  return (
    <div ref={bodyRef} className={`flex flex-col ${compact ? "gap-4" : "gap-6"}`}>
      {!compact && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/brand/LogoFullDark.svg" alt="GENEVITY" className="h-6 w-auto self-start" />
      )}
      <div className="flex flex-col gap-2.5">
        {popup.eyebrow && !compact && (
          <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-main">{popup.eyebrow}</span>
        )}
        <h2 className={`${compact ? "heading-3 !text-[28px]" : "heading-2 !text-[36px]"} leading-[1.08] text-ink [overflow-wrap:break-word]`}>{popup.title}</h2>
        {text && <p className={`${compact ? "body-m" : "body-l"} whitespace-pre-line text-stone`}>{text}</p>}
      </div>

      {popup.chips.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {popup.chips.map((c) => (
            <li
              key={c}
              className="rounded-full border border-main-lighter px-3.5 py-1.5 text-[13px] font-medium whitespace-nowrap text-ink"
            >
              {c}
            </li>
          ))}
        </ul>
      )}

      {(popup.ctaLabel || (popup.showPhone && phone)) && (
        <div className="flex flex-col gap-2.5 pt-1">
          {popup.ctaLabel &&
            (popup.ctaHref ? (
              <Link
                href={popup.ctaHref}
                className={btnPrimary}
                onClick={() => { track("popup_click", popup, { popup_action: "link" }); snooze(popup); }}
              >
                {popup.ctaLabel}
              </Link>
            ) : (
              <Button size="lg" className="w-full" onClick={onBook}>
                {popup.ctaLabel}
              </Button>
            ))}
          {popup.showPhone && phone && (
            <a
              href={tel}
              // Binotel call tracking swaps numbers on links carrying this class.
              className={`binct-phone-number-1 ${btnOutline}`}
              onClick={() => { track("popup_click", popup, { popup_action: "phone" }); snooze(popup); }}
            >
              {phone}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
