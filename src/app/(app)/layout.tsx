import Link from "next/link";
import { redirect } from "next/navigation";
import { t } from "@/i18n";
import { getContext } from "@/lib/auth";
import { createSupabaseServer } from "@/lib/supabase/server";
import { Submit } from "@/components/submit";

const nav = [
  { href: "/dashboard", label: t.nav.dashboard },
  { href: "/products", label: t.nav.products },
  { href: "/drops", label: t.nav.drops },
  { href: "/purchases", label: t.nav.purchases },
  { href: "/stock", label: t.nav.stock },
  { href: "/sales", label: t.nav.sales },
  { href: "/stats", label: t.nav.stats },
  { href: "/shipping", label: t.nav.shipping },
  { href: "/mva", label: t.nav.mva },
  { href: "/settings", label: t.nav.settings },
];

async function logout() {
  "use server";
  const supabase = await createSupabaseServer();
  await supabase.auth.signOut();
  redirect("/login");
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  return (
    <div className="min-h-screen md:flex">
      <aside className="border-b border-neutral-200 bg-white md:sticky md:top-0 md:h-screen md:w-56 md:shrink-0 md:border-r md:border-b-0">
        <div className="flex items-center justify-between px-4 py-3">
          <div>
            <div className="font-semibold">{t.app.name}</div>
            <div className="text-xs text-neutral-500">{ctx.company.name}</div>
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col md:overflow-visible">
          {nav.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className="rounded-md px-3 py-2 text-sm whitespace-nowrap text-neutral-700 hover:bg-neutral-100"
            >
              {n.label}
            </Link>
          ))}
          <form action={logout} className="md:mt-4">
            <Submit className="rounded-md px-3 py-2 text-left text-sm whitespace-nowrap text-neutral-500 hover:bg-neutral-100">
              {t.nav.logout}
            </Submit>
          </form>
        </nav>
      </aside>
      <main className="min-w-0 flex-1 p-4 md:p-6">{children}</main>
    </div>
  );
}
