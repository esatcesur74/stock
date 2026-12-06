import Link from "next/link";
import { revalidatePath } from "next/cache";
import { t } from "@/i18n";
import { db } from "@/lib/db";
import { getContext, requireRole } from "@/lib/auth";
import { int, str } from "@/lib/form";
import { d, formatNok } from "@/lib/money";
import { effectiveUnitCost } from "@/modules/inventory/costing";
import { lowStockThreshold, recordMovement } from "@/modules/inventory/stock";
import { logAudit } from "@/lib/audit";
import { DownloadLink, Empty, PageHeader, Stat, STOCK_TABS, TableWrap, Tabs } from "@/components/ui";
import { AskClaude } from "@/components/ask-claude";
import { Submit } from "@/components/submit";

async function adjust(fd: FormData) {
  "use server";
  const ctx = await requireRole("STAFF");
  const variantId = str(fd, "variantId")!;
  const delta = int(fd, "delta") ?? 0;
  const reason = str(fd, "reason");
  if (!reason) throw new Error("Sebep notu zorunlu");
  await db.$transaction(async (tx) => {
    const m = await recordMovement(tx, { companyId: ctx.companyId, variantId, qtyDelta: delta, type: "ADJUSTMENT", reason, createdBy: ctx.userId });
    if (m) await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "StockMovement", entityId: m.id, action: "CREATE", after: m });
  });
  revalidatePath("/stock");
}

export default async function StockPage({ searchParams }: { searchParams: Promise<{ low?: string; drop?: string }> }) {
  const ctx = await getContext();
  const sp = await searchParams;
  const [drops, variants] = await Promise.all([
    db.drop.findMany({ where: { companyId: ctx.companyId }, orderBy: { name: "asc" } }),
    db.variant.findMany({
      where: { companyId: ctx.companyId, archived: false, product: { archived: false, ...(sp.drop ? { dropId: sp.drop } : {}) } },
      include: { product: { include: { drop: true } } },
      orderBy: [{ product: { name: "asc" } }, { sku: "asc" }],
    }),
  ]);

  const rows = variants.map((v) => {
    const c = effectiveUnitCost({ avgCostNok: v.avgCostNok, estimatedUnitCostNok: v.estimatedUnitCostNok, productEstimatedUnitCostNok: v.product.estimatedUnitCostNok });
    const threshold = lowStockThreshold(v, ctx.company.lowStockDefault);
    return { v, cost: c, value: c.cost.times(Math.max(v.stockQty, 0)), low: v.stockQty <= threshold, threshold };
  });
  const shown = sp.low ? rows.filter((r) => r.low) : rows;
  const totalValue = rows.reduce((s, r) => s.plus(r.value), d(0));
  const totalQty = rows.reduce((s, r) => s + Math.max(r.v.stockQty, 0), 0);
  const lowCount = rows.filter((r) => r.low).length;
  const s = t.stock;

  return (
    <div className="space-y-4">
      <PageHeader
        title={s.title}
        actions={
          <>
            <AskClaude prompt={`My stock value is ${formatNok(totalValue)} across ${totalQty} units, and ${lowCount} variants are at or below their low stock threshold. Which products should I reorder, and how many, based on how fast they sell?`} />
            <DownloadLink href="/api/export/stock?format=xlsx">{t.common.export}</DownloadLink>
          </>
        }
      />
      <Tabs items={STOCK_TABS} active="/stock" />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat label={s.value} value={formatNok(totalValue)} />
        <Stat label={t.products.stock} value={totalQty} />
        <Stat label={s.lowStock} value={lowCount} tone={lowCount ? "neg" : undefined} />
      </div>
      <form className="flex flex-wrap gap-2">
        <select className="input max-w-xs" name="drop" defaultValue={sp.drop ?? ""}>
          <option value="">{t.common.all}</option>
          {drops.map((dr) => (
            <option key={dr.id} value={dr.id}>
              {dr.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="low" value="1" defaultChecked={!!sp.low} /> {s.lowStock}
        </label>
        <Submit className="btn-secondary">{t.common.search}</Submit>
      </form>

      {shown.length === 0 ? (
        <Empty>{t.common.empty}</Empty>
      ) : (
        <TableWrap>
          <table className="table min-w-[900px]">
            <thead>
              <tr>
                <th>{t.products.sku}</th>
                <th>{t.products.title}</th>
                <th>{t.products.drop}</th>
                <th className="num">{t.products.stock}</th>
                <th className="num">{s.unitCost}</th>
                <th className="num">{s.value}</th>
                <th>{s.adjust}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map(({ v, cost, value, low, threshold }) => (
                <tr key={v.id}>
                  <td className="font-mono text-xs">{v.sku}</td>
                  <td>
                    <Link href={`/products/${v.productId}`} className="hover:underline">
                      {v.product.name}
                    </Link>
                    <div className="text-xs text-neutral-500">{[v.color, v.size].filter(Boolean).join(" / ")}</div>
                  </td>
                  <td>{v.product.drop?.name ?? t.common.none}</td>
                  <td className="num">
                    {low && <span className="badge mr-1 bg-red-100 text-red-800" title={`≤ ${threshold}`}>{s.lowStock}</span>}
                    {v.stockQty}
                  </td>
                  <td className="num">
                    {formatNok(cost.cost)}
                    {cost.source === "ESTIMATE" && <span className="block text-xs text-amber-700">{t.purchases.estimate}</span>}
                  </td>
                  <td className="num">{formatNok(value)}</td>
                  <td>
                    <form action={adjust} className="flex gap-1">
                      <input type="hidden" name="variantId" value={v.id} />
                      <input className="input w-16" name="delta" placeholder="±" inputMode="numeric" required />
                      <input className="input w-40" name="reason" placeholder={s.reason} required />
                      <Submit className="btn-secondary">{t.common.save}</Submit>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </div>
  );
}
