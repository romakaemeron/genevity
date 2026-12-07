import { redirect } from "next/navigation";
import { getSession } from "@/app/(admin)/admin/_actions/auth";
import { getUserAccess } from "@/lib/db/queries/users";
import { landingPathFor } from "./roles";

/** The Дзвінки section (pages, server actions, audio, CSV) is for these roles only (spec §7.9). */
export const CALLS_ROLES = new Set(["admin", "callcenter"]);

type Session = NonNullable<Awaited<ReturnType<typeof getSession>>>;

/**
 * The role is re-read from the database on every call (JWTs last 30 days), so a demoted or
 * deleted account loses the section immediately.
 */
async function currentCallsSession(): Promise<{ session: Session | null; allowed: boolean }> {
  const session = await getSession();
  if (!session) return { session: null, allowed: false };
  const access = await getUserAccess(session.userId);
  if (!access) return { session: null, allowed: false };
  return { session: { ...session, role: access.role }, allowed: CALLS_ROLES.has(access.role) };
}

/** Guard for every calls server action: no session → login; any other role → throws "Forbidden". */
export async function requireCallsAccess(): Promise<Session> {
  const { session, allowed } = await currentCallsSession();
  if (!session) redirect("/admin/login");
  if (!allowed) throw new Error("Forbidden");
  return session;
}

/** Guard for calls pages/layouts: other roles are sent to their own landing page. */
export async function requireCallsPage(): Promise<Session> {
  const { session, allowed } = await currentCallsSession();
  if (!session) redirect("/admin/login?next=/admin/calls");
  if (!allowed) redirect(landingPathFor(session.role));
  return session;
}

/** Guard for `/api/admin/calls/*` route handlers: 401 without a session, 403 for other roles. */
export async function requireCallsApiSession(): Promise<{ session: Session } | { response: Response }> {
  const { session, allowed } = await currentCallsSession();
  if (!session) return { response: Response.json({ error: "Unauthorized" }, { status: 401 }) };
  if (!allowed) return { response: Response.json({ error: "Forbidden" }, { status: 403 }) };
  return { session };
}
