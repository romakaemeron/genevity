/**
 * ТЗ #23 §2–3 — conversion blocks an editor can drop anywhere in a blog
 * article: a "recommended services" card grid and CTA blocks (a booking
 * button that opens the popup, an inline booking form, or a promotion banner).
 *
 * In the stored article HTML a block is an empty marker element:
 *
 *   <div data-blog-block="services" data-services="slug-a,slug-b"></div>
 *   <div data-blog-block="cta" data-variant="button" data-heading="…"
 *        data-text="…" data-button="…"></div>
 *   <div data-blog-block="cta" data-variant="promo" data-promo="<uuid>"></div>
 *
 * The admin editor (Tiptap node views) writes these, and the public article
 * page splits the HTML on them and renders real components in their place.
 * Keeping them as plain attributes means the body stays one HTML string per
 * locale: nothing new in the DB, and the AI translator carries them across
 * (structural attributes are pinned in translate.ts, the copy attributes are
 * translated).
 */

export type CtaVariant = "button" | "form" | "promo";

export const CTA_VARIANTS: readonly CtaVariant[] = ["button", "form", "promo"];

export interface ServicesBlock {
  kind: "services";
  /** Service slugs, in the editor's order. */
  services: string[];
  /** Optional heading override; empty → the localised default. */
  heading: string;
}

export interface CtaBlock {
  kind: "cta";
  variant: CtaVariant;
  heading: string;
  text: string;
  button: string;
  /** Promotion id, variant "promo" only. */
  promo: string;
}

export type BlogBlock = ServicesBlock | CtaBlock;

export type ArticleSegment = { kind: "html"; html: string } | BlogBlock;

/** Attributes whose values are structure, not copy — translation must keep them verbatim. */
export const BLOG_BLOCK_PINNED_ATTRS = ["data-blog-block", "data-services", "data-variant", "data-promo"] as const;

/** Attributes holding visitor-facing copy — translation should translate them. */
export const BLOG_BLOCK_COPY_ATTRS = ["data-heading", "data-text", "data-button"] as const;

// An empty marker div, optionally wrapped in a <p> some editors add around it.
const BLOCK_RE = /(?:<p>\s*)?<div\b([^>]*\bdata-blog-block="(?:services|cta)"[^>]*)>\s*<\/div>(?:\s*<\/p>)?/gi;
const ATTR_RE = /([a-zA-Z_:][-\w:.]*)\s*=\s*"([^"]*)"/g;

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function readAttrs(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  ATTR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ATTR_RE.exec(raw)) !== null) out[m[1].toLowerCase()] = decodeEntities(m[2]).trim();
  return out;
}

export function splitCsv(v: string | null | undefined): string[] {
  return String(v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

function toBlock(attrs: Record<string, string>): BlogBlock | null {
  if (attrs["data-blog-block"] === "services") {
    const services = splitCsv(attrs["data-services"]);
    return services.length ? { kind: "services", services, heading: attrs["data-heading"] ?? "" } : null;
  }
  if (attrs["data-blog-block"] === "cta") {
    const variant = (CTA_VARIANTS as readonly string[]).includes(attrs["data-variant"])
      ? (attrs["data-variant"] as CtaVariant)
      : "button";
    const promo = attrs["data-promo"] ?? "";
    if (variant === "promo" && !promo) return null;
    return {
      kind: "cta",
      variant,
      heading: attrs["data-heading"] ?? "",
      text: attrs["data-text"] ?? "",
      button: attrs["data-button"] ?? "",
      promo,
    };
  }
  return null;
}

/**
 * Split processed article HTML into prose runs and blocks, in document order.
 * A malformed or empty block (no services picked, promo without an id) is
 * dropped rather than rendered as an empty box.
 */
export function splitArticle(html: string): ArticleSegment[] {
  const out: ArticleSegment[] = [];
  let last = 0;
  BLOCK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = BLOCK_RE.exec(html)) !== null) {
    const before = html.slice(last, m.index);
    if (before.trim()) out.push({ kind: "html", html: before });
    const block = toBlock(readAttrs(m[1]));
    if (block) out.push(block);
    last = m.index + m[0].length;
  }
  const rest = html.slice(last);
  if (rest.trim()) out.push({ kind: "html", html: rest });
  return out;
}
