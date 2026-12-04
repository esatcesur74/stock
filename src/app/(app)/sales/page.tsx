import Link from "next/link";
import { t } from "@/i18n";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";
import { formatNok, formatPct } from "@/lib/money";
import { DownloadLink, Empty, PageHeader, TableWrap } from "@/components/ui";

const CHANNELS = ["SHOPIFY", "POPUP", "INVOICE", "VIPPS", "MANUAL"] as const;

export default async function SalesPage({ searchParams }: { searchParams: Promise<{ channel?: string }> }) {
  const ctx = await getContext();
  const sp = await searchParams;
  const channel = CHANNELS.find((c) => c === sp.channel);
  const sales = await db.sale.findMany({
    where: { companyId: ctx.companyId, ...(channel ? { channel } : {}) },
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
            <Link href="/sales/new" className="btn">
              Yeni satış
            </Link>
            <Link href="/sales/vipps" className="btn-secondary">
              Vipps ödemeleri
            </Link>
            <DownloadLink href="/api/export/sales?format=xlsx">{t.common.export} (Excel)</DownloadLink>
          </>
        }
      />
      <div className="flex flex-wrap gap-1 text-sm">
        <Link href="/sales" className={`rounded px-2 py-1 ${!channel ? "bg-neutral-900 text-white" : "bg-white"}`}>
          {t.common.all}
        </Link>
        {CHANNELS.map((c) => (
          <Link key={c} href={`/sales?channel=${c}`} className={`rounded px-2 py-1 ${channel === c ? "bg-neutral-900 text-white" : "bg-white"}`}>
            {t.channels[c]}
          </Link>
        ))}
      </div>
      {sales.length === 0 ? (
        <Empty>{t.common.empty}</Empty>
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
                  <td>{t.channels[x.channel]}</td>
                  <td className="num">{formatNok(x.grossTotalNok)}</td>
                  <td className="num">{formatNok(x.netRevenueNok)}</td>
                  <td className="num">{formatNok(x.costTotalNok)}</td>
                  <td className={`num ${Number(x.profitNok) < 0 ? "text-red-700" : ""}`}>{formatNok(x.profitNok)}</td>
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
