import { t } from "@/i18n";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";
import { formatNok } from "@/lib/money";
import { Empty, PageHeader, STOCK_TABS, TableWrap, Tabs } from "@/components/ui";

export default async function MovementsPage() {
  const ctx = await getContext();
  const movements = await db.stockMovement.findMany({
    where: { companyId: ctx.companyId },
    include: { variant: { include: { product: true } } },
    orderBy: { createdAt: "desc" },
    take: 300,
  });
  const s = t.stock;
  return (
    <div className="space-y-4">
      <PageHeader title={s.movements} />
      <Tabs items={STOCK_TABS} active="/stock/movements" />
      {movements.length === 0 ? (
        <Empty>{t.common.empty}</Empty>
      ) : (
        <TableWrap>
          <table className="table">
            <thead>
              <tr>
                <th>{t.common.date}</th>
                <th>{t.products.sku}</th>
                <th>{t.products.title}</th>
                <th>Type</th>
                <th className="num">{s.delta}</th>
                <th className="num">{s.unitCost}</th>
                <th>{s.reason}</th>
              </tr>
            </thead>
            <tbody>
              {movements.map((m) => (
                <tr key={m.id}>
                  <td className="whitespace-nowrap">{m.createdAt.toLocaleString("nb-NO", { timeZone: "Europe/Oslo" })}</td>
                  <td className="font-mono text-xs">{m.variant.sku}</td>
                  <td>{m.variant.product.name}</td>
                  <td>{s[m.type]}</td>
                  <td className={`num ${m.qtyDelta < 0 ? "text-red-700" : "text-green-700"}`}>
                    {m.qtyDelta > 0 ? "+" : ""}
                    {m.qtyDelta}
                  </td>
                  <td className="num">{formatNok(m.unitCostNok)}</td>
                  <td>{m.reason ?? t.common.none}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </div>
  );
}
