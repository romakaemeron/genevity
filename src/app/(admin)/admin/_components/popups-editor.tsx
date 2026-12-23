"use client";

/**
 * Editor for the site-wide promo pop-ups (/admin/settings/popups).
 *
 * Replaces the whole set on save, so the drag order stays authoritative: when
 * several pop-ups are live, a visitor sees the first one they have not yet
 * dismissed.
 */

import { useState, useTransition } from "react";
import Image from "next/image";
import { Check, Plus, Trash2, Upload, Image as ImageIcon, Eye, EyeOff } from "lucide-react";
import { MiniTabs } from "./locale-inputs";
import type { LocaleKey } from "./translation-tabs";
import { useReorderable, DragHandle, REORDERABLE_ROW_CLASSES } from "./reorderable";
import MediaPicker from "./media-picker";
import { savePopups, uploadPopupImage } from "../_actions/popups";
import type { PopupInput } from "@/lib/db/queries/popups";
import { useUnsavedTracker } from "./unsaved-changes";

const emptyPopup = (): PopupInput => ({
  name: "",
  eyebrow_uk: "", eyebrow_ru: "", eyebrow_en: "",
  title_uk: "", title_ru: "", title_en: "",
  text_uk: "", text_ru: "", text_en: "",
  text_mobile_uk: "", text_mobile_ru: "", text_mobile_en: "",
  chips_uk: "", chips_ru: "", chips_en: "",
  cta_label_uk: "", cta_label_ru: "", cta_label_en: "",
  interest_uk: "", interest_ru: "", interest_en: "",
  cta_href: "",
  show_phone: true,
  image_url: "",
  image_focal_point: "50% 50%",
  image_mobile_url: "",
  image_mobile_focal_point: "50% 50%",
  delay_seconds: 6,
  snooze_days: 3,
  valid_from: "",
  valid_until: "",
  is_published: true,
});

const inputClass =
  "w-full px-3 py-2 rounded-lg bg-white border border-line text-ink text-sm outline-none focus:border-main focus:ring-1 focus:ring-main/20 transition-all placeholder:text-stone-light";
const labelClass = "text-[11px] font-medium text-muted uppercase tracking-wider";

type ImageSlot = "image_url" | "image_mobile_url";
const FOCAL: Record<ImageSlot, "image_focal_point" | "image_mobile_focal_point"> = {
  image_url: "image_focal_point",
  image_mobile_url: "image_mobile_focal_point",
};

export default function PopupsEditor({ initial }: { initial: PopupInput[] }) {
  const [items, setItems] = useState<PopupInput[]>(initial);
  const [locale, setLocale] = useState<LocaleKey>("uk");
  const [pending, startTransition] = useTransition();
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [picker, setPicker] = useState<{ i: number; slot: ImageSlot } | null>(null);
  const [baseline, setBaseline] = useState(() => JSON.stringify(initial));

  const dirty = JSON.stringify(items) !== baseline;

  const save = () => {
    setError(null);
    startTransition(async () => {
      try {
        await savePopups(items);
        setBaseline(JSON.stringify(items));
        setSavedAt(Date.now());
        setTimeout(() => setSavedAt(null), 2000);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Save failed");
      }
    });
  };

  useUnsavedTracker({
    id: "popups",
    label: "Поп-апи",
    dirty,
    save,
    discard: () => setItems(JSON.parse(baseline) as PopupInput[]),
  });

  const update = (i: number, patch: Partial<PopupInput>) =>
    setItems((prev) => prev.map((it, idx) => (idx === i ? { ...it, ...patch } : it)));
  const remove = (i: number) => {
    if (!confirm("Remove this pop-up?")) return;
    setItems((prev) => prev.filter((_, idx) => idx !== i));
  };

  const { getRowProps, getHandleProps } = useReorderable(items, setItems);

  const handleUpload = async (i: number, slot: ImageSlot, file: File) => {
    setUploading(`${i}:${slot}`);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const { url } = await uploadPopupImage(fd);
      update(i, { [slot]: url } as Partial<PopupInput>);
    } finally {
      setUploading(null);
    }
  };

  const localized = (i: number, field: string, opts: { label: string; placeholder?: string; rows?: number; hint?: string }) => {
    const key = `${field}_${locale}` as keyof PopupInput;
    const value = items[i][key] as string;
    const onChange = (v: string) => update(i, { [key]: v } as Partial<PopupInput>);
    return (
      <div className="flex flex-col gap-1.5">
        <label className={labelClass}>{opts.label} ({locale})</label>
        {opts.rows ? (
          <textarea rows={opts.rows} value={value} onChange={(e) => onChange(e.target.value)} placeholder={opts.placeholder} className={`${inputClass} resize-y`} />
        ) : (
          <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={opts.placeholder} className={inputClass} />
        )}
        {opts.hint && <span className="text-[11px] text-muted">{opts.hint}</span>}
      </div>
    );
  };

  const imageSlot = (i: number, slot: ImageSlot, label: string, aspect: string) => {
    const it = items[i];
    const url = it[slot];
    const focalKey = FOCAL[slot];
    const busy = uploading === `${i}:${slot}`;
    return (
      <div className="flex flex-col gap-2">
        <span className={labelClass}>{label}</span>
        <div className={`relative ${aspect} w-full overflow-hidden rounded-lg border border-line bg-champagne`}>
          {url ? (
            <>
              <Image src={url} alt="" fill sizes="240px" className="object-cover" unoptimized style={{ objectPosition: it[focalKey] }} />
              <button
                type="button"
                onClick={() => update(i, { [slot]: "" } as Partial<PopupInput>)}
                title="Remove image"
                className="absolute right-1.5 top-1.5 rounded-md bg-white/90 p-1.5 text-muted hover:text-error cursor-pointer"
              >
                <Trash2 size={13} />
              </button>
            </>
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2">
              <label className={`inline-flex cursor-pointer flex-col items-center gap-1 text-muted hover:text-ink ${busy ? "pointer-events-none opacity-50" : ""}`}>
                <Upload size={16} />
                <span className="text-[10px]">{busy ? "Uploading…" : "Upload"}</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) handleUpload(i, slot, f); e.target.value = ""; }}
                />
              </label>
              <button type="button" onClick={() => setPicker({ i, slot })} className="inline-flex items-center gap-1 text-[10px] text-main hover:text-main-dark cursor-pointer">
                <ImageIcon size={11} /> Library
              </button>
            </div>
          )}
        </div>
        {url && (
          <input
            value={it[focalKey]}
            onChange={(e) => update(i, { [focalKey]: e.target.value } as Partial<PopupInput>)}
            placeholder="50% 50%"
            title="Focal point (x% y%) — which part of the photo stays visible when it is cropped"
            className={inputClass}
          />
        )}
      </div>
    );
  };

  const untitled = items.filter((it) => !it.title_uk.trim()).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <span className={labelClass}>Language</span>
        <MiniTabs active={locale} onChange={setLocale} />
        <span className="ml-auto text-xs text-muted">{items.length} pop-ups</span>
      </div>

      {items.map((it, i) => (
        <div
          key={it.id || `new-${i}`}
          {...getRowProps(i)}
          className={`${REORDERABLE_ROW_CLASSES} flex flex-col gap-4 rounded-xl border border-line bg-champagne-dark p-4`}
        >
          <div className="flex items-center gap-2">
            <DragHandle {...getHandleProps(i)} />
            <span className="text-xs text-muted">#{i + 1}</span>
            <input
              value={it.name}
              onChange={(e) => update(i, { name: e.target.value })}
              placeholder={it.title_uk || "Internal name (not shown on the site)"}
              className="min-w-0 flex-1 bg-transparent text-sm font-medium text-ink outline-none placeholder:text-muted"
            />
            <button
              type="button"
              onClick={() => update(i, { is_published: !it.is_published })}
              title={it.is_published ? "Published — click to hide" : "Hidden — click to publish"}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1 text-[11px] text-muted hover:text-ink cursor-pointer"
            >
              {it.is_published ? <Eye size={12} className="text-success" /> : <EyeOff size={12} />}
              {it.is_published ? "Published" : "Hidden"}
            </button>
            <button type="button" onClick={() => remove(i)} className="p-1.5 text-muted hover:text-error cursor-pointer" title="Remove">
              <Trash2 size={14} />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[200px_1fr]">
            <div className="flex flex-col gap-4">
              {imageSlot(i, "image_url", "Image — desktop", "aspect-[4/5]")}
              {imageSlot(i, "image_mobile_url", "Image — mobile (optional)", "aspect-[16/10]")}
              <p className="text-[11px] text-muted">
                Mobile shows a wide crop on top of the drawer. Without a mobile image the desktop one is cropped using its focal point.
              </p>
            </div>

            <div className="flex flex-col gap-3">
              {localized(i, "eyebrow", { label: "Caption above title", placeholder: "Подаруйте турботу про себе" })}
              {localized(i, "title", { label: `Title${locale === "uk" ? " — required" : ""}`, placeholder: "Подарункові сертифікати" })}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {localized(i, "text", { label: "Text — desktop", rows: 3 })}
                {localized(i, "text_mobile", { label: "Text — mobile", rows: 3, hint: "Leave empty to reuse the desktop text." })}
              </div>
              {localized(i, "chips", { label: "Chips, one per line", rows: 3, placeholder: "3 000 грн\n5 000 грн\n10 000 грн" })}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {localized(i, "cta_label", { label: "Button label", placeholder: "Замовити сертифікат" })}
                <div className="flex flex-col gap-1.5">
                  <label className={labelClass}>Button link (optional)</label>
                  <input value={it.cta_href} onChange={(e) => update(i, { cta_href: e.target.value })} placeholder="/services/…" className={inputClass} />
                </div>
                {localized(i, "interest", { label: "Booking form interest", placeholder: "Подарунковий сертифікат" })}
              </div>
              <p className="text-[11px] text-muted">
                Link must start with <code className="font-mono">/</code>. Leave it empty and the button opens the booking
                form, pre-filled with the interest (or the title when that is empty).
              </p>

              <label className="inline-flex items-center gap-2 text-sm text-ink cursor-pointer">
                <input type="checkbox" checked={it.show_phone} onChange={(e) => update(i, { show_phone: e.target.checked })} />
                Second button with the clinic phone (from site settings)
              </label>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="flex flex-col gap-1.5">
                  <label className={labelClass}>Show from</label>
                  <input type="date" value={it.valid_from} onChange={(e) => update(i, { valid_from: e.target.value })} className={inputClass} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className={labelClass}>Show until</label>
                  <input type="date" value={it.valid_until} onChange={(e) => update(i, { valid_until: e.target.value })} className={inputClass} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className={labelClass}>Delay, sec</label>
                  <input type="number" min={0} max={120} value={it.delay_seconds} onChange={(e) => update(i, { delay_seconds: Number(e.target.value) })} className={inputClass} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className={labelClass}>After closing, hide for (days)</label>
                  <input type="number" min={0} max={365} value={it.snooze_days} onChange={(e) => update(i, { snooze_days: Number(e.target.value) })} className={inputClass} />
                </div>
              </div>
            </div>
          </div>
        </div>
      ))}

      {items.length === 0 && (
        <div className="rounded-xl border-2 border-dashed border-line px-4 py-10 text-center text-sm text-muted">
          No pop-ups yet. Nothing pops up on the site while this list is empty.
        </div>
      )}

      {untitled > 0 && (
        <p className="text-xs text-amber-600">
          {untitled} pop-up{untitled > 1 ? "s" : ""} without a Ukrainian title — those are dropped on save.
        </p>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => setItems((prev) => [...prev, emptyPopup()])}
          className="inline-flex items-center gap-2 rounded-xl border border-line bg-champagne-dark px-4 py-2.5 text-sm text-ink transition-colors hover:border-main cursor-pointer"
        >
          <Plus size={14} /> Add pop-up
        </button>
        <button
          type="button"
          onClick={save}
          disabled={pending}
          className="inline-flex items-center gap-2 rounded-xl bg-main px-5 py-2.5 text-sm font-medium text-champagne transition-colors hover:bg-main-dark disabled:opacity-60 cursor-pointer"
        >
          {pending ? "Saving…" : "Save pop-ups"}
        </button>
        {savedAt && (
          <span className="inline-flex items-center gap-1.5 text-sm text-success">
            <Check size={14} /> Saved
          </span>
        )}
        {error && <span className="text-sm text-error">{error}</span>}
      </div>

      <MediaPicker
        open={picker !== null}
        onClose={() => setPicker(null)}
        preferredFolder="popups"
        onPick={(url) => {
          if (picker) update(picker.i, { [picker.slot]: url } as Partial<PopupInput>);
          setPicker(null);
        }}
      />
    </div>
  );
}
