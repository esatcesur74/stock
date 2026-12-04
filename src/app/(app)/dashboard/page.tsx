import Link from "next/link";
import { t } from "@/i18n";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";
import { formatNok, formatPct, formatNum } from "@/lib/money";
import { estimateVsActual, margin, salesAnalytics, stockValuation } from "@/modules/dashboard/queries";
import { DownloadLink, Empty, PageHeader, Stat, TableWrap } from "@/components/ui";
import { Submit } from "@/components/submit";

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ year?: string; drop?: string }> }) {
  const ctx = await getContext();
  const sp = await searchParams;
  const nowYear = Number(new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Oslo" }).slice(0, 4));
  const year = sp.year === "all" ? undefined : Number(sp.year ?? nowYear);
  const dropId = sp.drop || undefined;

  const [a, stock, est, drops] = await Promise.all([
    salesAnalytics(ctx.companyId, { year, dropId }),
    stockValuation(ctx.companyId, dropId),
    estimateVsActual(ctx.companyId, dropId),
    db.drop.findMany({ where: { companyId: ctx.companyId }, orderBy: { name: "asc" } }),
  ]);
  const D = t.dashboard;
  const tot = a.total;
  const years = Array.from(new Set([nowYear, ...a.years])).sort((x, y) => y - x);
  const q = new URLSearchParams({ ...(sp.year ? { year: sp.year } : {}), ...(dropId ? { drop: dropId } : {}) }).toString();

  return (
    <div className="space-y-6">
      <PageHeader
        title={D.title}
        actions={
          <>
            <DownloadLink href={`/api/export/drops?format=xlsx&${q}`}>Excel</DownloadLink>
            <DownloadLink href={`/api/export/drops?format=csv&${q}`}>CSV</DownloadLink>
          </>
        }
      />
      <form className="flex flex-wrap gap-2">
        <select className="input max-w-[10rem]" name="year" defaultValue={sp.year ?? String(nowYear)}>
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
          <option value="all">{t.common.all}</option>
        </select>
        <select className="input max-w-xs" name="drop" defaultValue={dropId ?? ""}>
          <option value="">{`${t.common.all} drop'lar`}</option>
          {drops.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <Submit className="btn-secondary">{t.common.search}</Submit>
      </form>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label={D.revenue} value={formatNok(tot.revenue)} sub={`${tot.orders} sipariş · ${tot.units} adet`} />
        <Stat label={D.cost} value={formatNok(tot.cost)} />
        <Stat label={`${D.shipping} (ödenen − alınan)`} value={formatNok(tot.shippingPaid.minus(tot.shippingCharged))} sub={`${D.fees}: ${formatNok(tot.fees)}`} />
        <Stat
          label={`${D.profit} · ${D.margin} ${formatPct(margin(tot))}`}
          value={formatNok(tot.profit)}
          tone={tot.profit.isNeg() ? "neg" : "pos"}
          sub={a.afterTax ? `${D.afterTax}: ${formatNok(a.afterTax)}` : undefined}
        />
      </div>

      <section className="space-y-2">
        <h2 className="font-semibold">{D.byDrop}</h2>
        {a.byDrop.length === 0 ? (
          <Empty>{t.common.empty}</Empty>
        ) : (
          <TableWrap>
            <table className="table min-w-[760px]">
              <thead>
                <tr>
                  <th>{t.products.drop}</th>
                  <th className="num">{D.unitsSold}</th>
                  <th className="num">{D.revenue}</th>
                  <th className="num">{D.cost}</th>
                  <th className="num">{D.shipping}</th>
                  <th className="num">{D.fees}</th>
                  <th className="num">{D.profit}</th>
                  <th className="num">{D.margin}</th>
                </tr>
              </thead>
              <tbody>
                {a.byDrop.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <Link href={`/dashboard?drop=${r.id === "none" ? "" : r.id}&year=${sp.year ?? nowYear}`} className="hover:underline">
                        {r.name}
                      </Link>
                    </td>
                    <td className="num">{r.units}</td>
                    <td className="num">{formatNok(r.revenue)}</td>
                    <td className="num">{formatNok(r.cost)}</td>
                    <td className="num">{formatNok(r.shippingPaid.minus(r.shippingCharged))}</td>
                    <td className="num">{formatNok(r.fees)}</td>
                    <td className={`num ${r.profit.isNeg() ? "text-red-700" : ""}`}>{formatNok(r.profit)}</td>
                    <td className="num">{formatPct(margin(r))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-2">
          <h2 className="font-semibold">{D.monthly}</h2>
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>{D.period}</th>
                  <th className="num">{D.revenue}</th>
                  <th className="num">{D.profit}</th>
                  <th className="num">{D.margin}</th>
                </tr>
              </thead>
              <tbody>
                {a.byMonth.map((m) => (
                  <tr key={m.month}>
                    <td>{m.month}</td>
                    <td className="num">{formatNok(m.revenue)}</td>
                    <td className="num">{formatNok(m.profit)}</td>
                    <td className="num">{formatPct(margin(m))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <h2 className="pt-2 font-semibold">{D.yearly}</h2>
          <TableWrap>
            <table className="table">
              <tbody>
                {a.byYear.map((y) => (
                  <tr key={y.year}>
                    <td>{y.year}</td>
                    <td className="num">{formatNok(y.revenue)}</td>
                    <td className="num">{formatNok(y.profit)}</td>
                    <td className="num">{formatPct(margin(y))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </section>

        <section className="space-y-2">
          <h2 className="font-semibold">{D.bestSellers}</h2>
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>{t.products.sku}</th>
                  <th className="num">{D.unitsSold}</th>
                  <th className="num">{D.revenue}</th>
                  <th className="num">{D.profit}</th>
                </tr>
              </thead>
              <tbody>
                {a.bestSellers.map((b) => (
                  <tr key={b.sku + b.name}>
                    <td>
                      <div className="font-mono text-xs">{b.sku}</div>
                      <div className="text-xs text-neutral-500">{b.name}</div>
                    </td>
                    <td className="num">{b.units}</td>
                    <td className="num">{formatNok(b.revenue)}</td>
                    <td className="num">{formatNok(b.profit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <Stat label={D.stockValue} value={formatNok(stock.total)} sub={<Link href="/stock" className="underline">{t.nav.stock}</Link>} />
        </section>
      </div>

      <section className="space-y-2">
        <h2 className="font-semibold">{D.estVsActual}</h2>
        {est.length === 0 ? (
          <Empty>{t.common.empty}</Empty>
        ) : (
          <TableWrap>
            <table className="table">
              <thead>
                <tr>
                  <th>{t.products.title}</th>
                  <th>{t.products.drop}</th>
                  <th className="num">{t.purchases.estimate}</th>
                  <th className="num">{t.purchases.landed}</th>
                  <th className="num">{t.purchases.diff}</th>
                </tr>
              </thead>
              <tbody>
                {est.map((r) => (
                  <tr key={r.id}>
                    <td>{r.name}</td>
                    <td>{r.drop}</td>
                    <td className="num">{r.estimate ? formatNok(r.estimate) : t.common.none}</td>
                    <td className="num">{r.actual ? formatNok(r.actual) : t.common.none}</td>
                    <td className={`num ${r.diff?.isPos() ? "text-red-700" : "text-green-700"}`}>
                      {r.diff ? `${r.diff.isPos() ? "+" : ""}${formatNum(r.diff)}` : t.common.none}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </section>
    </div>
  );
}
