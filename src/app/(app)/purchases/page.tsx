import Link from "next/link";
import { t } from "@/i18n";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";
import { formatNok, d } from "@/lib/money";
import { isoDate } from "@/lib/form";
import { Empty, PageHeader, TableWrap } from "@/components/ui";

export default async function PurchasesPage() {
  const ctx = await getContext();
  const orders = await db.purchaseOrder.findMany({
    where: { companyId: ctx.companyId },
    include: { drop: true, supplier: true, items: true },
    orderBy: { orderDate: "desc" },
  });
  const p = t.purchases;

  return (
    <div className="space-y-4">
      <PageHeader
        title={p.title}
        actions={
          <Link href="/purchases/new" className="btn">
            {p.new}
          </Link>
        }
      />
      {orders.length === 0 ? (
        <Empty>{t.common.empty}</Empty>
      ) : (
        <TableWrap>
          <table className="table">
            <thead>
              <tr>
                <th>{p.orderDate}</th>
                <th>{p.reference}</th>
                <th>{t.products.drop}</th>
                <th>{p.supplier}</th>
                <th>{p.type}</th>
                <th>{p.status}</th>
                <th className="num">{p.quantity}</th>
                <th className="num">{p.landedTotal}</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => {
                const qty = o.items.reduce((s, i) => s + i.quantity, 0);
                const total = o.items.reduce((s, i) => s.plus(d(i.landedUnitCostNok).times(i.quantity)), d(0));
                return (
                  <tr key={o.id}>
                    <td>
                      <Link href={`/purchases/${o.id}`} className="font-medium hover:underline">
                        {isoDate(o.orderDate)}
                      </Link>
                    </td>
                    <td>{o.reference ?? t.common.none}</td>
                    <td>{o.drop?.name ?? t.common.none}</td>
                    <td>{o.supplier?.name ?? t.common.none}</td>
                    <td>{p[o.type]}</td>
                    <td>
                      <span className={`badge ${o.status === "RECEIVED" ? "bg-green-100 text-green-800" : "bg-neutral-100"}`}>{p[o.status]}</span>
                    </td>
                    <td className="num">{qty}</td>
                    <td className="num">{formatNok(total)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      )}
    </div>
  );
}
