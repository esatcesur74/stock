import Link from "next/link";
import { t } from "@/i18n";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";
import { formatNok, formatPct } from "@/lib/money";
import { DownloadLink, Empty, PageHeader, SALES_TABS, TableWrap, Tabs } from "@/components/ui";
import type { SaleChannel } from "@/generated/prisma/client";

const GROUPS: Record<string, { label: string; channels: SaleChannel[] }> = {
  online: { label: "Online", channels: ["SHOPIFY"] },
  popup: { label: "Pop-up", channels: ["POPUP", "VIPPS"] },
  other: { label: "Other", channels: ["INVOICE", "MANUAL"] },
};

export default async function SalesPage({ searchParams }: { searchParams: Promise<{ g?: string }> }) {
  const ctx = await getContext();
  const sp = await searchParams;
  const group = sp.g && GROUPS[sp.g] ? sp.g : null;
  const sales = await db.sale.findMany({
    where: { companyId: ctx.companyId, ...(group ? { channel: { in: GROUPS[group].channels } } : {}) },
    orderBy: { soldAt: "desc" },
    take: 300,
  });
  const s = t.sales;
  return (
    <div className="space-y-4">
      <PageHeader
        title={s.title}
        actions={
          <>
            <DownloadLink href="/api/export/sales?format=xlsx">{t.common.export}</DownloadLink>
            <Link href="/sales/new" className="btn">
              + New sale
            </Link>
          </>
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs items={SALES_TABS} active="/sales" />
        <div className="mb-4 inline-flex gap-1 rounded-full border border-neutral-100 bg-white p-1">
          <Link href="/sales" className={`tab ${!group ? "tab-on" : ""}`}>
            {t.common.all}
          </Link>
          {Object.entries(GROUPS).map(([k, v]) => (
            <Link key={k} href={`/sales?g=${k}`} className={`tab ${group === k ? "tab-on" : ""}`}>
              {v.label}
            </Link>
          ))}
        </div>
      </div>
      {sales.length === 0 ? (
        <Empty>
          No sales yet. Shopify orders arrive automatically; <Link href="/sales/new" className="underline">add a pop-up sale</Link>.
        </Empty>
      ) : (
        <TableWrap>
          <table className="table min-w-[800px]">
            <thead>
              <tr>
                <th>{t.common.date}</th>
                <th>{s.order}</th>
                <th>{s.channel}</th>
                <th className="num">{s.gross}</th>
                <th className="num">{s.net}</th>
                <th className="num">{s.cost}</th>
                <th className="num">{s.profit}</th>
                <th className="num">{s.margin}</th>
              </tr>
            </thead>
            <tbody>
              {sales.map((x) => (
                <tr key={x.id}>
                  <td className="whitespace-nowrap">{x.soldAt.toLocaleDateString("nb-NO", { timeZone: "Europe/Oslo" })}</td>
                  <td>
                    <Link href={`/sales/${x.id}`} className="font-medium hover:underline">
                      {x.orderNumber ?? x.id.slice(0, 8)}
                    </Link>
                    {x.status !== "PAID" && <span className="badge ml-1 bg-neutral-100">{x.status}</span>}
                  </td>
                  <td>
                    <span className={`badge ${x.channel === "SHOPIFY" ? "bg-online/15 text-online" : x.channel === "POPUP" || x.channel === "VIPPS" ? "bg-popup/15 text-popup" : "bg-neutral-100 text-neutral-600"}`}>
                      {t.channels[x.channel]}
                    </span>
                  </td>
                  <td className="num">{formatNok(x.grossTotalNok)}</td>
                  <td className="num">{formatNok(x.netRevenueNok)}</td>
                  <td className="num">{formatNok(x.costTotalNok)}</td>
                  <td className={`num ${Number(x.profitNok) < 0 ? "text-red-700" : "text-profit"}`}>{formatNok(x.profitNok)}</td>
                  <td className="num">{formatPct(x.marginPct)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </div>
  );
}
