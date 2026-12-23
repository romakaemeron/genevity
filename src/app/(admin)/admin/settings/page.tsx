import { sql } from "@/lib/db/client";
import { requireSession } from "../_actions/auth";
import SiteSettingsForm from "./_components/site-settings-form";
import CachePurge from "./_components/cache-purge";
import {
  AdminPageHeader, AdminSectionHeading, AdminList, AdminListItem,
} from "../_components/admin-list";
import { getAdminStrings } from "../_i18n/server";

export default async function SettingsPage() {
  await requireSession();
  const [rows, t] = await Promise.all([
    sql`SELECT * FROM site_settings WHERE id = 1`,
    getAdminStrings(),
  ]);
  const settings = rows[0] || {};

  return (
    <div className="p-8">
      <AdminPageHeader
        title={t.settingsPage.title}
        subtitle={t.settingsPage.subtitle}
      />

      <AdminSectionHeading>{t.cachePage.title}</AdminSectionHeading>
      <div className="mb-10">
        <CachePurge />
      </div>

      <AdminSectionHeading>{t.settingsPage.homepage}</AdminSectionHeading>
      <div className="mb-10">
        <AdminList>
          <AdminListItem
            href="/admin/settings/hero-slides"
            title={t.settingsPage.heroSlides}
            subtitle={t.settingsPage.heroSlidesDesc}
          />
          <AdminListItem
            href="/admin/settings/homepage"
            title={t.settingsPage.homepage}
            subtitle={t.settingsPage.homepageDesc}
          />
          <AdminListItem
            href="/admin/settings/galleries"
            title={t.settingsPage.galleries}
            subtitle={t.settingsPage.galleriesDesc}
          />
          {/* ТЗ #16 §1.1–1.2 — conversion blocks on the homepage. */}
          <AdminListItem
            href="/admin/settings/before-after"
            title={t.settingsPage.beforeAfter}
            subtitle={t.settingsPage.beforeAfterDesc}
          />
          <AdminListItem
            href="/admin/settings/promotions"
            title={t.settingsPage.promotions}
            subtitle={t.settingsPage.promotionsDesc}
          />
          <AdminListItem
            href="/admin/settings/popups"
            title={t.settingsPage.popups}
            subtitle={t.settingsPage.popupsDesc}
          />
        </AdminList>
      </div>

      <AdminSectionHeading>{t.common.edit}</AdminSectionHeading>
      <div className="mb-10">
        <SiteSettingsForm settings={settings} />
      </div>

      <AdminSectionHeading>{t.settingsPage.uiStrings}</AdminSectionHeading>
      <div className="mb-10">
        <AdminList>
          <AdminListItem
            href="/admin/settings/navigation"
            title={t.settingsPage.navigation}
            subtitle={t.settingsPage.navigationDesc}
          />
          <AdminListItem
            href="/admin/settings/ui-strings"
            title={t.settingsPage.uiStrings}
            subtitle={t.settingsPage.uiStringsDesc}
          />
          <AdminListItem
            href="/admin/settings/cta"
            title={t.settingsPage.cta}
            subtitle={t.settingsPage.ctaDesc}
          />
          {/* Not a UI string, but it belongs beside the other things that
              shape what the booking flow offers. */}
          <AdminListItem
            href="/admin/settings/booking-scope"
            title={t.settingsPage.bookingScope}
            subtitle={t.settingsPage.bookingScopeDesc}
          />
        </AdminList>
      </div>
    </div>
  );
}
