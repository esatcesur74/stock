import "server-only";
import type { Tx } from "@/lib/db";
import type { SaleStatus } from "@/generated/prisma/client";
import { calcSale, type Overrides } from "./calc";

const ov = (j: unknown): Overrides => (j && typeof j === "object" ? (j as Overrides) : {});

/** Satışın ve satırlarının hesaplanan alanlarını yeniden yazar; elle değiştirilen alanlar korunur. */
export async function recalcSale(tx: Tx, companyId: string, saleId: string) {
  const sale = await tx.sale.findFirstOrThrow({ where: { id: saleId, companyId }, include: { items: true, company: true } });
  const res = calcSale(
    {
      mvaApplicable: sale.mvaApplicable,
      mvaRatePct: sale.company.mvaRatePct,
      shippingChargedNok: sale.shippingChargedNok,
      shippingPaidNok: sale.shippingPaidNok,
      paymentFeeNok: sale.paymentFeeNok,
      overrides: ov(sale.overrides),
      current: sale,
    },
    sale.items.map((i) => ({ ...i, overrides: ov(i.overrides) })),
  );

  for (let k = 0; k < sale.items.length; k++) {
    const r = res.items[k];
    await tx.saleItem.update({
      where: { id: sale.items[k].id },
      data: {
        discountNok: r.discountNok.toFixed(2),
        discountPct: r.discountPct.toFixed(2),
        grossNok: r.grossNok.toFixed(2),
        netNok: r.netNok.toFixed(2),
        profitNok: r.profitNok.toFixed(2),
      },
    });
  }

  return tx.sale.update({
    where: { id: sale.id },
    data: {
      grossTotalNok: res.grossTotalNok.toFixed(2),
      netRevenueNok: res.netRevenueNok.toFixed(2),
      mvaNok: res.mvaNok.toFixed(2),
      costTotalNok: res.costTotalNok.toFixed(2),
      profitNok: res.profitNok.toFixed(2),
      marginPct: res.marginPct.toFixed(2),
    },
  });
}

export function statusFromRefunds(items: { quantity: number; refundedQty: number }[], current: SaleStatus): SaleStatus {
  const total = items.reduce((s, i) => s + i.quantity, 0);
  const refunded = items.reduce((s, i) => s + i.refundedQty, 0);
  if (refunded === 0) return current;
  return refunded >= total ? "REFUNDED" : "PARTIALLY_REFUNDED";
}
