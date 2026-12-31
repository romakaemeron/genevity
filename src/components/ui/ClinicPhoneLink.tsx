"use client";

import { useSiteSettings } from "@/components/providers/SiteSettingsProvider";

/** Outline button with the clinic phone from site settings; renders nothing when it is not set. */
export default function ClinicPhoneLink() {
  const phone = useSiteSettings()?.phone1?.trim();
  if (!phone) return null;
  return (
    <a
      href={`tel:${phone.replace(/[^\d+]/g, "")}`}
      // Binotel call tracking swaps numbers on links carrying this class.
      className="binct-phone-number-1 btn-press inline-flex items-center justify-center whitespace-nowrap rounded-[var(--radius-button)] border border-main px-9 py-4 text-base font-medium text-black hover:bg-main hover:text-champagne"
    >
      {phone}
    </a>
  );
}
