"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  { href: "/dashboard", label: "Dashboard", match: ["/dashboard"] },
  { href: "/sales", label: "Sales", match: ["/sales", "/shipping"] },
  { href: "/products", label: "Products", match: ["/products", "/drops"] },
  { href: "/stock", label: "Stock", match: ["/stock"] },
  { href: "/purchases", label: "Purchasing", match: ["/purchases"] },
  { href: "/stats", label: "Insights", match: ["/stats"] },
  { href: "/mva", label: "VAT", match: ["/mva"] },
];

export function MainNav() {
  const path = usePathname();
  return (
    <nav className="flex max-w-full gap-1 overflow-x-auto rounded-full border border-neutral-100 bg-white p-1">
      {NAV.map((n) => {
        const on = n.match.some((m) => path === m || path.startsWith(m + "/"));
        return (
          <Link key={n.href} href={n.href} className={`tab ${on ? "tab-on" : ""}`}>
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}
