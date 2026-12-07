/**
 * Every exported function of a `"use server"` module under the admin is a public HTTP endpoint:
 * anyone holding its action id can POST to it, with or without a session. The proxy does not stop
 * session-less action posts (the public site needs its own actions), and admin layouts do not run
 * for actions. So each admin server action must check the session itself.
 *
 * That gap shipped once: ~60 admin actions (form submissions with patient phones, deletes, uploads)
 * answered anonymous posts. This test fails when an exported async function in an admin
 * "use server" file has no session/role guard in its body.
 */

import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";
import ts from "typescript";

const ROOT = path.resolve(__dirname, "../../app/(admin)");

/** Functions that must stay callable without a session. */
const PUBLIC_ACTIONS = new Set([
  "_actions/auth.ts:login",
  "_actions/auth.ts:logout",
  "_actions/auth.ts:getSession",
  "_actions/auth.ts:requireSession",
  "_actions/auth.ts:requireAnySession",
]);

/** A call to getSession()/require*() or an isSuper check counts as a guard. */
const GUARD_RE = /\b(getSession|require[A-Z]\w*)\s*\(|\bisSuper\w*\s*\(/;

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

function unguardedActions(): string[] {
  const out: string[] = [];
  for (const file of walk(ROOT)) {
    const src = fs.readFileSync(file, "utf8");
    if (!/^\s*["']use server["']/.test(src)) continue;
    const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
    sf.forEachChild((n) => {
      if (!ts.isFunctionDeclaration(n) || !n.body || !n.name) return;
      if (!n.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return;
      const key = `${path.relative(path.join(ROOT, "admin"), file)}:${n.name.text}`;
      if (PUBLIC_ACTIONS.has(key)) return;
      if (!GUARD_RE.test(n.body.getText(sf))) out.push(key);
    });
  }
  return out;
}

describe("admin server actions", () => {
  it("every exported admin server action checks the session itself", () => {
    expect(unguardedActions()).toEqual([]);
  });
});
