"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { renderInlineMarkdown } from "@/lib/inline-markdown";

/**
 * Task 3 — the agency's long-form SEO copy on a service page.
 *
 * The text is pasted into /admin as light markdown:
 *   ## Heading / ### Subheading
 *   - list item            (or "1. item")
 *   blank line between paragraphs
 *   **bold**, *italic*, [anchor](/services/...)
 *
 * The full text is always in the server HTML (crawlers index all of it);
 * only its visible height is clamped until the reader expands it.
 */

type Block =
  | { kind: "h2"; text: string }
  | { kind: "h3"; text: string }
  | { kind: "p"; text: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: string[] };

function parse(md: string): Block[] {
  const blocks: Block[] = [];
  for (const chunk of md.replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const lines = chunk.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
    if (!lines.length) continue;
    let para: string[] = [];
    let list: { kind: "ul" | "ol"; items: string[] } | null = null;
    const flushPara = () => { if (para.length) { blocks.push({ kind: "p", text: para.join("\n") }); para = []; } };
    const flushList = () => { if (list) { blocks.push(list); list = null; } };
    for (const raw of lines) {
      const line = raw.trim();
      const h = /^(#{2,3})\s+(.*)$/.exec(line);
      const ul = /^[-*•]\s+(.*)$/.exec(line);
      const ol = /^\d+[.)]\s+(.*)$/.exec(line);
      if (h) {
        flushPara(); flushList();
        blocks.push(h[1].length === 2 ? { kind: "h2", text: h[2] } : { kind: "h3", text: h[2] });
      } else if (ul || ol) {
        flushPara();
        const kind = ul ? "ul" : "ol";
        if (!list || list.kind !== kind) { flushList(); list = { kind, items: [] }; }
        list.items.push((ul ?? ol)![1]);
      } else {
        flushList();
        para.push(line);
      }
    }
    flushPara(); flushList();
  }
  return blocks;
}

/** Inline markdown plus [text](url) links; internal paths use the locale-aware Link. */
function Inline({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  const re = /\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(<span key={key++}>{renderInlineMarkdown(text.slice(last, m.index))}</span>);
    const [, label, href] = m;
    if (href.startsWith("/")) {
      parts.push(<Link key={key++} href={href} className="text-main underline underline-offset-2 hover:no-underline">{label}</Link>);
    } else if (/^https?:\/\//i.test(href)) {
      parts.push(<a key={key++} href={href} target="_blank" rel="noopener noreferrer" className="text-main underline underline-offset-2 hover:no-underline">{label}</a>);
    } else {
      parts.push(<span key={key++}>{label}</span>); // anything else (javascript:, data:) renders as text
    }
    last = re.lastIndex;
  }
  if (last < text.length) parts.push(<span key={key++}>{renderInlineMarkdown(text.slice(last))}</span>);
  return <>{parts}</>;
}

export default function SeoTextBlock({ heading, body, className = "" }: { heading: string | null; body: string; className?: string }) {
  const t = useTranslations("seoText");
  const [open, setOpen] = useState(false);
  const blocks = parse(body);
  // Short texts don't need the collapse affordance.
  const collapsible = body.length > 900;

  return (
    <section className={className} aria-labelledby={heading ? "seo-text-heading" : undefined}>
      {heading && <h2 id="seo-text-heading" className="heading-2 text-black mb-8">{heading}</h2>}
      <div className="relative">
        <div
          id="seo-text-body"
          className={`flex flex-col gap-4 max-w-3xl ${collapsible && !open ? "max-h-[22rem] overflow-hidden" : ""}`}
        >
          {blocks.map((b, i) => {
            if (b.kind === "h2" || b.kind === "h3") {
              return b.kind === "h2"
                ? <h2 key={i} className="heading-3 text-black mt-4"><Inline text={b.text} /></h2>
                : <h3 key={i} className="body-strong text-black mt-2"><Inline text={b.text} /></h3>;
            }
            if (b.kind === "p") return <p key={i} className="body-l text-black-70 leading-relaxed whitespace-pre-line"><Inline text={b.text} /></p>;
            const List = b.kind === "ul" ? "ul" : "ol";
            return (
              <List key={i} className={`body-l text-black-70 leading-relaxed pl-6 flex flex-col gap-2 ${b.kind === "ul" ? "list-disc" : "list-decimal"} marker:text-main`}>
                {b.items.map((it, j) => <li key={j}><Inline text={it} /></li>)}
              </List>
            );
          })}
        </div>
        {collapsible && !open && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-champagne to-transparent" aria-hidden="true" />
        )}
      </div>
      {collapsible && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="seo-text-body"
          className="mt-6 body-m font-medium text-main underline underline-offset-4 hover:no-underline cursor-pointer"
        >
          {open ? t("collapse") : t("readMore")}
        </button>
      )}
    </section>
  );
}
