"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import Image from "next/image";
import { savePost, deletePost, translatePost, type BlogActionState } from "../_actions";
import { toDatetimeLocalValue, fromDatetimeLocalValue } from "@/lib/local-datetime";
import MediaPicker from "../../_components/media-picker";
import RichTextEditor from "../../_components/rich-text-editor";
import { processBody } from "@/components/blog/ArticleBody";
import type { Editor } from "@tiptap/react";
import { Search, AlertTriangle, ImageIcon, Upload, X, Check } from "lucide-react";
import faviconSrc from "@/app/android-chrome-192x192.png";
import RelatedServicesPicker from "../_components/related-services-picker";
import Button from "@/components/ui/Button";
import { useAdminLocale } from "../../_i18n/context";
import { slugifyUk } from "@/lib/slugify-uk";
import { isPreOptimized } from "@/lib/image-src";

interface Props {
  post: any | null;
  categories: { id: string; title_uk: string }[];
  doctors: { id: string; name_uk: string }[];
  /** Published doctors as {id, name} — used by the "Reviewed by" selector below. */
  doctorOptions?: { id: string; name: string }[];
  services: { slug: string; title_uk: string; cat_title: string }[];
  /** Promotions for the in-article promo banner (ТЗ #23 §3). */
  promotions?: { id: string; label: string; active: boolean }[];
  isNew: boolean;
  justSaved?: boolean;
  /** False while the blog is gated off on production — preview is a dead end there. */
  previewAvailable?: boolean;
}

function SubmitBtn({ isNew }: { isNew: boolean }) {
  const { pending } = useFormStatus();
  const { t } = useAdminLocale();
  return (
    <Button type="submit" variant="primary" disabled={pending}>
      {pending ? t.blogForm.saving : isNew ? t.blogForm.createPost : t.blogForm.saveChanges}
    </Button>
  );
}

const WORDS_PER_MIN = 200;
function calcReadTime(html: string) {
  const text = html.replace(/<[^>]*>/g, ' ').trim();
  return Math.max(1, Math.round(text.split(/\s+/).filter(Boolean).length / WORDS_PER_MIN));
}

type Lang = "Uk" | "Ru" | "En";

const inputCls = "w-full bg-champagne-dark rounded-lg px-3 py-2 text-sm border border-line focus:ring-1 focus:ring-main outline-none";
const labelCls = "block text-xs font-semibold text-black-50 uppercase tracking-wider mb-1";

function SeoPreview({ title, desc, slug, t }: { title: string; desc: string; slug: string; t: any }) {
  const titleLen = title.length;
  const descLen = desc.length;
  return (
    <div className="flex flex-col gap-3 mt-4">
      <div className="bg-white rounded-2xl border border-line p-5">
        <div className="flex items-center gap-1.5 mb-3 text-[11px] font-medium text-black-40 uppercase tracking-wider">
          <Search size={11} /> {t.blogForm.seoPreviewLabel}
        </div>
        <div className="max-w-[580px]">
          <div className="flex items-center gap-2 mb-2">
            <div className="w-5 h-5 rounded-full overflow-hidden shrink-0 bg-champagne-dark">
              <Image src={faviconSrc} unoptimized={isPreOptimized(faviconSrc)} alt="" width={20} height={20} className="w-full h-full object-cover" />
            </div>
            <div>
              <div className="text-[12px] text-[#202124] font-medium leading-none">GENEVITY</div>
              <div className="text-[11px] text-[#5f6368]">genevity.com.ua/blog/{slug || "post-slug"}</div>
            </div>
          </div>
          <p className={`text-[19px] leading-[24px] font-normal truncate ${titleLen > 60 ? "text-red-600" : "text-[#1a0dab]"}`}>
            {title || t.blogForm.seoTitleEmpty}
          </p>
          <p className="mt-1 text-[13px] leading-[20px] text-[#4d5156] line-clamp-2">
            {desc || <span className="italic text-[#9aa0a6]">{t.blogForm.seoNoDesc}</span>}
          </p>
        </div>
        <div className="mt-3 flex gap-4 text-[11px] text-black-40 border-t border-champagne-dark pt-3">
          <span className={titleLen > 60 ? "text-red-500 font-medium" : ""}>Title: {titleLen}/60{titleLen > 60 ? " ⚠️" : ""}</span>
          <span className={descLen > 155 ? "text-red-500 font-medium" : ""}>Desc: {descLen}/155{descLen > 155 ? " ⚠️" : ""}</span>
        </div>
      </div>
      {(!title || !desc) && (
        <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-sm">
          <AlertTriangle size={14} className="text-amber-500 mt-0.5 shrink-0" />
          <span className="text-amber-700">
            {!title && !desc ? t.blogForm.seoWarnBoth : !title ? t.blogForm.seoWarnTitle : t.blogForm.seoWarnDesc}
          </span>
        </div>
      )}
    </div>
  );
}

export default function BlogPostForm({ post, categories, doctors, doctorOptions = [], services, promotions = [], isNew, justSaved, previewAvailable = true }: Props) {
  const { t } = useAdminLocale();
  const p = post || {};
  const [state, formAction] = useActionState<BlogActionState, FormData>(savePost, null);
  const readTimeRef = useRef<HTMLInputElement>(null);
  const coverFileRef = useRef<HTMLInputElement>(null);

  const [bodyUk, setBodyUk] = useState(() => processBody(p.body_uk || ""));
  const [bodyRu, setBodyRu] = useState(() => processBody(p.body_ru || ""));
  const [bodyEn, setBodyEn] = useState(() => processBody(p.body_en || ""));
  const [slug, setSlug] = useState(p.slug || "");
  const [slugTouched, setSlugTouched] = useState(!isNew || Boolean(p.slug));
  // Controlled so the RU/EN translation can write into them.
  const [titles, setTitles] = useState<Record<Lang, string>>({
    Uk: p.title_uk || "", Ru: p.title_ru || "", En: p.title_en || "",
  });
  const [excerpts, setExcerpts] = useState<Record<Lang, string>>({
    Uk: p.excerpt_uk || "", Ru: p.excerpt_ru || "", En: p.excerpt_en || "",
  });
  const [seoTitles, setSeoTitles] = useState<Record<Lang, string>>({
    Uk: p.seo_title_uk || "", Ru: p.seo_title_ru || "", En: p.seo_title_en || "",
  });
  const [seoDescs, setSeoDescs] = useState<Record<Lang, string>>({
    Uk: p.seo_desc_uk || "", Ru: p.seo_desc_ru || "", En: p.seo_desc_en || "",
  });
  // Local wall-clock string for the datetime-local widget; converted to an
  // absolute instant only when submitted (see @/lib/local-datetime).
  // Filled in an effect rather than at init: the local rendering of an instant
  // depends on the *browser's* zone, which SSR (UTC on Vercel) cannot know — a
  // value computed during render would hydrate mismatched.
  const initialInstant: string | null = p.published_at ? new Date(p.published_at).toISOString() : null;
  const [publishedAtLocal, setPublishedAtLocal] = useState("");
  useEffect(() => {
    setPublishedAtLocal(toDatetimeLocalValue(initialInstant ? new Date(initialInstant) : new Date()));
  }, [initialInstant]);
  const [translating, setTranslating] = useState<"ru" | "en" | null>(null);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const [bodyFailed, setBodyFailed] = useState(false);
  // In-article services / CTA blocks (ТЗ #23). Built once: the editors read it at creation.
  const [blogBlockOptions] = useState(() => ({
    services: services.map(s => ({ id: s.slug, label: s.title_uk, sub: s.cat_title })),
    promotions,
  }));
  const [coverPreview, setCoverPreview] = useState<string | null>(p.cover_image || null);
  const [activeLang, setActiveLang] = useState<"Uk" | "Ru" | "En">("Uk");

  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [bodyPickerLang, setBodyPickerLang] = useState<"Uk" | "Ru" | "En" | null>(null);

  const bodyValues = { Uk: bodyUk, Ru: bodyRu, En: bodyEn };
  const bodySetters = { Uk: setBodyUk, Ru: setBodyRu, En: setBodyEn };

  const editorRefs = {
    Uk: useRef<Editor | null>(null),
    Ru: useRef<Editor | null>(null),
    En: useRef<Editor | null>(null),
  };

  function handleBodyChange(lang: "Uk" | "Ru" | "En", html: string) {
    bodySetters[lang](html);
    if (lang === activeLang && readTimeRef.current) {
      readTimeRef.current.value = String(calcReadTime(html));
    }
  }

  /**
   * Fill the RU or EN fields from the Ukrainian version. Nothing is saved — the
   * editor reviews and submits. Empty results (a field that failed to translate)
   * are skipped so a partial failure never wipes existing text.
   */
  async function handleTranslate(target: "ru" | "en") {
    const key: Lang = target === "ru" ? "Ru" : "En";
    // Overwriting a hand-written version is not undoable — React state, no
    // browser undo — and the buttons sit right next to the language tabs.
    if (bodyValues[key].trim() && !confirm(t.blogForm.translateConfirm(key))) return;

    setTranslating(target);
    setTranslateError(null);
    setBodyFailed(false);
    try {
      const res = await translatePost(target, {
        title: titles.Uk,
        excerpt: excerpts.Uk,
        body: bodyUk,
        seoTitle: seoTitles.Uk,
        seoDesc: seoDescs.Uk,
      });
      if (!res.ok) {
        setTranslateError(res.error);
        return;
      }
      const keep = (next: string, prev: string) => next || prev;
      setTitles(prev => ({ ...prev, [key]: keep(res.data.title, prev[key]) }));
      setExcerpts(prev => ({ ...prev, [key]: keep(res.data.excerpt, prev[key]) }));
      setSeoTitles(prev => ({ ...prev, [key]: keep(res.data.seoTitle, prev[key]) }));
      setSeoDescs(prev => ({ ...prev, [key]: keep(res.data.seoDesc, prev[key]) }));
      if (res.data.body) handleBodyChange(key, res.data.body);
      // The other fields visibly repopulate; without this the editor has no way
      // to notice the body quietly stayed behind.
      setBodyFailed(res.bodyFailed);
    } catch {
      setTranslateError(t.blogForm.translateFailed);
    } finally {
      setTranslating(null);
    }
  }

  function handleCoverFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) setCoverPreview(URL.createObjectURL(file));
  }

  function clearCover() {
    setCoverPreview(null);
    if (coverFileRef.current) coverFileRef.current.value = "";
  }

  const LANGS = ["Uk", "Ru", "En"] as const;

  return (
    <div className="p-6 lg:p-8 max-w-5xl flex flex-col gap-6">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">{isNew ? t.blogForm.newPost : t.blogForm.editPost}</h1>
        {!isNew && (
          <div className="flex items-center gap-4">
            {previewAvailable ? (
              <a
                href={`/api/admin/preview?id=${p.id}`}
                target="_blank"
                rel="noreferrer"
                className="text-sm text-main hover:underline"
              >
                {t.blogForm.preview}
              </a>
            ) : (
              <span className="text-sm text-black-40">{t.blogForm.previewUnavailable}</span>
            )}
            <button type="button" onClick={() => { if (confirm(t.blogForm.deletePost)) deletePost(p.id); }} className="text-sm text-red-500 hover:text-red-600">
              {t.blogForm.delete}
            </button>
          </div>
        )}
      </div>

      <form action={formAction} className="flex flex-col gap-6">
        {!isNew && <input type="hidden" name="id" value={p.id} />}
        <input type="hidden" name="bodyUk" value={bodyUk} />
        <input type="hidden" name="bodyRu" value={bodyRu} />
        <input type="hidden" name="bodyEn" value={bodyEn} />

        {/* Status */}
        <div className="flex flex-wrap gap-4 items-center bg-champagne-dark rounded-xl p-4">
          <label className="flex items-center gap-2 cursor-pointer text-sm"><input type="radio" name="isDraft" value="false" defaultChecked={!p.is_draft} /> {t.blogForm.published}</label>
          <label className="flex items-center gap-2 cursor-pointer text-sm"><input type="radio" name="isDraft" value="true" defaultChecked={p.is_draft !== false} /> {t.blogForm.draft}</label>
          {/* Shown in the editor's own wall-clock time; submitted as an absolute
              instant via the hidden field, so a naive local string is never
              re-read as UTC on the server. */}
          <input
            type="datetime-local"
            value={publishedAtLocal}
            onChange={e => setPublishedAtLocal(e.target.value)}
            className="ml-auto bg-white border border-line rounded-lg px-3 py-1.5 text-sm"
          />
          <input type="hidden" name="publishedAt" value={fromDatetimeLocalValue(publishedAtLocal)} />
        </div>

        {/* Slug + Category + Doctor */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className={labelCls}>{t.blogForm.slug}</label>
            <input
              name="slug"
              value={slug}
              onChange={e => { setSlugTouched(true); setSlug(e.target.value); }}
              required
              className={inputCls}
              placeholder="my-article-slug"
            />
          </div>
          <div>
            <label className={labelCls}>{t.blogForm.category}</label>
            <select name="categoryId" defaultValue={p.category_id || ""} className={inputCls}>
              <option value="">{t.blogForm.noneOption}</option>
              {categories.map(c => <option key={c.id} value={c.id}>{c.title_uk}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>{t.blogForm.doctorAuthor}</label>
            <select name="authorId" defaultValue={p.author_id || ""} className={inputCls}>
              <option value="">{t.blogForm.customNoneOption}</option>
              {doctors.map(d => <option key={d.id} value={d.id}>{d.name_uk}</option>)}
            </select>
          </div>
        </div>

        {/* Medical reviewer */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className={labelCls}>{t.blogForm.reviewerDoctor}</label>
            <select name="reviewer_doctor_id" defaultValue={p.reviewer_doctor_id || ""} className={inputCls}>
              <option value="">{t.blogForm.noneOption}</option>
              {doctorOptions.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>{t.blogForm.reviewedDate}</label>
            <input
              type="date"
              name="last_reviewed_at"
              defaultValue={p.last_reviewed_at ? new Date(p.last_reviewed_at).toISOString().slice(0, 10) : ""}
              className={inputCls}
            />
          </div>
        </div>

        {/* Custom author */}
        <div className="bg-champagne-dark rounded-xl p-4 flex flex-col gap-3">
          <p className="text-xs font-semibold text-black-50 uppercase tracking-wider">{t.blogForm.customAuthor} <span className="font-normal normal-case text-black-40">{t.blogForm.customAuthorNote}</span></p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><label className={labelCls}>{t.blogForm.name}</label><input name="authorName" defaultValue={p.author_name || ""} placeholder="Dr. Іванова Марія" className={inputCls} /></div>
            <div><label className={labelCls}>{t.blogForm.avatarUrl}</label><input name="authorAvatar" defaultValue={p.author_avatar || ""} placeholder="https://..." className={inputCls} /></div>
          </div>
        </div>

        {/* Titles */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {LANGS.map(lang => (
            <div key={lang}>
              <label className={labelCls}>{t.blogForm.titleLabel(lang)}</label>
              <input
                name={`title${lang}`}
                value={titles[lang]}
                onChange={e => {
                  const v = e.target.value;
                  setTitles(prev => ({ ...prev, [lang]: v }));
                  if (lang === "Uk" && !slugTouched) setSlug(slugifyUk(v));
                }}
                className={inputCls}
              />
            </div>
          ))}
        </div>

        {/* Cover image */}
        <div>
          <label className={labelCls}>{t.blogForm.coverImage} <span className="font-normal normal-case text-black-40">{t.blogForm.coverNote}</span></label>
          <div className="flex flex-wrap gap-4 items-start">
            {coverPreview ? (
              <div className="relative w-48 aspect-video rounded-xl overflow-hidden bg-champagne-dark shrink-0">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={coverPreview} alt="cover" className="w-full h-full object-cover" />
                <button type="button" onClick={clearCover} className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/50 text-white flex items-center justify-center hover:bg-black/70">
                  <X size={12} />
                </button>
                {!coverPreview.startsWith("blob:") && <input type="hidden" name="coverImage_current" value={coverPreview} />}
              </div>
            ) : (
              <div className="w-48 aspect-video rounded-xl border-2 border-dashed border-line bg-champagne-dark flex items-center justify-center text-black-40 shrink-0">
                <span className="text-xs">{t.blogForm.noCover}</span>
              </div>
            )}
            <div className="flex flex-col gap-2 mt-1">
              <button type="button" onClick={() => coverFileRef.current?.click()} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-champagne-dark hover:bg-champagne-darker text-sm transition-colors">
                <Upload size={13} /> {t.blogForm.uploadFile}
              </button>
              <button type="button" onClick={() => setCoverPickerOpen(true)} className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-champagne-dark hover:bg-champagne-darker text-sm transition-colors">
                <ImageIcon size={13} /> {t.blogForm.pickFromLibrary}
              </button>
              <input ref={coverFileRef} type="file" name="coverImage" accept="image/*" onChange={handleCoverFileChange} className="hidden" />
            </div>
          </div>
        </div>

        <MediaPicker
          open={coverPickerOpen}
          onClose={() => setCoverPickerOpen(false)}
          onPick={(url) => { setCoverPreview(url); setCoverPickerOpen(false); }}
          preferredFolder="blog"
        />
        {coverPreview && !coverPreview.startsWith("blob:") && (
          <input type="hidden" name="coverImage_current" value={coverPreview} />
        )}

        {/* Read time */}
        <div className="w-40">
          <label className={labelCls}>{t.blogForm.readTime} <span className="font-normal normal-case text-black-40">{t.blogForm.readTimeAuto}</span></label>
          <input ref={readTimeRef} type="number" name="readTimeMinutes" defaultValue={p.read_time_minutes || calcReadTime(bodyUk)} min={1} max={120} className={inputCls} />
        </div>

        {/* Excerpts */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {LANGS.map(lang => (
            <div key={lang}>
              <label className={labelCls}>{t.blogForm.excerpt(lang)} <span className="font-normal normal-case text-black-40">{t.blogForm.excerptNote}</span></label>
              <textarea
                name={`excerpt${lang}`}
                rows={3}
                value={excerpts[lang]}
                onChange={e => { const v = e.target.value; setExcerpts(prev => ({ ...prev, [lang]: v })); }}
                className={`${inputCls} resize-y`}
                placeholder={t.blogForm.excerptPlaceholder}
              />
            </div>
          ))}
        </div>

        {/* Bodies — tabbed WYSIWYG */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <label className={labelCls}>{t.blogForm.articleBody}</label>
            <div className="flex items-center gap-2 ml-auto mr-3">
              {(["ru", "en"] as const).map(target => (
                <button
                  key={target}
                  type="button"
                  onClick={() => handleTranslate(target)}
                  disabled={translating !== null}
                  aria-busy={translating === target}
                  className="px-3 py-1.5 rounded-lg bg-champagne-dark hover:bg-champagne-darker text-xs font-medium disabled:opacity-50 transition-colors"
                >
                  {translating === target
                    ? t.blogForm.translating
                    : t.blogForm.translateTo(target.toUpperCase())}
                </button>
              ))}
            </div>
            <div className="flex rounded-lg overflow-hidden border border-line">
              {LANGS.map(lang => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setActiveLang(lang)}
                  className={`px-4 py-1.5 text-xs font-medium transition-colors ${activeLang === lang ? "bg-main text-white" : "bg-white text-black-50 hover:bg-champagne-dark"}`}
                >
                  {lang}
                </button>
              ))}
            </div>
          </div>

          {translateError && (
            <p className="mb-3 text-xs text-error">{translateError}</p>
          )}
          {bodyFailed && (
            <div className="mb-3 flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs">
              <AlertTriangle size={13} className="text-amber-500 mt-0.5 shrink-0" />
              <span className="text-amber-700">{t.blogForm.translateBodyFailed}</span>
            </div>
          )}

          {LANGS.map(lang => (
            <div key={lang} className={activeLang === lang ? "block" : "hidden"}>
              <RichTextEditor
                value={bodyValues[lang]}
                onChange={html => handleBodyChange(lang, html)}
                onImageRequest={() => setBodyPickerLang(lang)}
                editorRef={editorRefs[lang]}
                placeholder={t.blogForm.editorPlaceholder}
                minHeight={400}
                blogBlocks={blogBlockOptions}
              />
              <p className="mt-1.5 text-[11px] text-black-40 text-right">
                {t.blogForm.minWords(
                  calcReadTime(bodyValues[lang]),
                  bodyValues[lang].replace(/<[^>]*>/g, ' ').trim().split(/\s+/).filter(Boolean).length
                )}
              </p>
            </div>
          ))}
        </div>

        {/* Body image picker */}
        <MediaPicker
          open={bodyPickerLang !== null}
          onClose={() => setBodyPickerLang(null)}
          onPick={(url) => {
            if (bodyPickerLang) {
              const ed = editorRefs[bodyPickerLang].current;
              if (ed) ed.chain().focus().setImage({ src: url }).run();
              else bodySetters[bodyPickerLang]((prev: string) => prev + `<img src="${url}" alt="" />`);
            }
            setBodyPickerLang(null);
          }}
          preferredFolder="blog"
        />

        {/* Tags */}
        <div>
          <label className={labelCls}>{t.blogForm.tags} <span className="font-normal normal-case text-black-40">{t.blogForm.tagsNote}</span></label>
          <input name="tags" defaultValue={(p.tags || []).join(", ")} placeholder="ботокс, контурна пластика, омолодження" className={inputCls} />
        </div>

        {/* Related services */}
        <RelatedServicesPicker
          options={services.map(s => ({ id: s.slug, label: s.title_uk, sub: s.cat_title }))}
          initial={p.related_service_slugs || []}
          inputName="relatedServiceSlugs"
        />

        {/* SEO */}
        <details className="bg-champagne-dark rounded-xl p-5">
          <summary className="text-sm font-semibold cursor-pointer flex items-center gap-2">
            <Search size={14} /> {t.blogForm.seoSection}
          </summary>
          <div className="mt-5 flex flex-col gap-4">
            {LANGS.map(lang => (
              <div key={lang} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>{t.blogForm.seoTitle(lang)} <span className="font-normal normal-case text-black-40">{t.blogForm.seoTitleNote}</span></label>
                  <input
                    name={`seoTitle${lang}`}
                    value={seoTitles[lang]}
                    onChange={e => { const v = e.target.value; setSeoTitles(prev => ({ ...prev, [lang]: v })); }}
                    className="w-full bg-white rounded-lg px-3 py-2 text-sm border border-line focus:ring-1 focus:ring-main outline-none"
                  />
                </div>
                <div>
                  <label className={labelCls}>{t.blogForm.seoDesc(lang)} <span className="font-normal normal-case text-black-40">{t.blogForm.seoDescNote}</span></label>
                  <textarea
                    name={`seoDesc${lang}`}
                    rows={2}
                    value={seoDescs[lang]}
                    onChange={e => { const v = e.target.value; setSeoDescs(prev => ({ ...prev, [lang]: v })); }}
                    className="w-full bg-white rounded-lg px-3 py-2 text-sm border border-line focus:ring-1 focus:ring-main outline-none resize-none"
                  />
                </div>
              </div>
            ))}
            <SeoPreview title={seoTitles.Uk} desc={seoDescs.Uk} slug={slug} t={t} />
          </div>
        </details>

        {state?.error && (
          <div className="p-4 bg-error-light text-error rounded-xl text-sm">{state.error}</div>
        )}

        <div className="flex items-center gap-4">
          <SubmitBtn isNew={isNew} />
          {/* `?saved=1` stays in the URL after a failed re-save (the error path
              never navigates), so the tick must yield to the error banner. */}
          {justSaved && !state?.error && (
            <span className="inline-flex items-center gap-1.5 text-sm text-success font-medium animate-in fade-in slide-in-from-left-2 duration-300">
              <Check size={15} /> {t.blogForm.saved}
            </span>
          )}
        </div>
      </form>
    </div>
  );
}
