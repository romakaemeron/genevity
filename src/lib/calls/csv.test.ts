import { describe, expect, it } from "vitest";
import { adminStrings } from "@/app/(admin)/admin/_i18n/strings";
import { buildCallsCsv, csvCell } from "./csv";

describe("csvCell", () => {
  it("quotes separators, quotes and newlines", () => {
    expect(csvCell('a;b "c"\nd')).toBe('"a;b ""c""\nd"');
    expect(csvCell(42)).toBe("42");
    expect(csvCell(null)).toBe("");
  });
  it("neutralises formulas", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(csvCell("-1")).toBe("'-1");
  });
});

describe("buildCallsCsv", () => {
  it("writes the spec columns with Kyiv time and Ukrainian labels", () => {
    const csv = buildCallsCsv([{
      startedAt: new Date("2026-12-01T08:05:00Z"), direction: "in", operatorName: "Ірина", attributionMethod: "greeting",
      callType: "in_booking", outcome: "booked", score: 82, introducedName: true, verdict: "Записала на 3.12", externalNumber: "0671234567",
    }], adminStrings.uk.callsSection);
    expect(csv.startsWith("﻿")).toBe(true);
    const [header, row] = csv.slice(1).trim().split("\r\n");
    expect(header).toBe("Дата (Київ);Напрямок;Оператор;Як визначено оператора;Тип;Результат;Оцінка;Назвала ім'я;Висновок;Телефон");
    expect(row).toBe("2026-12-01 10:05;Вхідний;Ірина;За привітанням;Запис;Записаний;82;так;Записала на 3.12;0671234567");
  });
});

describe("buildCallsCsv truncation", () => {
  it("ends with a note row when the export was capped", () => {
    const csv = buildCallsCsv([], adminStrings.uk.callsSection, { truncatedAt: 20000 });
    const lines = csv.slice(1).trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("20000");
  });
  it("adds no note otherwise", () => {
    expect(buildCallsCsv([], adminStrings.uk.callsSection).slice(1).trim().split("\r\n")).toHaveLength(1);
  });
});
