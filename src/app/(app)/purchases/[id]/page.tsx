import { notFound } from "next/navigation";
import { t } from "@/i18n";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";
import { dv } from "@/lib/form";
import { d, formatNok, formatNum, formatUsd } from "@/lib/money";
import { calculateLandedCost } from "@/modules/purchasing/landed-cost";
import { estimatedCost } from "@/modules/inventory/costing";
import { PageHeader, Stat, TableWrap } from "@/components/ui";
import { PurchaseHeaderFields } from "../header-fields";
import { deleteItem, receivePurchase, saveItem, updatePurchase } from "../actions";
import { Submit } from "@/components/submit";

export default async function PurchasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getContext();
  const order = await db.purchaseOrder.findFirst({
    where: { id, companyId: ctx.companyId },
    include: { items: { include: { variant: { include: { product: true } } }, orderBy: { id: "asc" } } },
  });
  if (!order) notFound();

  const [drops, suppliers, variants] = await Promise.all([
    db.drop.findMany({ where: { companyId: ctx.companyId }, orderBy: { name: "asc" } }),
    db.supplier.findMany({ where: { companyId: ctx.companyId }, orderBy: { name: "asc" } }),
    db.variant.findMany({
      where: { companyId: ctx.companyId, archived: false, ...(order.dropId ? { product: { dropId: order.dropId } } : {}) },
      include: { product: true },
      orderBy: [{ product: { name: "asc" } }, { sku: "asc" }],
    }),
  ]);

  const p = t.purchases;
  const calc = calculateLandedCost(order, order.items);
  const byId = new Map(calc.items.map((r) => [r.id, r]));
  const received = order.status === "RECEIVED";
  const variantLabel = (v: (typeof variants)[number]) => `${v.product.name} · ${[v.color, v.size].filter(Boolean).join(" / ")} (${v.sku})`;

  // Tahmini vs gerçek
  let estTotal = d(0);
  let estQty = 0;
  for (const i of order.items) {
    const est = i.variant ? estimatedCost({ estimatedUnitCostNok: i.variant.estimatedUnitCostNok, productEstimatedUnitCostNok: i.variant.product.estimatedUnitCostNok }) : null;
    if (est) {
      estTotal = estTotal.plus(est.times(i.quantity));
      estQty += i.quantity;
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={`${p[order.type]} · ${order.reference ?? order.orderDate.toISOString().slice(0, 10)}`}
        back="/purchases"
        actions={
          !received && (
            <form action={receivePurchase}>
              <input type="hidden" name="id" value={order.id} />
              <Submit className="btn">{p.receive}</Submit>
            </form>
          )
        }
      />
      {received && <p className="rounded bg-green-50 p-2 text-sm text-green-800">{order.type === "BULK" ? p.receivedInfo : p.sampleInfo}</p>}
      {!received && order.type === "SAMPLE" && <p className="rounded bg-amber-50 p-2 text-sm text-amber-800">{p.sampleInfo}</p>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={p.goods} value={formatNok(calc.goodsTotalNok)} />
        <Stat label={`${p.shipping} + ${p.customs} + ${p.other}`} value={formatNok(calc.extraTotalNok)} />
        <Stat label={p.landedTotal} value={formatNok(calc.landedTotalNok)} sub={`${p.importMva}: ${formatNok(order.importMvaNok)} (separate)`} />
        <Stat
          label={`${p.estimate} vs actual`}
          value={estQty ? formatNok(calc.landedTotalNok.minus(estTotal)) : t.common.none}
          sub={estQty ? `${p.estimate}: ${formatNok(estTotal)}` : undefined}
          tone={estQty ? (calc.landedTotalNok.gt(estTotal) ? "neg" : "pos") : undefined}
        />
      </div>
      {calc.effectiveAllocation !== order.allocation && <p className="text-xs text-amber-700">{p.fallbackValue}</p>}

      <h2 className="font-semibold">{p.items}</h2>
      <TableWrap>
        <table className="table min-w-[1000px]">
          <thead>
            <tr>
              <th>{t.products.title}</th>
              <th>{p.quantity}</th>
              <th>{p.unitUsd}</th>
              <th>{p.unitWeight}</th>
              <th className="num">{p.goods}</th>
              <th className="num">{p.allocated}</th>
              <th>{p.landed}</th>
              <th className="num">{p.estimate}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {order.items.map((i) => {
              const r = byId.get(i.id)!;
              const est = i.variant
                ? estimatedCost({ estimatedUnitCostNok: i.variant.estimatedUnitCostNok, productEstimatedUnitCostNok: i.variant.product.estimatedUnitCostNok })
                : null;
              return (
                <tr key={i.id}>
                  <td colSpan={9} className="p-0">
                    <div className="flex items-center gap-2 p-2">
                      <form action={saveItem} className="grid flex-1 grid-cols-[2.2fr_.6fr_.8fr_.7fr_1fr_1fr_1fr_1fr_auto] items-center gap-2">
                        <input type="hidden" name="id" value={i.id} />
                        <input type="hidden" name="orderId" value={order.id} />
                        <select className="input" name="variantId" defaultValue={i.variantId ?? ""} disabled={received}>
                          <option value="">{i.description ?? t.common.none}</option>
                          {variants.map((v) => (
                            <option key={v.id} value={v.id}>
                              {variantLabel(v)}
                            </option>
                          ))}
                          {i.variant && !variants.some((v) => v.id === i.variantId) && <option value={i.variant.id}>{i.variant.sku}</option>}
                        </select>
                        <input className="input" name="quantity" defaultValue={i.quantity} inputMode="numeric" disabled={received} />
                        <input className="input" name="unitPriceUsd" defaultValue={dv(i.unitPriceUsd)} inputMode="decimal" disabled={received} />
                        <input className="input" name="unitWeightKg" defaultValue={dv(i.unitWeightKg)} inputMode="decimal" disabled={received} />
                        <span className="num">{formatNok(r.goodsNok)}</span>
                        <span className="num">{formatNok(r.allocatedNok)}</span>
                        <input
                          className="input"
                          name="landedOverride"
                          defaultValue={i.landedOverridden ? dv(i.landedUnitCostNok) : ""}
                          placeholder={formatNum(r.landedUnitCostNok)}
                          title="Leave empty to calculate automatically"
                          inputMode="decimal"
                          disabled={received}
                        />
                        <span className="num">
                          {est ? (
                            <>
                              {formatNok(est)}
                              <span className={`block text-xs ${r.landedUnitCostNok.gt(est) ? "text-red-700" : "text-green-700"}`}>
                                {r.landedUnitCostNok.minus(est).gt(0) ? "+" : ""}
                                {formatNum(r.landedUnitCostNok.minus(est))}
                              </span>
                            </>
                          ) : (
                            t.common.none
                          )}
                        </span>
                        {!received && <Submit className="btn-secondary">{t.common.save}</Submit>}
                      </form>
                      {!received && (
                        <form action={deleteItem}>
                          <input type="hidden" name="id" value={i.id} />
                          <input type="hidden" name="orderId" value={order.id} />
                          <Submit className="btn-danger">×</Submit>
                        </form>
                      )}
                    </div>
                    <div className="px-2 pb-2 text-xs text-neutral-500">
                      {formatUsd(i.unitPriceUsd)} × {i.quantity} · {p.landed}: <b>{formatNok(r.landedUnitCostNok)}</b>
                      {r.overridden && ` (${p.overridden})`}
                    </div>
                  </td>
                </tr>
              );
            })}
            {!received && (
              <tr>
                <td colSpan={9} className="p-0">
                  <form action={saveItem} className="grid grid-cols-[2.2fr_.6fr_.8fr_.7fr_1.5fr_auto] items-center gap-2 p-2">
                    <input type="hidden" name="orderId" value={order.id} />
                    <select className="input" name="variantId" required>
                      <option value="">— choose variant —</option>
                      {variants.map((v) => (
                        <option key={v.id} value={v.id}>
                          {variantLabel(v)}
                        </option>
                      ))}
                    </select>
                    <input className="input" name="quantity" placeholder={p.quantity} inputMode="numeric" required />
                    <input className="input" name="unitPriceUsd" placeholder="USD" inputMode="decimal" required />
                    <input className="input" name="unitWeightKg" placeholder="kg (empty: variant)" inputMode="decimal" />
                    <input className="input" name="description" placeholder={t.common.notes} />
                    <Submit className="btn">{t.common.add}</Submit>
                  </form>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </TableWrap>

      <form action={updatePurchase} className="card grid gap-3 sm:grid-cols-3">
        <input type="hidden" name="id" value={order.id} />
        <PurchaseHeaderFields drops={drops} suppliers={suppliers} order={order} defaultRate={ctx.company.defaultUsdNok.toString()} />
        <div className="sm:col-span-3">
          <Submit className="btn">{t.common.save}</Submit>
        </div>
      </form>
    </div>
  );
}
