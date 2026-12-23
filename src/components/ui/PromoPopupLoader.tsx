"use client";

import dynamic from "next/dynamic";
import type { PopupView } from "@/lib/db/queries/popups";

// The pop-up opens after a delay and never renders on the server, so its code
// (vaul, the dialog, the booking form) stays out of the first-load bundle.
const PromoPopup = dynamic(() => import("./PromoPopup"), { ssr: false });

export default function PromoPopupLoader({ popups }: { popups: PopupView[] }) {
  if (popups.length === 0) return null;
  return <PromoPopup popups={popups} />;
}
