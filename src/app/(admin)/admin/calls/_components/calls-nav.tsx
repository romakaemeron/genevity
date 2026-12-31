"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTransition } from "react";
import { RefreshCw } from "lucide-react";
import { toast } from "sonner";
import NativeButton from "@/components/ui/Button";
import { cn } from "@/lib/utils";
import { callsAction } from "./calls-action";
import PullPeriod from "./pull-period";
import { useAdminLocale } from "../../_i18n/context";

const TABS = [
  { key: "overview", href: "/admin/calls" },
  { key: "list", href: "/admin/calls/list" },
  { key: "settings", href: "/admin/calls/settings" },
] as const;

function isActive(pathname: string, href: string): boolean {
  // Operator profiles are reached from the overview.
  if (href === "/admin/calls") return pathname === href || pathname === "/calls" || /^(\/admin)?\/calls\/operators\//.test(pathname);
  // A single call page belongs to the list tab.
  if (href === "/admin/calls/list" && /^(\/admin)?\/calls\/[0-9a-f-]{36}$/i.test(pathname)) return true;
  const bare = href.replace(/^\/admin/, "");
  return [href, bare].some((h) => pathname === h || pathname.startsWith(h + "/"));
}

/** Sub-navigation of the Дзвінки section plus the manual "Синхронізувати зараз". */
export default function CallsNav() {
  const pathname = usePathname() ?? "";
  const { t } = useAdminLocale();
  const s = t.callsSection;
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function sync() {
    startTransition(async () => {
      try {
        const res = await callsAction("syncNow", {});
        if (res.ok) toast.success(s.syncDone(res.inserted, res.processed));
        else toast.error(`${s.syncFailed}: ${res.error ?? ""}`.trim());
        router.refresh();
      } catch {
        toast.error(s.syncFailed);
      }
    });
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 px-8 pt-4">
      <nav className="flex gap-1" aria-label={t.nav.items.calls}>
        {TABS.map((tab) => {
          const active = isActive(pathname, tab.href);
          return (
            <Link
              key={tab.key}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "-mb-px border-b-2 px-3 pb-3 text-sm transition-colors",
                active ? "border-main font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {s[tab.key]}
            </Link>
          );
        })}
      </nav>
      <div className="flex flex-wrap items-center gap-2 pb-3">
        <PullPeriod />
        <NativeButton type="button" variant="neutral" size="sm" onClick={sync} disabled={pending} title={s.syncHint}>
          <span className="inline-flex items-center gap-2" aria-live="polite">
            <RefreshCw size={14} className={cn(pending && "animate-spin")} aria-hidden />
            {pending ? s.syncing : s.syncNow}
          </span>
        </NativeButton>
      </div>
    </div>
  );
}
