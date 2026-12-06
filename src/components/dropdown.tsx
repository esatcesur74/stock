"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";

/** <details> menu that closes on navigation and on clicks outside it. */
export function Dropdown({ summary, summaryClassName, children }: { summary: ReactNode; summaryClassName?: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const path = usePathname();
  useEffect(() => {
    ref.current?.removeAttribute("open");
  }, [path]);
  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) ref.current.removeAttribute("open");
    };
    document.addEventListener("click", close);
    return () => document.removeEventListener("click", close);
  }, []);
  return (
    <details ref={ref} className="relative">
      <summary className={summaryClassName}>{summary}</summary>
      <div className="absolute right-0 z-40 mt-2 w-60 rounded-2xl border border-neutral-200 bg-white p-1.5 shadow-xl">{children}</div>
    </details>
  );
}
