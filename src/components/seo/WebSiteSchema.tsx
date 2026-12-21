import { JsonLd } from "./JsonLd";

export function WebSiteSchema() {
  return (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: "GENEVITY",
        url: "https://genevity.com.ua",
        inLanguage: ["uk-UA", "ru-UA", "en-UA"],
        // Reference, not an inline node: this component renders on every page,
        // and an inline MedicalOrganization made Google report an extra
        // "Organization" on doctor and service pages. The clinic itself is
        // described once, by OrganizationSchema on the home page.
        publisher: { "@id": "https://genevity.com.ua/#organization" },
        potentialAction: {
          "@type": "SearchAction",
          target: {
            "@type": "EntryPoint",
            urlTemplate: "https://genevity.com.ua/services?q={search_term_string}",
          },
          "query-input": "required name=search_term_string",
        },
      }}
    />
  );
}
