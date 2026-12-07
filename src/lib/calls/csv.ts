import type { CallExportRow } from "@/lib/db/queries/calls";
import type { AdminStrings } from "@/app/(admin)/admin/_i18n/strings";

const TZ = "Europe/Kyiv";
/** `;` so the file opens in columns in Excel with a Ukrainian/Russian locale. */
const SEP = ";";

/** Quotes when needed and neutralises spreadsheet formulas (a cell starting with = + - @). */
export function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\r\n,]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function kyivDateTime(d: Date): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(d);
}

type S = AdminStrings["callsSection"];

/** `truncatedAt`: the row cap that was hit; the file then ends with a note row saying so. */
export function buildCallsCsv(rows: CallExportRow[], t: S, opts: { truncatedAt?: number } = {}): string {
  const c = t.csv;
  const header = [c.date, c.direction, c.operator, c.method, c.type, c.outcome, c.score, c.introducedName, c.verdict, c.phone];
  const lines = [header.map(csvCell).join(SEP)];
  for (const r of rows) {
    lines.push([
      kyivDateTime(r.startedAt),
      t.direction[r.direction] ?? r.direction,
      r.operatorName ?? "",
      t.method[r.attributionMethod] ?? r.attributionMethod,
      r.callType ? (t.type[r.callType] ?? r.callType) : "",
      r.outcome ? (t.outcome[r.outcome] ?? r.outcome) : "",
      r.score,
      r.introducedName === null ? "" : r.introducedName ? c.yes : c.no,
      r.verdict ?? "",
      r.externalNumber ?? "",
    ].map(csvCell).join(SEP));
  }
  if (opts.truncatedAt) lines.push(csvCell(c.truncated(opts.truncatedAt)));
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

