import "server-only";
import type { Tx } from "@/lib/db";
import { logAudit } from "@/lib/audit";
import { recordMovement } from "@/modules/inventory/stock";
import { calculateLandedCost } from "./landed-cost";
import { refreshEstimatedSaleCosts } from "@/modules/sales/cost-refresh";

/** Siparişin tüm kalemlerinde landed cost'u yeniden hesaplayıp kaydeder (elle girilenler korunur). */
export async function recomputeLanded(tx: Tx, companyId: string, orderId: string) {
  const order = await tx.purchaseOrder.findFirstOrThrow({ where: { id: orderId, companyId }, include: { items: true } });
  const res = calculateLandedCost(order, order.items);
  for (const r of res.items) {
    if (r.overridden) continue;
    await tx.purchaseItem.update({ where: { id: r.id }, data: { landedUnitCostNok: r.landedUnitCostNok.toFixed(2) } });
  }
  return res;
}

/**
 * Bulk siparişi "teslim alındı" yapar: kalemler stoğa landed cost ile girer.
 * Sample siparişler stoğa girmez.
 */
export async function receiveOrder(tx: Tx, companyId: string, orderId: string, profileId: string) {
  const order = await tx.purchaseOrder.findFirstOrThrow({ where: { id: orderId, companyId }, include: { items: true } });
  if (order.status === "RECEIVED") throw new Error("This order has already been received");

  await recomputeLanded(tx, companyId, orderId);
  const items = await tx.purchaseItem.findMany({ where: { purchaseOrderId: orderId } });

  if (order.type === "BULK") {
    for (const item of items) {
      if (!item.variantId || item.quantity <= 0) continue;
      await recordMovement(tx, {
        companyId,
        variantId: item.variantId,
        qtyDelta: item.quantity,
        type: "PURCHASE_RECEIPT",
        unitCostNok: item.landedUnitCostNok,
        purchaseItemId: item.id,
        reason: order.reference ? `Purchase ${order.reference}` : "Purchase",
        createdBy: profileId,
      });
    }
  }

  // Gerçek maliyet oluştu: tahmini maliyetle kaydedilmiş satışlar gerçeğe geçsin
  if (order.type === "BULK") {
    await refreshEstimatedSaleCosts(
      tx,
      companyId,
      items.map((i) => i.variantId).filter((v): v is string => !!v),
    );
  }

  const updated = await tx.purchaseOrder.update({
    where: { id: orderId },
    data: { status: "RECEIVED", receivedAt: new Date() },
  });
  await logAudit(tx, {
    companyId,
    profileId,
    entity: "PurchaseOrder",
    entityId: orderId,
    action: "UPDATE",
    before: { status: order.status },
    after: { status: "RECEIVED" },
  });
  return updated;
}
