"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

/**
 * Lets a page name its own breadcrumb (e.g. an operator's name for a uuid segment) without the
 * shared header knowing about every entity. Keyed by URL path segment.
 */
type Labels = Record<string, string>;
const Ctx = createContext<{ labels: Labels; set: (segment: string, label: string | null) => void }>({
  labels: {}, set: () => {},
});

export function BreadcrumbLabelsProvider({ children }: { children: ReactNode }) {
  const [labels, setLabels] = useState<Labels>({});
  const set = (segment: string, label: string | null) =>
    setLabels((prev) => {
      if (label === null) {
        if (!(segment in prev)) return prev;
        const next = { ...prev };
        delete next[segment];
        return next;
      }
      return prev[segment] === label ? prev : { ...prev, [segment]: label };
    });
  return <Ctx.Provider value={{ labels, set }}>{children}</Ctx.Provider>;
}

export const useBreadcrumbLabels = () => useContext(Ctx).labels;

/** Render on a page to label one path segment in the admin header; removed on unmount. */
export function BreadcrumbLabel({ segment, label }: { segment: string; label: string }) {
  const { set } = useContext(Ctx);
  useEffect(() => {
    set(segment, label);
    return () => set(segment, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [segment, label]);
  return null;
}
