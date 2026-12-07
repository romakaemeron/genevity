import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/telegram", () => ({ sendTelegram: vi.fn(async () => ({ ok: true })) }));
import { notifyRedFlag } from "./notify";
import { sendTelegram } from "@/lib/telegram";

describe("notifyRedFlag", () => {
  it("sends a link to the call page and nothing else", async () => {
    await notifyRedFlag("abc-123");
    const { text } = vi.mocked(sendTelegram).mock.calls[0][0];
    expect(text).toBe(
      '⚠️ Червоний прапорець у дзвінку: <a href="https://admin.genevity.com.ua/calls/abc-123">відкрити</a>',
    );
  });
});
