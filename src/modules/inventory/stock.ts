import "server-only";
import type { Tx } from "@/lib/db";
import type { MovementType } from "@/generated/prisma/client";
import { d, type Num } from "@/lib/money";
import { effectiveUnitCost, weightedAverage } from "./costing";

export interface MovementInput {
  companyId: string;
  variantId: string;
  qtyDelta: number;
  type: MovementType;
  /** Girişlerde zorunlu sayılır (satın alma landed cost, iade maliyeti). Boşsa mevcut ortalama kullanılır. */
  unitCostNok?: Num;
  reason?: string | null;
  purchaseItemId?: string | null;
  saleItemId?: string | null;
  createdBy?: string | null;
}

/**
 * Stok hareketi yazar ve varyantın stok/ortalama maliyet cache'ini aynı transaction'da günceller.
 * Girişler ortalamayı günceller, çıkışlar ortalamayı değiştirmez.
 */
export async function recordMovement(tx: Tx, m: MovementInput) {
  if (m.qtyDelta === 0) return null;
  const v = await tx.variant.findFirstOrThrow({
    where: { id: m.variantId, companyId: m.companyId },
    include: { product: { select: { estimatedUnitCostNok: true } } },
  });

  const current = effectiveUnitCost({
    avgCostNok: v.avgCostNok,
    estimatedUnitCostNok: v.estimatedUnitCostNok,
    productEstimatedUnitCostNok: v.product.estimatedUnitCostNok,
  }).cost;

  let unitCost = m.unitCostNok !== undefined && m.unitCostNok !== null ? d(m.unitCostNok) : current;
  let newAvg = d(v.avgCostNok);

  if (m.qtyDelta > 0) {
    // Satın alma girişi gerçek maliyeti belirler; iade/düzeltme mevcut gerçek ortalamayı korur.
    if (m.type === "PURCHASE_RECEIPT" || d(v.avgCostNok).gt(0)) {
      newAvg = weightedAverage(Math.max(v.stockQty, 0), v.avgCostNok, m.qtyDelta, unitCost);
    }
  } else {
    unitCost = current;
  }

  const movement = await tx.stockMovement.create({
    data: {
      companyId: m.companyId,
      variantId: m.variantId,
      qtyDelta: m.qtyDelta,
      type: m.type,
      unitCostNok: unitCost.toFixed(2),
      reason: m.reason ?? null,
      purchaseItemId: m.purchaseItemId ?? null,
      saleItemId: m.saleItemId ?? null,
      createdBy: m.createdBy ?? null,
    },
  });

  await tx.variant.update({
    where: { id: v.id },
    data: { stockQty: { increment: m.qtyDelta }, avgCostNok: newAvg.toFixed(2) },
  });

  return movement;
}

export function lowStockThreshold(v: { lowStockThreshold: number | null }, companyDefault: number) {
  return v.lowStockThreshold ?? companyDefault;
}
