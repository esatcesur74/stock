import Link from "next/link";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";
import { d, formatNok, formatPct, type Decimal } from "@/lib/money";
import { margin, salesAnalytics, stockValuation } from "@/modules/dashboard/queries";
import { terminSummary } from "@/modules/mva/summary";
import { mvaTermin } from "@/modules/mva/mva";
import { lowStockThreshold } from "@/modules/inventory/stock";
import { AskClaude } from "@/components/ask-claude";

const TERM_LABEL = ["", "Jan–Feb", "Mar–Apr", "May–Jun", "Jul–Aug", "Sep–Oct", "Nov–Dec"];
const DUE = ["", "10 Apr", "10 Jun", "31 Aug", "10 Oct", "10 Dec", "10 Feb"];
const MONTH = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function osloToday() {
  return new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Oslo" }) + "T00:00:00Z");
}

const kr = (v: Decimal | number) => formatNok(v).replace(/\s?kr$/, "");

function change(cur: Decimal, prev: Decimal | undefined) {
  if (!prev || prev.isZero()) return null;
  return cur.minus(prev).div(prev.abs()).times(100).toNumber();
}

function Change({ value, label }: { value: number | null; label: string }) {
  if (value === null) return null;
  return (
    <span className={`chip ${value >= 0 ? "text-profit" : "text-red-700"}`}>
      {value >= 0 ? "▲" : "▼"} {Math.abs(value).toFixed(0)}% {label}
    </span>
  );
}

function Card({ title, href, children, className = "" }: { title: string; href?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`card ${className}`}>
      <div className="flex items-center justify-between">
        <span className="text-sm text-neutral-600">{title}</span>
        {href && (
          <Link href={href} className="grid h-7 w-7 place-items-center rounded-full bg-neutral-100 text-xs text-neutral-500 hover:text-neutral-900" aria-label={`Open ${title}`}>
            ↗
          </Link>
        )}
      </div>
      {children}
    </div>
  );
}

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const ctx = await getContext();
  const sp = await searchParams;
  const today = osloToday();
  const nowYear = today.getUTCFullYear();
  const year = sp.year === "all" ? undefined : Number(sp.year ?? nowYear);
  const from = year ? new Date(Date.UTC(year, 0, 1)) : undefined;
  const to = year ? new Date(Date.UTC(year + 1, 0, 1)) : undefined;
  const period = { companyId: ctx.companyId, status: { not: "CANCELLED" as const }, ...(from ? { soldAt: { gte: from, lt: to } } : {}) };
  const cur = mvaTermin(today);

  const [a, stock, channels, recent, variants, unlinkedShipping, unmatchedVipps, noCost, vat] = await Promise.all([
    salesAnalytics(ctx.companyId, { year }),
    stockValuation(ctx.companyId),
    db.sale.groupBy({ by: ["channel"], where: period, _sum: { grossTotalNok: true, profitNok: true }, _count: true }),
    db.sale.findMany({
      where: { companyId: ctx.companyId, status: { not: "CANCELLED" } },
      include: { items: { select: { title: true } } },
      orderBy: { soldAt: "desc" },
      take: 6,
    }),
    db.variant.findMany({ where: { companyId: ctx.companyId, archived: false, product: { archived: false } }, select: { stockQty: true, lowStockThreshold: true } }),
    db.shippingCost.count({ where: { companyId: ctx.companyId, saleId: null } }),
    db.paymentTransaction.count({ where: { companyId: ctx.companyId, provider: "VIPPS", entryType: "capture", saleId: null } }),
    db.saleItem.count({ where: { companyId: ctx.companyId, costSource: "NONE", sale: { status: { not: "CANCELLED" } } } }),
    terminSummary(ctx.companyId, cur.year, cur.termin),
  ]);

  const tot = a.total;
  const prev = year ? a.byYear.find((y) => y.year === year - 1) : undefined;
  const years = Array.from(new Set([nowYear, ...a.years])).sort((x, y) => y - x).slice(0, 3);
  const gross = channels.reduce((s, c) => s.plus(d(c._sum.grossTotalNok)), d(0));
  const orders = channels.reduce((s, c) => s + c._count, 0);

  const group = (keys: string[]) => {
    const rows = channels.filter((c) => keys.includes(c.channel));
    const rev = rows.reduce((s, c) => s.plus(d(c._sum.grossTotalNok)), d(0));
    const profit = rows.reduce((s, c) => s.plus(d(c._sum.profitNok)), d(0));
    const count = rows.reduce((s, c) => s + c._count, 0);
    return { rev, profit, count, aov: count ? rev.div(count) : d(0) };
  };
  const online = group(["SHOPIFY"]);
  const popup = group(["VIPPS", "POPUP"]);
  const other = group(["INVOICE", "MANUAL"]);
  const onlinePct = gross.isZero() ? 0 : online.rev.div(gross).times(100).toNumber();
  const popupPct = gross.isZero() ? 0 : popup.rev.div(gross).times(100).toNumber();

  const lowStock = variants.filter((v) => v.stockQty <= lowStockThreshold(v, ctx.company.lowStockDefault)).length;
  const attention = [
    { n: lowStock, label: "products low on stock", href: "/stock?low=1" },
    { n: noCost, label: "sold items without a cost", href: "/sales" },
    { n: unmatchedVipps, label: "Vipps payments not matched", href: "/sales/vipps" },
    { n: unlinkedShipping, label: "shipping costs not linked", href: "/shipping?open=1" },
  ].filter((x) => x.n > 0);

  // Last 6 months of the selected period
  const months = a.byMonth.slice(-6);
  const maxMonth = Math.max(1, ...months.map((m) => m.revenue.plus(m.shippingPaid).toNumber()));
  const label = year ? String(year) : "all time";
  const shipResult = tot.shippingCharged.minus(tot.shippingPaid);

  const claudePrompt = `Here are my numbers for ${label}: net revenue ${kr(tot.revenue)} kr (excl. VAT), product cost ${kr(tot.cost)} kr, shipping paid ${kr(tot.shippingPaid)} kr, payment fees ${kr(tot.fees)} kr, net profit ${kr(tot.profit)} kr, margin ${formatPct(margin(tot))}, ${tot.orders} orders, ${tot.units} units. Online (Shopify) ${kr(online.rev)} kr in ${online.count} orders, pop-up/Vipps ${kr(popup.rev)} kr in ${popup.count} orders. Monthly profit: ${months.map((m) => `${m.month} ${kr(m.profit)}`).join(", ")}. What stands out, and what are 3 concrete things I can do to improve profit?`;

  return (
    <div className="space-y-3">
      <div className="mb-2 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <div className="text-sm text-neutral-500">{ctx.company.name}</div>
        </div>
        <div className="inline-flex gap-1 rounded-full border border-neutral-100 bg-white p-1">
          {years.map((y) => (
            <Link key={y} href={`/dashboard?year=${y}`} className={`tab ${year === y ? "tab-on" : ""}`}>
              {y}
            </Link>
          ))}
          <Link href="/dashboard?year=all" className={`tab ${!year ? "tab-on" : ""}`}>
            All
          </Link>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-[1fr_1.45fr_1.15fr]">
        {/* Left */}
        <div className="flex flex-col gap-3">
          <Card title="Revenue (incl. VAT)">
            <div className="mt-3 text-3xl font-semibold tracking-tight">
              {kr(gross)}
              <span className="text-base text-neutral-500"> kr</span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-neutral-500">
              {orders} orders · {tot.units} units
              <Change value={change(tot.revenue, prev?.revenue)} label={`vs ${year ? year - 1 : ""}`} />
            </div>
          </Card>

          <Card title="Online vs Pop-up" href="/stats">
            <div className="mt-4 flex h-2.5 overflow-hidden rounded-full bg-neutral-100">
              <i className="block h-full bg-online" style={{ width: `${onlinePct}%` }} />
              <i className="block h-full bg-popup" style={{ width: `${popupPct}%` }} />
            </div>
            <div className="mt-4 grid grid-cols-[1fr_auto_auto] items-center gap-x-4 gap-y-2 text-sm">
              <span />
              <span className="text-right text-[10px] tracking-wide text-neutral-500 uppercase">Revenue</span>
              <span className="text-right text-[10px] tracking-wide text-neutral-500 uppercase">Profit</span>
              {[
                { name: "Online", dot: "bg-online", g: online },
                { name: "Pop-up", dot: "bg-popup", g: popup },
                ...(other.count ? [{ name: "Other", dot: "bg-neutral-400", g: other }] : []),
              ].map((r) => (
                <div key={r.name} className="contents">
                  <span>
                    <i className={`mr-2 inline-block h-2 w-2 rounded-full ${r.dot}`} />
                    {r.name} <span className="text-neutral-500">· {r.g.count}</span>
                  </span>
                  <span className="num">{kr(r.g.rev)}</span>
                  <span className="num text-profit">{kr(r.g.profit)}</span>
                </div>
              ))}
            </div>
            <div className="mt-3 flex justify-between text-xs text-neutral-500">
              <span>Avg order online {kr(online.aov)} kr</span>
              <span>pop-up {kr(popup.aov)} kr</span>
            </div>
          </Card>

          <Card title="Needs attention">
            {attention.length === 0 ? (
              <div className="mt-3 text-sm text-neutral-500">All good. Nothing to fix right now.</div>
            ) : (
              <div className="mt-2 divide-y divide-neutral-100">
                {attention.map((x) => (
                  <Link key={x.label} href={x.href} className="flex items-center justify-between py-2.5 text-sm hover:text-neutral-900">
                    <span>
                      <b className="mr-1.5 text-red-700">{x.n}</b>
                      {x.label}
                    </span>
                    <span className="text-neutral-400">→</span>
                  </Link>
                ))}
              </div>
            )}
          </Card>
        </div>

        {/* Middle */}
        <div className="flex flex-col gap-3">
          <div className="hero relative min-h-[200px]">
            <div className="flex items-center justify-between">
              <span className="text-sm opacity-70">Net profit · {label}</span>
              <AskClaude prompt={claudePrompt} label="Ask Claude" variant="hero" />
            </div>
            <div className="mt-5 text-5xl font-semibold tracking-tight sm:text-6xl">
              {kr(tot.profit)}
              <span className="text-2xl opacity-50"> kr</span>
            </div>
            <div className="mt-4 flex flex-wrap gap-1.5 text-xs">
              <span className="rounded-full bg-[var(--profit)] px-2.5 py-1 font-semibold text-black">Margin {formatPct(margin(tot))}</span>
              {a.afterTax && <span className="rounded-full bg-[var(--hero-text)] px-2.5 py-1 text-[var(--hero-from)]">After tax {kr(a.afterTax)} kr</span>}
              {change(tot.profit, prev?.profit) !== null && (
                <span className="rounded-full bg-[var(--hero-text)] px-2.5 py-1 text-[var(--hero-from)]">
                  {change(tot.profit, prev?.profit)! >= 0 ? "▲" : "▼"} {Math.abs(change(tot.profit, prev?.profit)!).toFixed(0)}% vs {year! - 1}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <Card title="Avg order">
              <div className="mt-3 text-xl font-semibold sm:text-2xl">{kr(orders ? gross.div(orders) : 0)} <span className="text-sm text-neutral-500">kr</span></div>
            </Card>
            <Card title="Stock value">
              <div className="mt-3 text-xl font-semibold sm:text-2xl">{kr(stock.total)} <span className="text-sm text-neutral-500">kr</span></div>
            </Card>
            <Card title="Shipping">
              <div className={`mt-3 text-xl font-semibold sm:text-2xl ${shipResult.isNeg() ? "text-red-700" : "text-profit"}`}>
                {shipResult.isNeg() ? "" : "+"}
                {kr(shipResult)} <span className="text-sm text-neutral-500">kr</span>
              </div>
              <div className="mt-1 hidden text-[11px] text-neutral-500 sm:block">charged − paid</div>
            </Card>
          </div>

          <Card title="Monthly profit" href="/stats">
            {months.length === 0 ? (
              <div className="py-10 text-center text-sm text-neutral-500">No sales in this period yet.</div>
            ) : (
              <>
                <div className="mt-4 flex h-44 items-end gap-3">
                  {months.map((m) => {
                    const parts = [
                      { v: m.cost, c: "bg-neutral-300" },
                      { v: m.shippingPaid, c: "bg-neutral-400" },
                      { v: m.fees, c: "bg-neutral-500" },
                      { v: m.profit.isNeg() ? d(0) : m.profit, c: "bg-profit" },
                    ];
                    return (
                      <div key={m.month} className="flex flex-1 flex-col items-stretch gap-[3px]" title={`${m.month}: profit ${formatNok(m.profit)}`}>
                        {parts.reverse().map((p, i) => (
                          <div key={i} className={`rounded-md ${p.c}`} style={{ height: `${(p.v.toNumber() / maxMonth) * 150}px` }} />
                        ))}
                        <span className="mt-1 text-center text-[10px] text-neutral-500">{MONTH[Number(m.month.slice(5)) - 1]}</span>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-3 flex flex-wrap justify-center gap-4 text-[11px] text-neutral-500">
                  <span><i className="mr-1.5 inline-block h-2 w-2 rounded-full bg-neutral-300" />Product cost</span>
                  <span><i className="mr-1.5 inline-block h-2 w-2 rounded-full bg-neutral-400" />Shipping</span>
                  <span><i className="mr-1.5 inline-block h-2 w-2 rounded-full bg-neutral-500" />Fees</span>
                  <span><i className="mr-1.5 inline-block h-2 w-2 rounded-full bg-profit" />Profit</span>
                </div>
              </>
            )}
          </Card>
        </div>

        {/* Right */}
        <div className="flex flex-col gap-3">
          <Card title="Recent sales" href="/sales">
            {recent.length === 0 ? (
              <div className="py-8 text-center text-sm text-neutral-500">
                No sales yet. <Link href="/sales/new" className="underline">Add one</Link>
              </div>
            ) : (
              <div className="mt-2 divide-y divide-neutral-100">
                {recent.map((s) => {
                  const isOnline = s.channel === "SHOPIFY";
                  const raw = s.raw as { shipping_address?: { city?: string } } | null;
                  return (
                    <Link key={s.id} href={`/sales/${s.id}`} className="flex items-center gap-3 py-2.5">
                      <span
                        className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl text-[10px] font-bold ${isOnline ? "bg-online/15 text-online" : "bg-popup/15 text-popup"}`}
                      >
                        {isOnline ? "WEB" : "POP"}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">
                          {s.orderNumber ?? (isOnline ? "Online" : "Pop-up")} · {s.items.map((i) => i.title?.split(" · ")[0]).filter(Boolean).join(", ") || "—"}
                        </span>
                        <span className="block text-xs text-neutral-500">
                          {s.soldAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Europe/Oslo" })}
                          {raw?.shipping_address?.city ? ` · ${raw.shipping_address.city}` : ""}
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="block text-sm font-semibold">{formatNok(s.grossTotalNok)}</span>
                        <span className={`block text-[11px] ${d(s.profitNok).isNeg() ? "text-red-700" : "text-profit"}`}>{kr(d(s.profitNok))} profit</span>
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}
          </Card>

          <Link href={`/mva?year=${cur.year}&termin=${cur.termin}`} className="card block bg-gradient-to-br from-neutral-100 to-white">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold tracking-[0.1em]">VAT · {TERM_LABEL[cur.termin].toUpperCase()}</span>
              <span className="chip">Due {DUE[cur.termin]}</span>
            </div>
            <div className="mt-4 text-3xl font-semibold tracking-tight">
              {kr(vat.netPayable)}
              <span className="text-base text-neutral-500"> kr</span>
            </div>
            <div className="mt-3 grid grid-cols-[1fr_auto] gap-1 text-xs text-neutral-500">
              <span>Output VAT</span>
              <b className="text-right font-semibold text-neutral-900">{kr(vat.outputMva)}</b>
              <span>Import VAT</span>
              <b className="text-right font-semibold text-neutral-900">−{kr(vat.importMva)}</b>
              <span>Shipping VAT</span>
              <b className="text-right font-semibold text-neutral-900">−{kr(vat.inputMvaShipping)}</b>
            </div>
          </Link>

          <Card title="Best sellers" href="/stats">
            {a.bestSellers.length === 0 ? (
              <div className="mt-3 text-sm text-neutral-500">—</div>
            ) : (
              <div className="mt-3 space-y-2.5">
                {a.bestSellers.slice(0, 4).map((b) => (
                  <div key={b.sku + b.name} className="text-sm">
                    <div className="flex justify-between gap-2">
                      <span className="truncate">{b.name}</span>
                      <b>{b.units}</b>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-neutral-100">
                      <i className="block h-full rounded-full bg-neutral-900" style={{ width: `${(b.units / Math.max(1, a.bestSellers[0].units)) * 100}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
