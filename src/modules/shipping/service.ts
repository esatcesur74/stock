import "server-only";
import Decimal from "decimal.js";
import { db } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { d } from "@/lib/money";
import { recalcSale } from "@/modules/sales/service";

/** "#1001" ve "1001" aynı sayılır. */
export const normRef = (s: string | null | undefined) => (s ?? "").replace(/^#/, "").trim().toLowerCase();

/**
 * Kâr hesabına giren tutar: MVA kaydından sonraki gönderilerde MVA indirilebildiği için
 * MVA hariç tutar; öncesinde MVA dahil tutar maliyettir.
 */
export function effectiveAmount(amount: Decimal.Value, inclMva: boolean, deductible: boolean, ratePct: Decimal.Value) {
  const f = d(1).plus(d(ratePct).div(100));
  const gross = inclMva ? d(amount) : d(amount).times(f);
  const net = inclMva ? d(amount).div(f) : d(amount);
  return { amount: (deductible ? net : gross).toDecimalPlaces(2), gross: gross.toDecimalPlaces(2) };
}

/** Sipariş no veya sendingsnummer ile satışı bulur. */
export async function findSaleByRef(companyId: string, ref: string) {
  const r = normRef(ref);
  if (!r) return null;
  const sales = await db.sale.findMany({
    where: {
      companyId,
      OR: [{ orderNumber: { in: [r, `#${r}`], mode: "insensitive" } }, { trackingNo: { contains: r, mode: "insensitive" } }],
    },
    select: { id: true },
    take: 2,
  });
  return sales.length === 1 ? sales[0].id : null;
}

/** Satışın ödenen kargo tutarını bağlı kargo kayıtlarının toplamından günceller (elle değiştirilmediyse). */
export async function syncSaleShipping(companyId: string, saleId: string) {
  const sale = await db.sale.findFirstOrThrow({ where: { id: saleId, companyId } });
  const ov = (sale.overrides ?? {}) as Record<string, boolean>;
  if (ov.shippingPaidNok) return;
  const agg = await db.shippingCost.aggregate({ where: { companyId, saleId }, _sum: { amountNok: true } });
  await db.$transaction(async (tx) => {
    await tx.sale.update({ where: { id: saleId }, data: { shippingPaidNok: d(agg._sum.amountNok).toFixed(2) } });
    await recalcSale(tx, companyId, saleId);
  });
}

export interface ShippingInput {
  saleId: string | null;
  trackingNo: string | null;
  carrier: string | null;
  amount: Decimal;
  inclMva: boolean;
  date: Date;
}

export async function addShipping(companyId: string, profileId: string, x: ShippingInput) {
  const company = await db.company.findUniqueOrThrow({ where: { id: companyId } });
  const deductible = !!company.mvaRegisteredFrom && x.date >= company.mvaRegisteredFrom;
  const { amount, gross } = effectiveAmount(x.amount, x.inclMva, deductible, company.mvaRatePct);
  const c = await db.shippingCost.create({
    data: {
      companyId,
      saleId: x.saleId,
      match: x.saleId ? "MANUAL" : "NONE",
      trackingNo: x.trackingNo,
      description: x.carrier,
      invoiceDate: x.date,
      amountNok: amount.toFixed(2),
      grossNok: gross.toFixed(2),
    },
  });
  if (x.saleId && x.trackingNo) {
    const sale = await db.sale.findUniqueOrThrow({ where: { id: x.saleId } });
    if (!sale.trackingNo) await db.sale.update({ where: { id: sale.id }, data: { trackingNo: x.trackingNo } });
  }
  if (x.saleId) await syncSaleShipping(companyId, x.saleId);
  await db.$transaction((tx) => logAudit(tx, { companyId, profileId, entity: "ShippingCost", entityId: c.id, action: "CREATE", after: c }));
  return c;
}

export async function linkShipping(companyId: string, profileId: string, id: string, saleId: string | null) {
  const c = await db.shippingCost.findFirstOrThrow({ where: { id, companyId } });
  if (saleId) await db.sale.findFirstOrThrow({ where: { id: saleId, companyId } });
  await db.shippingCost.update({ where: { id }, data: { saleId, match: saleId ? "MANUAL" : "NONE" } });
  if (c.saleId && c.saleId !== saleId) await syncSaleShipping(companyId, c.saleId);
  if (saleId) await syncSaleShipping(companyId, saleId);
  await db.$transaction((tx) =>
    logAudit(tx, { companyId, profileId, entity: "ShippingCost", entityId: id, action: "UPDATE", before: { saleId: c.saleId }, after: { saleId } }),
  );
}

export async function deleteShipping(companyId: string, profileId: string, id: string) {
  const c = await db.shippingCost.findFirstOrThrow({ where: { id, companyId } });
  await db.shippingCost.delete({ where: { id } });
  if (c.saleId) await syncSaleShipping(companyId, c.saleId);
  await db.$transaction((tx) => logAudit(tx, { companyId, profileId, entity: "ShippingCost", entityId: id, action: "DELETE", before: c }));
}
