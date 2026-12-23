"use client";

/**
 * Site-wide booking form — name, phone and an "interested in" search
 * combobox grouped into Services / Doctors. Values are submitted via the
 * `submitBookingForm` server action which inserts a row into
 * `form_submissions` and fires a notification email via Resend.
 *
 * Intentionally quiet: labels above inputs, design-token colors, fast
 * CSS-only hover / focus / active transitions. No Framer-driven stagger,
 * ripples or shimmer — those were visibly laggy and didn't fit the
 * brand's restrained feel.
 */

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useTranslations, useLocale } from "next-intl";
import { Loader2 } from "lucide-react";
import { Link } from "@/i18n/navigation";
import Button from "@/components/ui/Button";
import SearchSelect from "@/components/ui/SearchSelect";
import DateTimePicker, { type PreferredSlot } from "@/components/ui/DateTimePicker";
import {
  listBookingOptions,
  submitBookingForm,
  type BookingOption,
  type BookingOptions,
} from "@/lib/actions/booking";
import { readCapturedUtms } from "@/lib/analytics/utm";
import { CTA_REGISTRY, type CtaKey } from "@/lib/cta-registry";

interface Props {
  initialInterest?: string;
  submitLabel?: React.ReactNode;
  className?: string;
  onSubmitted?: () => void;
  /** Identifies which CTA location opened this form — carried through to
   *  the submission so the admin email reads "Форма: Homepage hero" etc.
   *  Labels come from CTA_REGISTRY. */
  ctaKey?: CtaKey;
}

/* ── Phone input ───────────────────────────────────────────────────────
 *  Country-code chip (`+380`) sits to the left of the field — it's
 *  not editable, visually separated by a border, and the actual
 *  input only holds the 9 subscriber digits grouped as `XX XXX XX XX`
 *  while the user types. Native placeholder handles the "empty state"
 *  colouring (stone-on-champagne via `placeholder:text-stone`).
 *
 *  This is the pattern used by Stripe, Google Pay checkout, Revolut,
 *  etc. — clear separation between country code and local part, easy
 *  to validate, easy to paste into, no overlay tricks required.       */

/** Group typed digits into the Ukrainian local format `XX XXX XX XX`,
 *  stripping any country code / trunk-zero the visitor happens to
 *  paste so everything lands in the same shape. */
function formatPhoneLocal(raw: string): string {
  let d = (raw || "").replace(/\D+/g, "");
  if (d.startsWith("380")) d = d.slice(3);
  if (d.startsWith("0") && d.length === 10) d = d.slice(1);
  d = d.slice(0, 9);
  const parts = [d.slice(0, 2), d.slice(2, 5), d.slice(5, 7), d.slice(7, 9)].filter(Boolean);
  return parts.join(" ");
}

// Shared input class — champagne-dark surface, line border, taupe main
// focus ring. All transitions kept under 200ms so the field feels
// immediate rather than animated.
const fieldCls =
  "w-full px-4 py-3 rounded-[var(--radius-button)] bg-champagne-dark border border-line text-ink text-[15px] outline-none transition-colors duration-150 ease-out placeholder:text-stone hover:border-stone-light focus:border-main focus:ring-2 focus:ring-main/15";

export default function BookingForm({
  initialInterest = "", submitLabel, className, onSubmitted, ctaKey,
}: Props) {
  // Human-readable form label ("Homepage hero", "Service detail — final CTA")
  // — surfaced on the admin email and in the DB so ops can filter by source.
  const ctaLabel = useMemo(
    () => CTA_REGISTRY.find((e) => e.key === ctaKey)?.label,
    [ctaKey],
  );
  const t = useTranslations("ctaForm");
  const locale = useLocale();
  const [options, setOptions] = useState<BookingOptions | null>(null);
  const [name, setName] = useState("");
  // Only the local part (post-+380) lives in state, grouped as
  // `XX XXX XX XX`. The +380 chip is rendered separately in the JSX.
  const [phoneLocal, setPhoneLocal] = useState("");
  const [interests, setInterests] = useState<string[]>(initialInterest ? [initialInterest] : []);
  // Preferred appointment day / hour. Optional — an empty slot simply means
  // "call me and we'll find a time", which is what the form did before.
  const [preferred, setPreferred] = useState<PreferredSlot>({ date: null, time: null });
  const [interestLabels, setInterestLabels] = useState<Record<string, string>>({});
  // Per-field error messages — rendered inline under the offending input
  // so the visitor sees the nudge exactly where they need to act. `generic`
  // is reserved for the "something broke, retry" case from the server.
  const [errors, setErrors] = useState<{ name?: string; phone?: string; generic?: string }>({});
  const [success, setSuccess] = useState(false);
  const [pending, startTransition] = useTransition();
  const firstLoadFired = useRef(false);

  useEffect(() => {
    if (firstLoadFired.current) return;
    firstLoadFired.current = true;
    listBookingOptions(locale).then(setOptions).catch(() => setOptions({ services: [], doctors: [] }));
  }, [locale]);

  const allOptions: BookingOption[] = useMemo(
    () => (options ? [...options.services, ...options.doctors] : []),
    [options],
  );
  // Keep a map of value→label in sync so submissions carry the exact
  // display text the visitor saw, even if a slug later changes.
  useEffect(() => {
    if (!interests.length) { setInterestLabels({}); return; }
    setInterestLabels((prev) => {
      const next: Record<string, string> = {};
      for (const v of interests) {
        const match = allOptions.find((o) => o.value === v);
        next[v] = match?.label ?? prev[v] ?? v;
      }
      return next;
    });
  }, [interests, allOptions]);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // Client-side validation first — we know what the server is about
    // to check, no reason to force a round-trip for the obvious cases.
    const next: typeof errors = {};
    const cleanedName = name.trim();
    const phoneDigits = phoneLocal.replace(/\D+/g, "");
    if (cleanedName.length < 2) next.name = t("errorNameRequired");
    if (phoneDigits.length < 9) next.phone = t("errorPhoneRequired");
    if (next.name || next.phone) {
      setErrors(next);
      return;
    }
    setErrors({});

    startTransition(async () => {
      const labels = interests.map((v) => interestLabels[v] || v);
      const utms = readCapturedUtms();
      const res = await submitBookingForm({
        name: cleanedName,
        // Ship the digits only — server sanitizer will rebuild the
        // canonical "+380 (XX) XXX XX XX" mask for storage.
        phone: "+380" + phoneDigits,
        interestValues: interests,
        interestLabels: labels,
        preferredDate: preferred.date ?? undefined,
        preferredTime: preferred.time ?? undefined,
        pageUrl: typeof window !== "undefined" ? window.location.href : "",
        pageTitle: typeof document !== "undefined" ? document.title : undefined,
        referrer: typeof document !== "undefined" ? document.referrer || undefined : undefined,
        ctaKey,
        ctaLabel,
        utmSource: utms.utm_source,
        utmMedium: utms.utm_medium,
        utmCampaign: utms.utm_campaign,
        utmTerm: utms.utm_term,
        utmContent: utms.utm_content,
        locale,
      });
      if (!res.ok) {
        // Server rejected — map the error key back to the matching field.
        if (res.errorKey === "name") setErrors({ name: t("errorNameRequired") });
        else if (res.errorKey === "phone") setErrors({ phone: t("errorPhoneRequired") });
        else setErrors({ generic: t("errorGeneric") });
        return;
      }
      setSuccess(true);
      onSubmitted?.();
      if (typeof window !== "undefined") {
        (window.dataLayer = window.dataLayer || []).push({
          event: "booking_submitted",
          cta_location: ctaKey ?? "unknown",
          interest: interests.join(", "),
        });
      }
    });
  };

  if (success) {
    return (
      <div className={`flex flex-col items-center gap-4 py-10 text-center ${className || ""}`}>
        {/* Sequence:
              1) icon enters lower (where the text will eventually land)
              2) the checkmark path is drawn via strokeDashoffset
              3) icon translates up to its final slot
              4) copy blur-reveals in from below
           The delays chain so each step finishes before the next begins. */}
        {/* Disc + checkmark — CSS animations defined in globals.css */}
        <div
          className="success-disc shrink-0 rounded-full bg-main/10 border border-main/25 text-main flex items-center justify-center"
          style={{ width: 64, height: 64, aspectRatio: "1 / 1" }}
        >
          <svg
            width="38"
            height="38"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M5 12.5 L10 17.5 L19 7.5" className="success-checkmark" />
          </svg>
        </div>
        <p className="success-text body-l text-ink">{t("success")}</p>
      </div>
    );
  }

  const searchSelectOptions = options
    ? [
        ...options.services.map((s) => ({
          value: s.value, label: s.label, sub: s.sub, group: "service",
          rightText: s.rightText,
        })),
        ...options.doctors.map((d) => ({
          value: d.value, label: d.label, sub: d.sub, group: "doctor",
          rightImage: d.rightImage,
          rightImageFocalPoint: d.rightImageFocalPoint,
          rightImageScale: d.rightImageScale,
        })),
        // A free-text interest handed in by the caller (a promo pop-up, a blog
        // promo banner) matches no catalogue entry, so the select would hide it.
        // Listing it keeps it visible and removable.
        ...(initialInterest &&
        !initialInterest.includes(":") &&
        !options.services.some((s) => s.value === initialInterest) &&
        !options.doctors.some((d) => d.value === initialInterest)
          ? [{ value: initialInterest, label: initialInterest, group: "service" }]
          : []),
      ]
    : [];

  return (
    <form
      onSubmit={onSubmit}
      noValidate
      className={`flex flex-col gap-4 ${className || ""}`}
    >
      <Field label={t("name")} htmlFor="booking-name" error={errors.name} required>
        <input
          id="booking-name"
          type="text"
          value={name}
          // Strip digits as the visitor types — names don't have them
          // and the inline rule is less confusing than a post-submit
          // complaint. Cap stays at 100 chars.
          onChange={(e) => {
            setName(e.target.value.replace(/\d+/g, "").slice(0, 100));
            if (errors.name) setErrors((prev) => ({ ...prev, name: undefined }));
          }}
          autoComplete="name"
          maxLength={100}
          minLength={2}
          required
          placeholder={t("name")}
          aria-invalid={errors.name ? true : undefined}
          // borderColor inline for the same reason as the phone field — the
          // composite `border` utility in fieldCls would otherwise shade the
          // error red back out to the neutral line colour.
          style={errors.name ? { borderColor: "var(--color-error)" } : undefined}
          className={`${fieldCls} ${errors.name ? "focus:ring-error/20" : ""}`}
        />
      </Field>

      <Field label={t("phone")} htmlFor="booking-phone" error={errors.phone} required>
        <div
          // borderColor inline so the error state definitely wins over any
          // Tailwind specificity surprises with the composite `border` class.
          style={errors.phone ? { borderColor: "var(--color-error)" } : undefined}
          className={`group flex items-stretch rounded-[var(--radius-button)] bg-champagne-dark border transition-colors duration-150 ease-out ${
            errors.phone
              ? "focus-within:ring-2 focus-within:ring-error/20"
              : "border-line hover:border-stone-light focus-within:border-main focus-within:ring-2 focus-within:ring-main/15"
          }`}
        >
          <span
            className="inline-flex items-center text-ink text-[15px] select-none shrink-0"
            style={{ paddingLeft: 16, paddingRight: 3 }}
          >
            +380
          </span>
          <input
            id="booking-phone"
            type="tel"
            value={phoneLocal}
            onChange={(e) => {
              setPhoneLocal(formatPhoneLocal(e.target.value));
              if (errors.phone) setErrors((prev) => ({ ...prev, phone: undefined }));
            }}
            autoComplete="tel-national"
            inputMode="tel"
            placeholder="67 123 45 67"
            required
            aria-invalid={errors.phone ? true : undefined}
            style={{ paddingLeft: 4, paddingRight: 16 }}
            className="flex-1 min-w-0 py-3 bg-transparent text-ink text-[15px] outline-none placeholder:text-stone-light"
          />
        </div>
      </Field>

      <Field label={t("interestLabel")} htmlFor="booking-interest-label" isLabelId>
        <SearchSelect
          multiple
          options={searchSelectOptions}
          groupHeadings={[
            { key: "service", label: t("interestGroupServices") },
            { key: "doctor",  label: t("interestGroupDoctors") },
          ]}
          value={interests}
          onChange={(next) => setInterests(next)}
          placeholder={t("interestPlaceholder")}
          searchPlaceholder={t("interestSearchPlaceholder")}
          emptyLabel={t("interestEmpty")}
          clearLabel={t("interestClear")}
          labelId="booking-interest-label"
          disabled={!options}
        />
      </Field>

      <Field label={t("preferredLabel")} htmlFor="booking-preferred-label" isLabelId>
        <DateTimePicker
          value={preferred}
          onChange={setPreferred}
          locale={locale}
          labelId="booking-preferred-label"
          placeholder={t("preferredPlaceholder")}
          timeHeading={t("preferredTimeHeading")}
          timeHint={t("preferredTimeHint")}
          anyTimeLabel={t("preferredAnyTime")}
          clearLabel={t("interestClear")}
          prevMonthLabel={t("preferredPrevMonth")}
          nextMonthLabel={t("preferredNextMonth")}
        />
      </Field>

      {/* Generic error falls back to a banner when the server returns
          a non-field-specific failure (network flake, timeout, etc.). */}
      {errors.generic && (
        <p className="text-xs text-error bg-error-light rounded-[var(--radius-button)] px-3 py-2">{errors.generic}</p>
      )}

      <Button
        type="submit"
        variant="primary"
        size="md"
        disabled={pending}
        className="w-full justify-center"
      >
        {pending ? (
          <span className="inline-flex items-center gap-2">
            <Loader2 size={16} className="animate-spin" />
            {t("sendingLabel")}
          </span>
        ) : (
          submitLabel || t("submit")
        )}
      </Button>

      {/* Privacy consent — YMYL/medical-site requirement (E-E-A-T). The
          message carries a <link> tag rendered as an in-app Link to the
          privacy-policy legal doc; opens in a new tab so the form isn't lost. */}
      <p className="text-[12px] text-stone leading-snug text-center">
        {t.rich("privacyNote", {
          link: (chunks) => (
            <Link
              href="/legal/privacy-policy"
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2 hover:text-main transition-colors"
            >
              {chunks}
            </Link>
          ),
        })}
      </p>
    </form>
  );
}

/* ─── Stacked label + field helper ───────────────────────────────── */
function Field({
  label, htmlFor, isLabelId, children, error, required,
}: {
  label: string;
  htmlFor?: string;
  /** When true, pass `htmlFor` as an `id` on the label instead of `for` —
   *  used by the combobox which points to the label via aria-labelledby. */
  isLabelId?: boolean;
  children: React.ReactNode;
  /** Optional inline error — rendered in red below the field when set. */
  error?: string;
  /** Append a red asterisk to the label so required fields are clear
   *  at a glance (aria-hidden — `required` on the input carries the a11y). */
  required?: boolean;
}) {
  const labelProps = isLabelId ? { id: htmlFor } : { htmlFor };
  return (
    <div className="flex flex-col gap-1.5">
      <label {...labelProps} className="text-[13px] font-medium text-stone">
        {label}
        {required && (
          <span aria-hidden className="text-error ml-1">*</span>
        )}
      </label>
      {children}
      {error && (
        <p role="alert" className="text-[12px] text-error leading-snug">{error}</p>
      )}
    </div>
  );
}
