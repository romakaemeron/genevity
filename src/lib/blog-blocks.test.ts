import { describe, expect, it } from "vitest";
import { splitArticle } from "./blog-blocks";
import { tagSignature } from "./translate";

describe("splitArticle", () => {
  it("returns a single html run when there are no blocks", () => {
    expect(splitArticle("<p>Hi</p>")).toEqual([{ kind: "html", html: "<p>Hi</p>" }]);
  });

  it("splits prose around services and CTA blocks in order", () => {
    const html =
      '<h2 id="a">A</h2><p>one</p>' +
      '<div data-blog-block="services" data-services="botox, fillers"></div>' +
      "<p>two</p>" +
      '<div data-variant="button" data-heading="Записатися &quot;зараз&quot;" data-blog-block="cta"></div>';
    expect(splitArticle(html)).toEqual([
      { kind: "html", html: '<h2 id="a">A</h2><p>one</p>' },
      { kind: "services", services: ["botox", "fillers"], heading: "" },
      { kind: "html", html: "<p>two</p>" },
      { kind: "cta", variant: "button", heading: 'Записатися "зараз"', text: "", button: "", promo: "" },
    ]);
  });

  it("drops empty blocks and falls back to the button variant", () => {
    const html =
      '<div data-blog-block="services"></div>' +
      '<div data-blog-block="cta" data-variant="promo"></div>' +
      '<div data-blog-block="cta" data-variant="weird"></div>';
    expect(splitArticle(html)).toEqual([
      { kind: "cta", variant: "button", heading: "", text: "", button: "", promo: "" },
    ]);
  });

  it("parses promo and form variants", () => {
    const html =
      '<div data-blog-block="cta" data-variant="promo" data-promo="p-1"></div>' +
      '<div data-blog-block="cta" data-variant="form" data-button="Надіслати"></div>';
    const out = splitArticle(html);
    expect(out[0]).toMatchObject({ kind: "cta", variant: "promo", promo: "p-1" });
    expect(out[1]).toMatchObject({ kind: "cta", variant: "form", button: "Надіслати" });
  });
});

describe("tagSignature with blog blocks", () => {
  const uk = '<p>Текст</p><div data-blog-block="cta" data-variant="button" data-heading="Запишіться"></div>';

  it("accepts translated copy attributes", () => {
    const en = '<p>Text</p><div data-blog-block="cta" data-variant="button" data-heading="Book now"></div>';
    expect(tagSignature(en)).toBe(tagSignature(uk));
  });

  it("rejects a changed structural attribute", () => {
    const bad = '<p>Text</p><div data-blog-block="cta" data-variant="form" data-heading="Book now"></div>';
    expect(tagSignature(bad)).not.toBe(tagSignature(uk));
    const svc = (s: string) => `<div data-blog-block="services" data-services="${s}"></div>`;
    expect(tagSignature(svc("botox"))).not.toBe(tagSignature(svc("botoks")));
  });
});
