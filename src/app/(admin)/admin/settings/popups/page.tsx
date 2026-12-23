import { requireSession } from "../../_actions/auth";
import PopupsEditor from "../../_components/popups-editor";
import { adminGetPopups } from "@/lib/db/queries/popups";
import { AdminPageHeader } from "../../_components/admin-list";
import { getAdminStrings } from "../../_i18n/server";

export const dynamic = "force-dynamic";

/** Site-wide promo pop-ups: a dialog on desktop, a bottom drawer on mobile. */
export default async function PopupsPage() {
  await requireSession();
  const [popups, t] = await Promise.all([adminGetPopups(), getAdminStrings()]);

  return (
    <div className="p-8">
      <AdminPageHeader title={t.settingsPage.popups} subtitle={t.settingsPage.popupsPageDesc} />
      <PopupsEditor initial={popups} />
    </div>
  );
}
