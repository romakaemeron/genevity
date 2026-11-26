import { sendTelegram } from "@/lib/telegram";

/**
 * The `admin.` host rewrites `/calls/*` to `/admin/calls/*` (src/proxy.ts), so the short link is the
 * canonical one. The text carries a link only: no patient data, no quotes, no phone numbers.
 */
export const CALLS_ADMIN_BASE_URL = "https://admin.genevity.com.ua/calls";

export function redFlagMessage(callId: string): string {
  return `⚠️ Червоний прапорець у дзвінку: <a href="${CALLS_ADMIN_BASE_URL}/${callId}">відкрити</a>`;
}

export async function notifyRedFlag(callId: string): Promise<void> {
  await sendTelegram({ text: redFlagMessage(callId) });
}
