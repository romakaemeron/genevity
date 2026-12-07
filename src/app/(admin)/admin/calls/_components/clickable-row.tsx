"use client";

import { useRouter } from "next/navigation";
import type { MouseEvent, ReactNode } from "react";

/**
 * A table row that opens `href` when clicked anywhere. The row keeps a real <Link> in its first
 * cell for keyboard and screen-reader users; this only adds the mouse target. Clicks on inner
 * links/buttons and text selection are left alone; Ctrl/⌘/middle-click open a new tab.
 */
export default function ClickableRow({ href, className, children }: { href: string; className?: string; children: ReactNode }) {
  const router = useRouter();

  const open = (e: MouseEvent<HTMLTableRowElement>, newTab: boolean) => {
    if ((e.target as HTMLElement).closest("a, button, input, select, textarea, label")) return;
    if (window.getSelection()?.toString()) return;
    if (newTab) window.open(href, "_blank", "noopener");
    else router.push(href);
  };

  return (
    <tr
      className={className}
      onClick={(e) => open(e, e.metaKey || e.ctrlKey)}
      onAuxClick={(e) => { if (e.button === 1) open(e, true); }}
    >
      {children}
    </tr>
  );
}
