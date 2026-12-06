import Link from "next/link";
import { redirect } from "next/navigation";
import { getContext } from "@/lib/auth";
import { createSupabaseServer } from "@/lib/supabase/server";
import { Submit } from "@/components/submit";
import { MainNav } from "@/components/nav";
import { ThemeToggle } from "@/components/theme";
import { AskClaude } from "@/components/ask-claude";
import { Dropdown } from "@/components/dropdown";

async function logout() {
  "use server";
  const supabase = await createSupabaseServer();
  await supabase.auth.signOut();
  redirect("/login");
}

const NEW_ITEMS = [
  { href: "/sales/new", label: "Sale", hint: "Pop-up, Vipps or manual" },
  { href: "/purchases/new", label: "Purchase", hint: "Sample or bulk order" },
  { href: "/products/new", label: "Product", hint: "With sizes and prices" },
  { href: "/shipping", label: "Shipping cost", hint: "From a carrier invoice" },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await getContext();
  const initials = (ctx.email || "?").slice(0, 2).toUpperCase();
  return (
    <div className="mx-auto min-h-screen max-w-[1400px] px-3 py-4 sm:px-6">
      <header className="mb-6 flex flex-wrap items-center gap-3">
        <Link href="/dashboard" aria-label="stok · Dashboard" className="shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/stok.png" alt="stok" width={480} height={175} className="logo-img h-7 w-auto" />
        </Link>
        <div className="order-3 flex w-full md:order-none md:w-auto md:flex-1">
          <MainNav />
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Dropdown summary="+ New" summaryClassName="btn">
              {NEW_ITEMS.map((i) => (
                <Link key={i.href} href={i.href} className="block rounded-xl px-3 py-2 hover:bg-neutral-100">
                  <div className="text-sm font-medium">{i.label}</div>
                  <div className="text-xs text-neutral-500">{i.hint}</div>
                </Link>
              ))}
          </Dropdown>
          <span className="hidden sm:inline-flex">
            <AskClaude prompt="Give me a short overview of how the business is doing this month and the 3 things I should focus on." />
          </span>
          <ThemeToggle />
          <Dropdown summary={initials} summaryClassName="grid h-9 w-9 place-items-center rounded-full bg-neutral-900 text-xs font-bold text-neutral-50">
              <div className="px-3 py-2">
                <div className="text-sm font-medium">{ctx.company.name}</div>
                <div className="truncate text-xs text-neutral-500">{ctx.email}</div>
              </div>
              <Link href="/settings" className="block rounded-xl px-3 py-2 text-sm hover:bg-neutral-100">Settings & integrations</Link>
              <Link href="/settings#ai" className="block rounded-xl px-3 py-2 text-sm hover:bg-neutral-100">Connect Claude</Link>
              <form action={logout}>
                <Submit className="w-full rounded-xl px-3 py-2 text-left text-sm text-red-700 hover:bg-neutral-100">Log out</Submit>
              </form>
          </Dropdown>
        </div>
      </header>
      <main className="min-w-0">{children}</main>
    </div>
  );
}
