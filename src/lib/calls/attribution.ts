import type { AttributionMethod, LineAssignment, Operator, Shift, ShiftOverride } from "./types";

const TZ = "Europe/Kyiv";

const kyivFmt = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  weekday: "short",
  hourCycle: "h23",
});

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

/** Kyiv-local calendar date, weekday (1=Mon..7=Sun) and minutes since midnight. */
function kyivParts(at: Date): { date: string; weekday: number; minutes: number } {
  const p: Record<string, string> = {};
  for (const part of kyivFmt.formatToParts(at)) p[part.type] = part.value;
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    weekday: WEEKDAYS[p.weekday],
    minutes: Number(p.hour) * 60 + Number(p.minute),
  };
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function normalise(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/і/g, "и")
    .replace(/ї/g, "и")
    .replace(/є/g, "е")
    .replace(/ё/g, "е");
}

function firstWord(s: string): string {
  return normalise(s).split(/[\s,.!?;:]+/).filter(Boolean)[0] ?? "";
}

export function matchAlias(heardName: string | null, operators: Operator[]): Operator | null {
  if (!heardName) return null;
  const heard = firstWord(heardName);
  if (!heard) return null;
  for (const op of operators) {
    const names = [op.name, ...op.aliases];
    if (names.some((n) => normalise(n) === heard || firstWord(n) === heard)) return op;
  }
  return null;
}

/**
 * Operator ids on shift at `at`, evaluated in Europe/Kyiv.
 * Shift start is inclusive, end is exclusive. Shifts must not cross midnight:
 * a shift with end <= start is never matched.
 * A per-operator override for the Kyiv date replaces that operator's weekday
 * shift (start=null means off; an override may also add an operator with no weekday shift).
 */
export function shiftCandidatesAt(at: Date, shifts: Shift[], overrides: ShiftOverride[]): string[] {
  const { date, weekday, minutes } = kyivParts(at);
  const overridden = new Map<string, ShiftOverride>();
  for (const o of overrides) if (o.date === date) overridden.set(o.operatorId, o);

  const covers = (start: string, end: string) => minutes >= toMinutes(start) && minutes < toMinutes(end);
  const out = new Set<string>();

  for (const s of shifts) {
    if (s.weekday !== weekday || overridden.has(s.operatorId)) continue;
    if (covers(s.start, s.end)) out.add(s.operatorId);
  }
  for (const o of overridden.values()) {
    if (o.start !== null && o.end !== null && covers(o.start, o.end)) out.add(o.operatorId);
  }
  return [...out];
}

export interface ResolveInput {
  manualOperatorId: string | null;
  line: string;
  at: Date;
  heardName: string | null;
  speakerIsAdmin: boolean;
  operators: Operator[];
  assignments: LineAssignment[];
  shifts: Shift[];
  overrides: ShiftOverride[];
}

export interface Resolution {
  operatorId: string | null;
  method: AttributionMethod;
  needsReview: boolean;
  reviewReason: string | null;
  missedIntroBy: string | null;
}

export function resolveOperator(input: ResolveInput): Resolution {
  const { manualOperatorId, line, at, heardName, speakerIsAdmin, operators, assignments, shifts, overrides } = input;
  // A heardName without any letters (e.g. "...") counts as no name heard.
  const nameHeard = !!heardName && /\p{L}/u.test(heardName);

  // 1. manual
  if (manualOperatorId) {
    return { operatorId: manualOperatorId, method: "manual", needsReview: false, reviewReason: null, missedIntroBy: null };
  }

  // 2. line assignment covering the Kyiv date
  const { date } = kyivParts(at);
  const assigned = assignments.find(
    (a) => a.line === line && a.fromDate <= date && (a.toDate === null || date <= a.toDate),
  );
  if (assigned) {
    return {
      operatorId: assigned.operatorId,
      method: "line",
      needsReview: false,
      reviewReason: null,
      missedIntroBy: nameHeard ? null : assigned.operatorId,
    };
  }

  const byId = new Map(operators.map((o) => [o.id, o]));
  const candidates = shiftCandidatesAt(at, shifts, overrides)
    .map((id) => byId.get(id))
    .filter((o): o is Operator => !!o && o.active);

  // 3. greeting
  const greeted = matchAlias(nameHeard ? heardName : null, operators.filter((o) => o.active));
  if (greeted) {
    const mismatch = candidates.length > 0 && !candidates.some((c) => c.id === greeted.id);
    return {
      operatorId: greeted.id,
      method: "greeting",
      needsReview: mismatch,
      reviewReason: mismatch ? "greeting≠schedule" : null,
      missedIntroBy: null,
    };
  }

  // A name was said but belongs to no active operator: do not guess from the schedule.
  if (nameHeard) {
    return { operatorId: null, method: "unknown", needsReview: true, reviewReason: "unknown greeting name", missedIntroBy: null };
  }

  // 4. schedule
  if (!speakerIsAdmin) {
    return { operatorId: null, method: "unknown", needsReview: true, reviewReason: "non-admin speaker", missedIntroBy: null };
  }
  const admins = candidates.filter((c) => c.role === "admin");
  const others = candidates.filter((c) => c.role !== "admin");
  if (admins.length === 1 && others.length === 0) {
    return {
      operatorId: admins[0].id,
      method: "schedule",
      needsReview: false,
      reviewReason: null,
      missedIntroBy: nameHeard ? null : admins[0].id,
    };
  }
  return { operatorId: null, method: "unknown", needsReview: true, reviewReason: "ambiguous shift", missedIntroBy: null };
}
