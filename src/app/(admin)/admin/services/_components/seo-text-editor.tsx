"use client";

/**
 * Task 3 — editor for the agency's SEO copy on a service page. Saved through
 * its own action (saveServiceSeoText) so it never round-trips the Content form.
 */

import { useState, useTransition } from "react";
import { MiniTabs } from "../../_components/locale-inputs";
import type { LocaleKey } from "../../_components/translation-tabs";
import { saveServiceSeoText } from "../../_actions/services";
import Button from "@/components/ui/Button";

type L = { uk: string; ru: string; en: string };

const inputClass =
  "w-full px-3 py-2 rounded-lg bg-white border border-line text-ink text-sm outline-none focus:border-main focus:ring-1 focus:ring-main/20 transition-all placeholder:text-stone-light";

export default function SeoTextEditor({ serviceId, initial }: { serviceId: string; initial: { heading: L; body: L } }) {
  const [locale, setLocale] = useState<LocaleKey>("uk");
  const [heading, setHeading] = useState<L>(initial.heading);
  const [body, setBody] = useState<L>(initial.body);
  const [status, setStatus] = useState<"idle" | "saved" | "error">("idle");
  const [pending, start] = useTransition();
  const [baseline, setBaseline] = useState(() => JSON.stringify(initial));
  const current = JSON.stringify({ heading, body });
  const dirty = current !== baseline;

  const save = () =>
    start(async () => {
      try {
        await saveServiceSeoText(serviceId, { heading, body });
        setBaseline(current);
        setStatus("saved");
      } catch {
        setStatus("error");
      }
    });

  return (
    <div className="flex flex-col gap-4 max-w-4xl">
      <div className="flex items-center gap-2">
        <span className="text-[11px] font-medium text-muted uppercase tracking-wider">Language</span>
        <MiniTabs active={locale} onChange={setLocale} />
        <span className="ml-auto text-xs text-muted">{body[locale].length} chars</span>
      </div>

      <div className="flex flex-col gap-1.5">
        <label className="text-[11px] font-medium text-muted uppercase tracking-wider">Heading ({locale}, optional)</label>
        <input
          value={heading[locale]}
          onChange={(e) => { setHeading({ ...heading, [locale]: e.target.value }); setStatus("idle"); }}
          placeholder="Ліпосакція живота в Дніпрі: що варто знати"
          className={inputClass}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label className="text-[11px] font-medium text-muted uppercase tracking-wider">Text ({locale})</label>
        <textarea
          rows={22}
          value={body[locale]}
          onChange={(e) => { setBody({ ...body, [locale]: e.target.value }); setStatus("idle"); }}
          placeholder={"Paragraph text…\n\n## Subheading\n\n- list item\n- list item\n\nA [link](/services/plastic-surgery/liposuction) and **bold** text."}
          className={`${inputClass} font-mono resize-y`}
        />
        <p className="text-[11px] text-muted">
          Markdown: blank line = new paragraph · <code>## </code>/<code>### </code> headings · <code>- </code> or <code>1. </code> lists ·
          {" "}<code>**bold**</code> · <code>[text](/path)</code> links. An empty text hides the block for that language.
          Position on the page: <strong>Layout</strong> tab («SEO text»).
        </p>
      </div>

      <div className="flex items-center gap-3">
        <Button type="button" size="sm" onClick={save} disabled={pending || !dirty}>
          {pending ? "Saving…" : "Save SEO text"}
        </Button>
        {status === "saved" && !dirty && <span className="text-xs text-success">Saved</span>}
        {dirty && status !== "error" && <span className="text-xs text-muted">Unsaved changes</span>}
        {status === "error" && <span className="text-xs text-error">Save failed — try again</span>}
      </div>
    </div>
  );
}
