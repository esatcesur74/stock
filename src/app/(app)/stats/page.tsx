import Link from "next/link";
import { getContext } from "@/lib/auth";
import { formatNok, formatPct, formatNum } from "@/lib/money";
import { estimateVsActual, margin, salesAnalytics } from "@/modules/dashboard/queries";
import { salesStats, shopifyTraffic, type Row } from "@/modules/stats/queries";
import { Empty, PageHeader, Stat, TableWrap } from "@/components/ui";
import { AskClaude } from "@/components/ask-claude";

const PERIODS = [
  { key: "30", label: "30 days", days: 30 },
  { key: "90", label: "90 days", days: 90 },
  { key: "365", label: "1 year", days: 365 },
  { key: "all", label: "All time", days: null },
] as const;

const CHANNEL: Record<string, string> = { SHOPIFY: "Shopify", VIPPS: "Vipps", POPUP: "Pop-up", MANUAL: "Manual", INVOICE: "Invoice" };

function daysAgo(n: number) {
  return new Date(Date.now() - n * 24 * 3600 * 1000);
}

function Bars({ title, rows, label = (k: string) => k }: { title: string; rows: Row[]; label?: (k: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.orders));
  return (
    <div className="card space-y-2.5">
      <div className="text-sm text-neutral-600">{title}</div>
      {rows.length === 0 ? (
        <div className="text-xs text-neutral-500">No data yet</div>
      ) : (
        rows.map((r) => (
          <div key={r.key} className="text-sm">
            <div className="flex justify-between gap-2">
              <span className="truncate">{label(r.key)}</span>
              <span className="whitespace-nowrap text-neutral-500">
                {r.orders} · {formatNok(r.revenue)}
              </span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-neutral-100">
              <div className="h-full rounded-full bg-neutral-900" style={{ width: `${(r.orders / max) * 100}%` }} />
            </div>
          </div>
        ))
      )}
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-4 space-y-3">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

const num = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
/** ShopifyQL rates may come as 0-1 or 0-100 */
const pct = (v: unknown) => {
  const n = num(v);
  if (n === null || Number.isNaN(n)) return "—";
  return formatPct(n <= 1 ? n * 100 : n);
};

export default async function StatsPage({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  const ctx = await getContext();
  const sp = await searchParams;
  const period = PERIODS.find((x) => x.key === sp.p) ?? PERIODS[1];
  const from = period.days ? daysAgo(period.days) : undefined;

  const [s, traffic, a, est] = await Promise.all([
    salesStats(ctx.companyId, from),
    shopifyTraffic(ctx.companyId, period.days ?? 365),
    salesAnalytics(ctx.companyId, {}),
    estimateVsActual(ctx.companyId),
  ]);
  const returningPct = s.newCustomers + s.returningOrders ? (s.returningOrders / (s.newCustomers + s.returningOrders)) * 100 : 0;

  const prompt = `Insights for the last ${period.label.toLowerCase()}: ${s.orders} orders, revenue ${formatNok(s.revenue)} (incl. VAT), profit ${formatNok(s.profit)}, average order ${formatNok(s.aov)}, ${s.customers} customers (${s.newCustomers} new, ${s.returningOrders} repeat orders). Top cities: ${s.cities.slice(0, 5).map((c) => `${c.key} ${c.orders}`).join(", ") || "n/a"}. Channels: ${s.channels.map((c) => `${CHANNEL[c.key] ?? c.key} ${c.orders}`).join(", ") || "n/a"}. Best sellers: ${s.topProducts.slice(0, 5).map((p) => `${p.title} ${p.units}`).join(", ") || "n/a"}.${"error" in traffic ? "" : ` Sessions ${traffic.totals.sessions ?? "?"}, conversion ${pct(traffic.totals.conversion_rate)}.`} What do these numbers tell me, and where should I focus marketing and the next drop?`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Insights"
        sub="Customers, traffic and profit by drop"
        actions={
          <>
            <div className="inline-flex gap-1 rounded-full border border-neutral-100 bg-white p-1">
              {PERIODS.map((x) => (
                <Link key={x.key} href={`/stats?p=${x.key}`} className={`tab ${x.key === period.key ? "tab-on" : ""}`}>
                  {x.label}
                </Link>
              ))}
            </div>
            <AskClaude prompt={prompt} />
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Orders" value={formatNum(s.orders)} />
        <Stat label="Revenue (incl. VAT)" value={formatNok(s.revenue)} sub={`Profit ${formatNok(s.profit)}`} />
        <Stat label="Avg order" value={formatNok(s.aov)} />
        <Stat label="Customers" value={formatNum(s.customers)} sub={`${s.newCustomers} new · ${s.returningOrders} repeat orders (${formatPct(returningPct)})`} />
      </div>

      <Section id="traffic" title="Website traffic">
        {"error" in traffic ? (
          <Empty>{traffic.error}</Empty>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Stat label="Sessions" value={formatNum(num(traffic.totals.sessions) ?? 0)} />
              <Stat label="Conversion rate" value={pct(traffic.totals.conversion_rate)} />
              <Stat label="Added to cart" value={formatNum(num(traffic.totals.sessions_with_cart_additions) ?? 0)} />
              <Stat label="Reached checkout" value={formatNum(num(traffic.totals.sessions_that_reached_checkout) ?? 0)} />
              <Stat label="Purchased" value={formatNum(num(traffic.totals.sessions_that_completed_checkout) ?? 0)} />
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {[
                { title: "Traffic source", rows: traffic.bySource, key: "referrer_source" },
                { title: "Device", rows: traffic.byDevice, key: "session_device_type" },
              ].map((t) => (
                <TableWrap key={t.title}>
                  <table className="table">
                    <thead>
                      <tr>
                        <th>{t.title}</th>
                        <th className="num">Sessions</th>
                        <th className="num">Conversion</th>
                      </tr>
                    </thead>
                    <tbody>
                      {t.rows.map((r, i) => (
                        <tr key={i}>
                          <td>{String(r[t.key] ?? "—")}</td>
                          <td className="num">{formatNum(num(r.sessions) ?? 0)}</td>
                          <td className="num">{pct(r.conversion_rate)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              ))}
            </div>
          </>
        )}
      </Section>

      <Section id="customers" title="Where customers buy">
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          <Bars title="City" rows={s.cities} />
          <Bars title="Region (fylke)" rows={s.regions} />
          <Bars title="Country" rows={s.countries} />
          <Bars title="Channel" rows={s.channels} label={(k) => CHANNEL[k] ?? k} />
          <Bars title="Referring site" rows={s.sources} />
          <Bars title="Day of week" rows={s.weekdays} />
        </div>
      </Section>

      <Section id="drops" title="Profit by drop · all time">
        {a.byDrop.length === 0 ? (
          <Empty>No sales yet.</Empty>
        ) : (
          <TableWrap>
            <table className="table min-w-[720px]">
              <thead>
                <tr>
                  <th>Drop</th>
                  <th className="num">Units</th>
                  <th className="num">Net revenue</th>
                  <th className="num">Cost</th>
                  <th className="num">Shipping result</th>
                  <th className="num">Fees</th>
                  <th className="num">Profit</th>
                  <th className="num">Margin</th>
                </tr>
              </thead>
              <tbody>
                {a.byDrop.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}</td>
                    <td className="num">{r.units}</td>
                    <td className="num">{formatNok(r.revenue)}</td>
                    <td className="num">{formatNok(r.cost)}</td>
                    <td className="num">{formatNok(r.shippingCharged.minus(r.shippingPaid))}</td>
                    <td className="num">{formatNok(r.fees)}</td>
                    <td className={`num ${r.profit.isNeg() ? "text-red-700" : "text-profit"}`}>{formatNok(r.profit)}</td>
                    <td className="num">{formatPct(margin(r))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section id="years" title="By year">
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>Year</th>
                  <th className="num">Orders</th>
                  <th className="num">Net revenue</th>
                  <th className="num">Profit</th>
                  <th className="num">Margin</th>
                </tr>
              </thead>
              <tbody>
                {a.byYear.map((y) => (
                  <tr key={y.year}>
                    <td>{y.year}</td>
                    <td className="num">{y.orders}</td>
                    <td className="num">{formatNok(y.revenue)}</td>
                    <td className="num text-profit">{formatNok(y.profit)}</td>
                    <td className="num">{formatPct(margin(y))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Section>

        <Section id="best" title="Best sellers">
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th className="num">Units</th>
                  <th className="num">Net revenue</th>
                  <th className="num">Profit</th>
                </tr>
              </thead>
              <tbody>
                {a.bestSellers.map((b) => (
                  <tr key={b.sku + b.name}>
                    <td>
                      <div>{b.name}</div>
                      <div className="font-mono text-xs text-neutral-500">{b.sku}</div>
                    </td>
                    <td className="num">{b.units}</td>
                    <td className="num">{formatNok(b.revenue)}</td>
                    <td className="num">{formatNok(b.profit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Section>
      </div>

      <Section id="cost" title="Estimated vs actual unit cost">
        {est.length === 0 ? (
          <Empty>No products yet.</Empty>
        ) : (
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Drop</th>
                  <th className="num">Estimate</th>
                  <th className="num">Actual (landed)</th>
                  <th className="num">Difference</th>
                </tr>
              </thead>
              <tbody>
                {est.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}</td>
                    <td>{r.drop}</td>
                    <td className="num">{r.estimate ? formatNok(r.estimate) : "—"}</td>
                    <td className="num">{r.actual ? formatNok(r.actual) : "—"}</td>
                    <td className={`num ${r.diff?.isPos() ? "text-red-700" : "text-profit"}`}>
                      {r.diff ? `${r.diff.isPos() ? "+" : ""}${formatNum(r.diff)}` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Section>

      <p className="text-xs text-neutral-500">
        Gender isn’t stored by Shopify or Vipps, so it can’t be shown. Customers are counted by Shopify customer, email or name; anonymous Vipps/pop-up sales aren’t counted
        {s.unknownCustomer ? ` (${s.unknownCustomer} orders)` : ""}. {s.repeatCustomers} customers ordered more than once.
      </p>
    </div>
  );
}
