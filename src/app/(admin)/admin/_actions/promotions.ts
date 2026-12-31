"use server";

/** ТЗ #16 §1.2 — server actions behind the "Акції" editor. */

import { requireSession } from "./auth";
import { processAndUploadImage } from "./upload";
import { logChange } from "@/lib/audit";
import { revalidateWholeSite } from "@/lib/revalidate-site";
import { adminSavePromotions, type PromotionInput } from "@/lib/db/queries/promotions";

export async function uploadPromotionImage(formData: FormData): Promise<{ url: string }> {
  await requireSession();
  const file = formData.get("file") as File;
  const url = await processAndUploadImage(file, "promotions", { maxDim: 1400 });
  if (!url) throw new Error("No file");
  return { url };
}

export async function savePromotions(items: PromotionInput[]): Promise<{ ok: true }> {
  await requireSession();
  await adminSavePromotions(items);
  // Offers appear on /promotions, the homepage and inside blog articles.
  revalidateWholeSite();
  await logChange({
    action: "update",
    entityType: "promotions",
    entityId: "site",
    entityLabel: "Акції",
    after: { promotions: items.length },
  });
  return { ok: true };
}
