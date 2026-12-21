"use client";

/**
 * Doctor-page optimisation §4–5 — editor for a dated list (education, work
 * history). Each row is "<period> — <text per locale> [+ optional second
 * line]", the chronology format the public profile renders as a timeline.
 *
 * Same submit trick as PublicationsEditor: the rows are mirrored into a hidden
 * `<name>` input as JSON so they travel with the main doctor form.
 */

import { useState } from "react";
import { Plus, Trash2, ChevronUp, ChevronDown } from "lucide-react";
import { MiniTabs } from "../../_components/locale-inputs";
import type { LocaleKey } from "../../_components/translation-tabs";

const LOCALES = ["uk", "ru", "en"] as const;

export interface ChronologyField {
  /** Column stem: "place" → place_uk / place_ru / place_en. */
  base: string;
  label: string;
  placeholder?: string;
  /** Rows whose required field is empty in every locale are dropped on save. */
  required?: boolean;
}

type Row = Record<string, string>;

function normalize(raw: unknown, periodKey: string, fields: ChronologyField[]): Row[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const e = (item ?? {}) as Record<string, unknown>;
    const row: Row = { [periodKey]: e[periodKey] == null ? "" : String(e[periodKey]) };
    for (const f of fields) for (const l of LOCALES) {
      const v = e[`${f.base}_${l}`];
      row[`${f.base}_${l}`] = typeof v === "string" ? v : "";
    }
    return row;
  });
}

const inputClass =
  "w-full px-3 py-2 rounded-lg bg-white border border-line text-ink text-sm outline-none focus:border-main focus:ring-1 focus:ring-main/20 transition-all placeholder:text-stone-light";

export default function ChronologyEditor({
  name,
  initial,
  periodKey,
  periodLabel,
  periodPlaceholder,
  fields,
  addLabel,
  emptyText,
  onDirtyChange,
}: {
  /** Hidden input name the server action reads, e.g. "work_history_json". */
  name: string;
  initial: unknown;
  periodKey: string;
  periodLabel: string;
  periodPlaceholder: string;
  fields: ChronologyField[];
  addLabel: string;
  emptyText: string;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [rows, setRows] = useState<Row[]>(() => normalize(initial, periodKey, fields));
  const [locale, setLocale] = useState<LocaleKey>("uk");
  const [baseline] = useState(() => JSON.stringify(normalize(initial, periodKey, fields)));

  const commit = (next: Row[]) => {
    setRows(next);
    onDirtyChange?.(JSON.stringify(next) !== baseline);
  };
  const update = (i: number, key: string, value: string) =>
    commit(rows.map((r, idx) => (idx === i ? { ...r, [key]: value } : r)));
  const remove = (i: number) => {
    if (!confirm("Remove this entry?")) return;
    commit(rows.filter((_, idx) => idx !== i));
  };
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    commit(next);
  };
  const emptyRow = (): Row => {
    const r: Row = { [periodKey]: "" };
    for (const f of fields) for (const l of LOCALES) r[`${f.base}_${l}`] = "";
    return r;
  };

  const required = fields.filter((f) => f.required);
  const hasText = (r: Row, f: ChronologyField) => LOCALES.some((l) => r[`${f.base}_${l}`]?.trim());
  const payload = rows
    .filter((r) => (required.length ? required.every((f) => hasText(r, f)) : fields.some((f) => hasText(r, f))))
    .map((r) => {
      const out: Record<string, string | number> = {};
      for (const [k, v] of Object.entries(r)) out[k] = v.trim();
      // Keep a bare year numeric — older rows and the JSON-LD expect that.
      const p = out[periodKey] as string;
      if (/^\d{4}$/.test(p)) out[periodKey] = Number(p);
      return out;
    });

  return (
    <div className="flex flex-col gap-3">
      <input type="hidden" name={name} value={JSON.stringify(payload)} />

      <div className="flex items-center gap-2">
        <span className="text-[11px] font-medium text-muted uppercase tracking-wider">Language</span>
        <MiniTabs active={locale} onChange={setLocale} />
        <span className="ml-auto text-xs text-muted">{rows.length} entries</span>
      </div>

      {rows.map((row, i) => (
        <div key={i} className="rounded-xl border border-line bg-champagne-dark p-4 flex flex-col gap-3">
          <div className="flex items-end gap-2">
            <div className="flex flex-col gap-1.5 w-40">
              <label className="text-[11px] font-medium text-muted uppercase tracking-wider">{periodLabel}</label>
              <input
                value={row[periodKey]}
                onChange={(e) => update(i, periodKey, e.target.value)}
                placeholder={periodPlaceholder}
                className={inputClass}
              />
            </div>
            <div className="ml-auto flex items-center gap-1">
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0}
                className="p-1.5 text-muted hover:text-ink disabled:opacity-30 disabled:cursor-default cursor-pointer" title="Move up">
                <ChevronUp size={14} />
              </button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === rows.length - 1}
                className="p-1.5 text-muted hover:text-ink disabled:opacity-30 disabled:cursor-default cursor-pointer" title="Move down">
                <ChevronDown size={14} />
              </button>
              <button type="button" onClick={() => remove(i)}
                className="p-1.5 text-muted hover:text-error cursor-pointer" title="Remove">
                <Trash2 size={14} />
              </button>
            </div>
          </div>
          {fields.map((f) => (
            <div key={f.base} className="flex flex-col gap-1.5">
              <label className="text-[11px] font-medium text-muted uppercase tracking-wider">
                {f.label} ({locale})
              </label>
              <input
                value={row[`${f.base}_${locale}`]}
                onChange={(e) => update(i, `${f.base}_${locale}`, e.target.value)}
                placeholder={f.placeholder}
                className={inputClass}
              />
            </div>
          ))}
        </div>
      ))}

      {rows.length === 0 && (
        <div className="text-center py-6 px-4 rounded-xl border-2 border-dashed border-line text-muted text-sm">
          {emptyText}
        </div>
      )}

      <button
        type="button"
        onClick={() => commit([...rows, emptyRow()])}
        className="self-start inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-line bg-champagne-dark text-sm text-ink hover:border-main transition-colors cursor-pointer"
      >
        <Plus size={14} /> {addLabel}
      </button>
    </div>
  );
}
