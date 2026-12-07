import { describe, expect, it } from "vitest";
import { canAccessPath, landingPathFor, ROLE_LEVEL } from "./roles";

const TOKEN = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

describe("canAccessPath", () => {
  it("has the expected role levels", () => {
    expect(ROLE_LEVEL).toEqual({ admin: 3, marketing: 2, support: 1, frontdesk: 0, callcenter: 0 });
  });

  it.each([
    "/admin/login",
    "/admin/logout",
    "/admin/scan",
    "/admin/scan/",
    `/admin/scan/${TOKEN}`,
    `/admin/scan/${TOKEN}/`,
  ])("frontdesk may reach %s", (p) => {
    expect(canAccessPath("frontdesk", p)).toBe(true);
  });

  it.each([
    "/admin/forms",
    "/admin/dashboard",
    "/admin/scan/short",
    "/admin/scan/../forms",
    "/admin//forms",
    "/admin/scan/%2e%2e/forms",
    `/admin/scan/${TOKEN}/x`,
    "/api/admin/forms/export",
    "/admin/logout/x",
    "/admin/loyalty",
    "/admin/super/users",
    "/admin/scan\\..\\forms",
    "/admin/scan//",
  ])("frontdesk may not reach %s", (p) => {
    expect(canAccessPath("frontdesk", p)).toBe(false);
  });

  it("leaves existing roles unrestricted", () => {
    expect(canAccessPath("support", "/admin/forms")).toBe(true);
    expect(canAccessPath("admin", "/admin/anything")).toBe(true);
    expect(canAccessPath("marketing", "/api/admin/analytics")).toBe(true);
  });

  it("treats unknown roles as frontdesk", () => {
    expect(canAccessPath("nonsense", "/admin/forms")).toBe(false);
    expect(canAccessPath("nonsense", "/admin/scan")).toBe(true);
    expect(canAccessPath("", "/admin/forms")).toBe(false);
  });
});

describe("canAccessPath callcenter", () => {
  it.each([
    "/admin/login",
    "/admin/logout",
    "/admin/calls",
    "/admin/calls/",
    "/admin/calls/list",
    "/admin/calls/settings",
    "/admin/calls/11111111-1111-4111-8111-111111111111",
    "/api/admin/calls/x/audio",
    "/api/admin/calls/export",
  ])("callcenter may reach %s", (p) => {
    expect(canAccessPath("callcenter", p)).toBe(true);
  });

  it.each([
    "/admin/services",
    "/admin/dashboard",
    "/admin/scan",
    "/admin/callsx",
    "/admin/calls/../services",
    "/admin/calls//x",
    "/admin/calls/%2e%2e/services",
    "/admin/calls\\..\\services",
    "/api/admin/forms",
    "/api/admin/calls",
    "/api/admin/callsx/audio",
    "/api/admin/calls/../forms",
  ])("callcenter may not reach %s", (p) => {
    expect(canAccessPath("callcenter", p)).toBe(false);
  });

  it("frontdesk still cannot reach the calls section", () => {
    expect(canAccessPath("frontdesk", "/admin/calls")).toBe(false);
    expect(canAccessPath("frontdesk", "/api/admin/calls/x/audio")).toBe(false);
  });
});

describe("landingPathFor", () => {
  it("routes each role to its home", () => {
    expect(landingPathFor("admin")).toBe("/admin/dashboard");
    expect(landingPathFor("support")).toBe("/admin/dashboard");
    expect(landingPathFor("callcenter")).toBe("/admin/calls");
    expect(landingPathFor("frontdesk")).toBe("/admin/scan");
    expect(landingPathFor("nonsense")).toBe("/admin/scan");
  });
});
