import { describe, it, expect, vi } from "vitest";
vi.mock("@/lib/db/client", () => ({ sql: vi.fn(async () => []) }));
import { formatClinicFacts } from "./clinic-facts";

describe("formatClinicFacts", () => {
  const t = formatClinicFacts({
    doctors: [{ name: "Тест Лікар", role: "косметолог", specialties: ["ботулінотерапія"] }],
    services: [{ title: "Ботулінотерапія", priceFrom: "від 2 000", priceUnit: "грн" }],
    prices: [{ category: "Ін'єкції", name: "Ботокс, 1 од.", price: "120", currency: "грн" }],
  });
  it("uses the site's published hours and address", () => {
    expect(t).toContain("08:00–20:00");
    expect(t).not.toContain("09:00");
    expect(t).toContain("вул. Олеся Гончара, 12");
  });
  it("lists doctors, services and prices", () => {
    expect(t).toContain("- Тест Лікар — косметолог (ботулінотерапія)");
    expect(t).toContain("- Ботулінотерапія — від 2 000 грн");
    expect(t).toContain("[Ін'єкції]\n- Ботокс, 1 од. — 120 грн");
  });
});
