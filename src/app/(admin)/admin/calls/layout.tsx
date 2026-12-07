import { requireCallsPage } from "@/lib/auth/calls-access";
import CallsNav from "./_components/calls-nav";

// Writes (incl. "Синхронізувати зараз", maxDuration 300) go through POST /api/admin/calls/action, never server actions.
export const dynamic = "force-dynamic";

/** Дзвінки section shell: roles admin | callcenter only (spec §7.9); everyone else goes to their own landing. */
export default async function CallsLayout({ children }: { children: React.ReactNode }) {
  await requireCallsPage();
  return (
    <>
      <CallsNav />
      {children}
    </>
  );
}
