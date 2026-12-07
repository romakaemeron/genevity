import { requireCallsPage } from "@/lib/auth/calls-access";
import CallsNav from "./_components/calls-nav";

// "Синхронізувати зараз" runs as a server action on these pages and analyses up to three calls (~60 s each).
export const maxDuration = 300;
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
