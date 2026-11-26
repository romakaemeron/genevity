import { describe, it, expect } from "vitest";
import { matchAlias, shiftCandidatesAt, resolveOperator } from "./attribution";
import type { Operator, Shift, ShiftOverride, LineAssignment } from "./types";

const iryna: Operator = { id: "iryna", name: "Ірина", aliases: ["Іра", "Ира"], role: "admin", active: true };
const olga: Operator = { id: "olga", name: "Ольга", aliases: ["Оля"], role: "admin", active: true };
const nina: Operator = { id: "nina", name: "Ніна", aliases: [], role: "nurse", active: true };
const gone: Operator = { id: "gone", name: "Галина", aliases: ["Галя"], role: "admin", active: false };
const ops = [iryna, olga, nina, gone];

const MON = "2026-11-30T07:30:00Z"; // Mon 09:30 Kyiv
const mon = (id: string, start = "09:00", end = "18:00"): Shift => ({ operatorId: id, weekday: 1, start, end });

function base(over: Partial<Parameters<typeof resolveOperator>[0]> = {}): Parameters<typeof resolveOperator>[0] {
  return {
    manualOperatorId: null, line: "L1", at: new Date(MON), heardName: null, speakerIsAdmin: true,
    operators: ops, assignments: [], shifts: [], overrides: [], ...over,
  };
}

describe("matchAlias", () => {
  it("matches name and aliases, normalising i/y", () => {
    const o = [{ id: "i", name: "Ірина", aliases: ["Іра", "Ира"], role: "admin" as const, active: true }];
    expect(matchAlias("Іра", o)?.id).toBe("i");
    expect(matchAlias("ирина", o)?.id).toBe("i");
    expect(matchAlias("  ІРИНА Петрівна ", o)?.id).toBe("i");
    expect(matchAlias("Олена", o)).toBeNull();
    expect(matchAlias(null, o)).toBeNull();
    expect(matchAlias("", o)).toBeNull();
  });
  it("normalises є/е and ё/е", () => {
    const o: Operator[] = [{ id: "e", name: "Єва", aliases: ["Алёна"], role: "admin", active: true }];
    expect(matchAlias("Ева", o)?.id).toBe("e");
    expect(matchAlias("Алена", o)?.id).toBe("e");
  });
});

describe("shiftCandidatesAt", () => {
  const shifts = [mon("a")];
  it("excludes time after shift end (Kyiv)", () => {
    expect(shiftCandidatesAt(new Date("2026-11-30T16:50:00Z"), shifts, [])).toEqual([]);
  });
  it("includes during shift", () => {
    expect(shiftCandidatesAt(new Date(MON), shifts, [])).toEqual(["a"]);
  });
  it("end is exclusive, start inclusive", () => {
    expect(shiftCandidatesAt(new Date("2026-11-30T07:00:00Z"), shifts, [])).toEqual(["a"]); // 09:00
    expect(shiftCandidatesAt(new Date("2026-11-30T16:00:00Z"), shifts, [])).toEqual([]); // 18:00
  });
  it("handles DST (EEST) Sunday", () => {
    const s: Shift[] = [{ operatorId: "a", weekday: 7, start: "09:00", end: "18:00" }];
    expect(shiftCandidatesAt(new Date("2026-03-29T06:30:00Z"), s, [])).toEqual(["a"]);
  });
  it("override with null start means off", () => {
    const ov: ShiftOverride[] = [{ operatorId: "a", date: "2026-11-30", start: null, end: null }];
    expect(shiftCandidatesAt(new Date(MON), shifts, ov)).toEqual([]);
  });
  it("override replaces weekday hours", () => {
    const ov: ShiftOverride[] = [{ operatorId: "a", date: "2026-11-30", start: "12:00", end: "20:00" }];
    expect(shiftCandidatesAt(new Date(MON), shifts, ov)).toEqual([]);
    expect(shiftCandidatesAt(new Date("2026-11-30T16:50:00Z"), shifts, ov)).toEqual(["a"]);
  });
  it("override can add an operator without a weekday shift; no duplicates", () => {
    const ov: ShiftOverride[] = [{ operatorId: "b", date: "2026-11-30", start: "09:00", end: "18:00" }];
    expect(shiftCandidatesAt(new Date(MON), [mon("a"), mon("a")], ov).sort()).toEqual(["a", "b"]);
  });
  it("other weekday does not match", () => {
    expect(shiftCandidatesAt(new Date("2026-12-01T07:30:00Z"), shifts, [])).toEqual([]);
  });
});

describe("resolveOperator", () => {
  it("manual wins over everything", () => {
    const r = resolveOperator(base({
      manualOperatorId: "nina", heardName: "Ірина",
      assignments: [{ line: "L1", operatorId: "olga", fromDate: "2026-01-01", toDate: null }],
      shifts: [mon("iryna")],
    }));
    expect(r).toEqual({ operatorId: "nina", method: "manual", needsReview: false, reviewReason: null, missedIntroBy: null });
  });
  it("line assignment beats greeting", () => {
    const a: LineAssignment[] = [{ line: "L1", operatorId: "olga", fromDate: "2026-11-01", toDate: "2026-11-30" }];
    const r = resolveOperator(base({ assignments: a, heardName: "Ірина" }));
    expect(r.operatorId).toBe("olga");
    expect(r.method).toBe("line");
    expect(r.missedIntroBy).toBeNull();
  });
  it("line with no name sets missedIntroBy", () => {
    const a: LineAssignment[] = [{ line: "L1", operatorId: "olga", fromDate: "2026-11-01", toDate: null }];
    const r = resolveOperator(base({ assignments: a }));
    expect(r).toMatchObject({ operatorId: "olga", method: "line", missedIntroBy: "olga", needsReview: false });
  });
  it("line assignment outside date range or other line is ignored", () => {
    const a: LineAssignment[] = [
      { line: "L1", operatorId: "olga", fromDate: "2026-12-01", toDate: null },
      { line: "L2", operatorId: "olga", fromDate: "2026-01-01", toDate: null },
      { line: "L1", operatorId: "olga", fromDate: "2026-01-01", toDate: "2026-11-29" },
    ];
    expect(resolveOperator(base({ assignments: a, heardName: "Ірина" })).method).toBe("greeting");
  });
  it("greeting beats schedule", () => {
    const r = resolveOperator(base({ heardName: "Іра", shifts: [mon("iryna")] }));
    expect(r).toEqual({ operatorId: "iryna", method: "greeting", needsReview: false, reviewReason: null, missedIntroBy: null });
  });
  it("greeting differing from schedule needs review", () => {
    const r = resolveOperator(base({ heardName: "Іра", shifts: [mon("olga")] }));
    expect(r).toMatchObject({ operatorId: "iryna", method: "greeting", needsReview: true, reviewReason: "greeting≠schedule" });
  });
  it("greeting with empty schedule does not need review", () => {
    expect(resolveOperator(base({ heardName: "Іра" })).needsReview).toBe(false);
  });
  it("inactive operators do not match greeting", () => {
    const r = resolveOperator(base({ heardName: "Галя" }));
    expect(r.method).toBe("unknown");
  });
  it("no name + non-admin speaker -> unknown", () => {
    const r = resolveOperator(base({ speakerIsAdmin: false, shifts: [mon("iryna")] }));
    expect(r).toEqual({ operatorId: null, method: "unknown", needsReview: true, reviewReason: "non-admin speaker", missedIntroBy: null });
  });
  it("no name + one admin on shift -> schedule", () => {
    const r = resolveOperator(base({ shifts: [mon("iryna")] }));
    expect(r).toEqual({ operatorId: "iryna", method: "schedule", needsReview: false, reviewReason: null, missedIntroBy: "iryna" });
  });
  it("two admins on shift -> ambiguous", () => {
    const r = resolveOperator(base({ shifts: [mon("iryna"), mon("olga")] }));
    expect(r).toEqual({ operatorId: null, method: "unknown", needsReview: true, reviewReason: "ambiguous shift", missedIntroBy: null });
  });
  it("admin + nurse on shift -> ambiguous", () => {
    const r = resolveOperator(base({ shifts: [mon("iryna"), mon("nina")] }));
    expect(r.method).toBe("unknown");
    expect(r.reviewReason).toBe("ambiguous shift");
  });
  it("inactive / unknown shift candidates are ignored", () => {
    const r = resolveOperator(base({ shifts: [mon("iryna"), mon("gone"), mon("ghost")] }));
    expect(r.method).toBe("schedule");
    expect(r.operatorId).toBe("iryna");
  });
  it("nobody on shift -> ambiguous unknown", () => {
    expect(resolveOperator(base()).reviewReason).toBe("ambiguous shift");
  });
  it("unknown heard name does not fall through to schedule", () => {
    const r = resolveOperator(base({ heardName: "Світлана", shifts: [mon("iryna")] }));
    expect(r).toEqual({ operatorId: null, method: "unknown", needsReview: true, reviewReason: "unknown greeting name", missedIntroBy: null });
  });
  it("inactive operator's name is an unknown greeting name", () => {
    expect(resolveOperator(base({ heardName: "Галя" })).reviewReason).toBe("unknown greeting name");
  });
  it("heardName without letters counts as no name", () => {
    const r = resolveOperator(base({ heardName: "...", shifts: [mon("iryna")] }));
    expect(r).toMatchObject({ method: "schedule", operatorId: "iryna", missedIntroBy: "iryna" });
  });
  it("Kyiv date (not UTC) is used for line assignments", () => {
    const a: LineAssignment[] = [{ line: "L1", operatorId: "olga", fromDate: "2026-12-01", toDate: null }];
    const r = resolveOperator(base({ at: new Date("2026-11-30T22:30:00Z"), assignments: a }));
    expect(r).toMatchObject({ method: "line", operatorId: "olga" });
  });
  it("non-admin speaker with matched greeting still attributes by greeting", () => {
    const r = resolveOperator(base({ speakerIsAdmin: false, heardName: "Іра" }));
    expect(r).toMatchObject({ operatorId: "iryna", method: "greeting", needsReview: false });
  });
});
