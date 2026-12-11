import type { MetadataRoute } from "next";

const BASE = "https://genevity.com.ua";

export default function robots(): MetadataRoute.Robots {
  // Block all crawlers on preview/staging deployments — only production gets indexed.
  // VERCEL_ENV is set by Vercel: "production" | "preview" | "development"
  const isProduction = process.env.VERCEL_ENV === "production";

  if (!isProduction) {
    return {
      rules: [{ userAgent: "*", disallow: ["/", "/card/"] }],
      sitemap: [`${BASE}/sitemap.xml`, `${BASE}/sitemap-images.xml`],
    };
  }

  return {
    rules: [
      {
        // All crawlers (including AI) — allowed everywhere except internal/admin paths.
        // SEO audit §1.4.1: do NOT block AI crawlers.
        userAgent: "*",
        allow: "/",
        disallow: [
          "/admin/",
          "/card/",
          "/api/",
          "/_next/data/",
          "/studio/",
          // App Router RSC payload requests (?_rsc=…) are duplicates of the
          // HTML page — Google was picking them up as separate URLs.
          "/*?_rsc=",
          // ТЗ #23 §1 — blog category filters (/blog?category=…, any locale)
          // are canonicalised to /blog, but a canonical does not stop
          // crawling; Google kept spending budget on them.
          "/*blog?category=",
          // ТЗ #23 §4 — GA4 event collection relayed through the first-party
          // tag gateway. Only this endpoint: the rest of /metrics/ serves
          // gtm.js, which Google must still fetch to render pages.
          "/metrics/ag/g/c",
        ],
      },
    ],
    sitemap: [`${BASE}/sitemap.xml`, `${BASE}/sitemap-images.xml`],
  };
}
