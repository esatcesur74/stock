import "server-only";
import type { Tx } from "@/lib/db";
import { d } from "@/lib/money";
import { effectiveUnitCost } from "@/modules/inventory/costing";
import { recalcSale } from "./service";

/**
 * Tahmini (veya maliyetsiz) kaydedilmiş satış satırlarını varyantın güncel maliyetiyle günceller.
 * - Tahmini maliyet değişince: satırlar yeni tahmine geçer.
 * - Bulk teslim alınıp gerçek maliyet oluşunca: satırlar gerçek maliyete geçer (artık ACTUAL).
 * Elle girilmiş maliyetler (MANUAL) ve zaten gerçek maliyetli satırlar değişmez.
 */
export async function refreshEstimatedSaleCosts(tx: Tx, companyId: string, variantIds: string[]) {
  if (variantIds.length === 0) return 0;
  const items = await tx.saleItem.findMany({
    where: { companyId, variantId: { in: variantIds }, costSource: { in: ["ESTIMATE", "NONE"] } },
    include: { variant: { include: { product: true } } },
  });
  const touched = new Set<string>();
  for (const i of items) {
    if (!i.variant) continue;
    const c = effectiveUnitCost({
      avgCostNok: i.variant.avgCostNok,
      estimatedUnitCostNok: i.variant.estimatedUnitCostNok,
      productEstimatedUnitCostNok: i.variant.product.estimatedUnitCostNok,
    });
    if (c.cost.eq(d(i.unitCostNok)) && c.source === i.costSource) continue;
    await tx.saleItem.update({ where: { id: i.id }, data: { unitCostNok: c.cost.toFixed(2), costSource: c.source } });
    touched.add(i.saleId);
  }
  for (const saleId of touched) await recalcSale(tx, companyId, saleId);
  return touched.size;
}
