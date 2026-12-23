"use server";

/** Server actions behind the site-wide pop-ups editor (/admin/settings/popups). */

import { requireSession } from "./auth";
import { processAndUploadImage } from "./upload";
import { logChange } from "@/lib/audit";
import { revalidateWholeSite } from "@/lib/revalidate-site";
import { adminSavePopups, type PopupInput } from "@/lib/db/queries/popups";

export async function uploadPopupImage(formData: FormData): Promise<{ url: string }> {
  await requireSession();
  const file = formData.get("file") as File;
  const url = await processAndUploadImage(file, "popups", { maxDim: 1400 });
  if (!url) throw new Error("No file");
  return { url };
}

export async function savePopups(items: PopupInput[]): Promise<{ ok: true }> {
  await requireSession();
  await adminSavePopups(items);
  // The pop-up is mounted in the locale layout, so every cached page carries it.
  revalidateWholeSite();
  await logChange({
    action: "update",
    entityType: "site_popups",
    entityId: "site",
    entityLabel: "Поп-апи на сайті",
    after: { popups: items.length },
  });
  return { ok: true };
}
