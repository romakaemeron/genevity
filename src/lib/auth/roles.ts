export type Role = "admin" | "marketing" | "support" | "frontdesk" | "callcenter";

export const ROLE_LEVEL: Record<Role, number> = {
  admin: 3,
  marketing: 2,
  support: 1,
  frontdesk: 0,
  callcenter: 0,
};

const KNOWN_FULL_ROLES = new Set<string>(["admin", "marketing", "support"]);
const SCAN_TOKEN_PATH = /^\/admin\/scan\/[A-Za-z0-9_-]{32}\/?$/;

export function isFullRole(role: string): boolean {
  return KNOWN_FULL_ROLES.has(role);
}

/** The calls section pages (`/admin/calls` and below). Server actions post to these paths. */
export function isCallsPagePath(pathname: string): boolean {
  return pathname === "/admin/calls" || pathname.startsWith("/admin/calls/");
}

function isCallsApiPath(pathname: string): boolean {
  return pathname.startsWith("/api/admin/calls/") && pathname.length > "/api/admin/calls/".length;
}

/** Where a role lands after login, or when it opens a page it may not see. */
export function landingPathFor(role: string): string {
  if (isFullRole(role)) return "/admin/dashboard";
  if (role === "callcenter") return "/admin/calls";
  return "/admin/scan";
}

/**
 * Deny-by-default path gate for the narrow roles.
 * Existing full roles are unrestricted (unchanged behavior). `callcenter` may reach only the
 * Дзвінки section (pages and its admin API) plus login/logout; `frontdesk` and any unknown role
 * string may only reach the login and card-scan pages.
 */
export function canAccessPath(role: string, pathname: string): boolean {
  if (isFullRole(role)) return true;

  if (
    pathname.includes("..") ||
    pathname.includes("//") ||
    pathname.includes("\\") ||
    pathname.includes("%")
  ) {
    return false;
  }

  if (pathname === "/admin/login" || pathname === "/admin/logout") return true;

  if (role === "callcenter") return isCallsPagePath(pathname) || isCallsApiPath(pathname);

  if (pathname.includes("/api/admin")) return false;
  if (pathname === "/admin/scan" || pathname === "/admin/scan/") return true;
  return SCAN_TOKEN_PATH.test(pathname);
}
