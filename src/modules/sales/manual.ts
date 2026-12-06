import "server-only";
import type { Tx } from "@/lib/db";
import type { SaleChannel } from "@/generated/prisma/client";
import { logAudit } from "@/lib/audit";
import { d } from "@/lib/money";
import { isMvaApplicable } from "@/modules/mva/mva";
import { effectiveUnitCost } from "@/modules/inventory/costing";
import { recordMovement } from "@/modules/inventory/stock";
import { recalcSale, statusFromRefunds } from "./service";

export interface ManualLine {
  variantId: string;
  quantity: number;
  listPriceNok?: string | null; // boşsa varyant fiyatı
  discountNok?: string | null;
  discountPct?: string | null;
}

export interface ManualSaleInput {
  channel: SaleChannel;
  soldAt: Date;
  orderNumber?: string | null;
  customerName?: string | null;
  shippingChargedNok?: string | null;
  shippingPaidNok?: string | null;
  paymentFeeNok?: string | null;
  notes?: string | null;
  lines: ManualLine[];
}

/** Pop-up / fatura / elle satış: satış + satırlar + stok düşüşü, tek transaction. */
export async function createManualSale(tx: Tx, companyId: string, profileId: string, input: ManualSaleInput) {
  const company = await tx.company.findUniqueOrThrow({ where: { id: companyId } });
  const sale = await tx.sale.create({
    data: {
      companyId,
      channel: input.channel,
      soldAt: input.soldAt,
      status: "PAID",
      orderNumber: input.orderNumber ?? null,
      customerName: input.customerName ?? null,
      mvaApplicable: isMvaApplicable(input.soldAt, company.mvaRegisteredFrom),
      shippingChargedNok: input.shippingChargedNok ?? "0",
      shippingPaidNok: input.shippingPaidNok ?? "0",
      paymentFeeNok: input.paymentFeeNok ?? "0",
      notes: input.notes ?? null,
    },
  });

  for (const line of input.lines) {
    const v = await tx.variant.findFirstOrThrow({ where: { id: line.variantId, companyId }, include: { product: true } });
    const ec = effectiveUnitCost({ avgCostNok: v.avgCostNok, estimatedUnitCostNok: v.estimatedUnitCostNok, productEstimatedUnitCostNok: v.product.estimatedUnitCostNok });
    const cost = ec.cost;
    const usePct = !line.discountNok && !!line.discountPct && d(line.discountPct).gt(0);
    const item = await tx.saleItem.create({
      data: {
        companyId,
        saleId: sale.id,
        variantId: v.id,
        skuSnapshot: v.sku,
        title: [v.product.name, [v.color, v.size].filter(Boolean).join(" / ")].filter(Boolean).join(" · "),
        quantity: line.quantity,
        listPriceNok: line.listPriceNok ?? v.salePriceNok,
        discountNok: line.discountNok ?? "0",
        discountPct: usePct ? line.discountPct! : "0",
        unitCostNok: cost.toFixed(2),
        costSource: ec.source,
        overrides: usePct ? { discountPct: true } : {},
      },
    });
    await recordMovement(tx, {
      companyId,
      variantId: v.id,
      qtyDelta: -line.quantity,
      type: "SALE",
      saleItemId: item.id,
      reason: `${input.channel} sale${input.orderNumber ? ` ${input.orderNumber}` : ""}`,
      createdBy: profileId,
    });
  }

  const final = await recalcSale(tx, companyId, sale.id);
  await logAudit(tx, { companyId, profileId, entity: "Sale", entityId: sale.id, action: "CREATE", after: final });
  return final;
}

/** Satır iadesi: iade adedini yazar, istenirse stoğa geri ekler. */
export async function refundItem(tx: Tx, companyId: string, profileId: string, saleItemId: string, qty: number, restock: boolean) {
  const item = await tx.saleItem.findFirstOrThrow({ where: { id: saleItemId, companyId }, include: { sale: true } });
  const remaining = item.quantity - item.refundedQty;
  const n = Math.min(Math.max(qty, 0), remaining);
  if (n === 0) return null;
  await tx.saleItem.update({ where: { id: item.id }, data: { refundedQty: { increment: n } } });
  if (restock && item.variantId) {
    await recordMovement(tx, {
      companyId,
      variantId: item.variantId,
      qtyDelta: n,
      type: "RETURN",
      unitCostNok: item.unitCostNok,
      saleItemId: item.id,
      reason: `Return ${item.sale.orderNumber ?? ""}`.trim(),
      createdBy: profileId,
    });
  }
  const items = await tx.saleItem.findMany({ where: { saleId: item.saleId } });
  await tx.sale.update({ where: { id: item.saleId }, data: { status: statusFromRefunds(items, item.sale.status) } });
  const after = await recalcSale(tx, companyId, item.saleId);
  await logAudit(tx, { companyId, profileId, entity: "SaleItem", entityId: item.id, action: "UPDATE", before: { refundedQty: item.refundedQty }, after: { refundedQty: item.refundedQty + n, restock } });
  return after;
}

/** Satışı iptal eder: iade edilmemiş adetler stoğa döner, gelir sıfırlanır. */
export async function cancelSale(tx: Tx, companyId: string, profileId: string, saleId: string) {
  const sale = await tx.sale.findFirstOrThrow({ where: { id: saleId, companyId }, include: { items: true } });
  if (sale.status === "CANCELLED") return sale;
  for (const i of sale.items) {
    const remaining = i.quantity - i.refundedQty;
    if (remaining <= 0) continue;
    if (i.variantId) {
      await recordMovement(tx, { companyId, variantId: i.variantId, qtyDelta: remaining, type: "RETURN", unitCostNok: i.unitCostNok, saleItemId: i.id, reason: "Sale cancelled", createdBy: profileId });
    }
    await tx.saleItem.update({ where: { id: i.id }, data: { refundedQty: i.quantity } });
  }
  await tx.sale.update({ where: { id: saleId }, data: { status: "CANCELLED", paymentFeeNok: "0" } });
  const after = await recalcSale(tx, companyId, saleId);
  await logAudit(tx, { companyId, profileId, entity: "Sale", entityId: saleId, action: "UPDATE", before: { status: sale.status }, after: { status: "CANCELLED" } });
  return after;
}
