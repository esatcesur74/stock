"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { date, dec, decOr, int, str } from "@/lib/form";
import { receiveOrder, recomputeLanded } from "@/modules/purchasing/service";
import type { AllocationMethod, PurchaseStatus, PurchaseType } from "@/generated/prisma/client";

async function resolveSupplier(companyId: string, fd: FormData) {
  const newName = str(fd, "newSupplier");
  if (newName) {
    const s = await db.supplier.create({ data: { companyId, name: newName } });
    return s.id;
  }
  return str(fd, "supplierId");
}

function headerData(fd: FormData, defaultRate: string) {
  return {
    dropId: str(fd, "dropId"),
    reference: str(fd, "reference"),
    type: (str(fd, "type") ?? "BULK") as PurchaseType,
    orderDate: date(fd, "orderDate") ?? new Date(),
    usdNokRate: decOr(fd, "usdNokRate", defaultRate),
    shippingNok: decOr(fd, "shippingNok", 0),
    customsNok: decOr(fd, "customsNok", 0),
    importMvaNok: decOr(fd, "importMvaNok", 0),
    otherCostsNok: decOr(fd, "otherCostsNok", 0),
    allocation: (str(fd, "allocation") ?? "BY_WEIGHT") as AllocationMethod,
    notes: str(fd, "notes"),
  };
}

export async function createPurchase(fd: FormData) {
  const ctx = await requireRole("ADMIN");
  const supplierId = await resolveSupplier(ctx.companyId, fd);
  const order = await db.$transaction(async (tx) => {
    const o = await tx.purchaseOrder.create({
      data: { ...headerData(fd, ctx.company.defaultUsdNok.toString()), supplierId, companyId: ctx.companyId, status: "ORDERED" },
    });
    await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "PurchaseOrder", entityId: o.id, action: "CREATE", after: o });
    return o;
  });
  redirect(`/purchases/${order.id}`);
}

export async function updatePurchase(fd: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = str(fd, "id")!;
  const supplierId = await resolveSupplier(ctx.companyId, fd);
  await db.$transaction(async (tx) => {
    const before = await tx.purchaseOrder.findFirstOrThrow({ where: { id, companyId: ctx.companyId } });
    const status = (str(fd, "status") ?? before.status) as PurchaseStatus;
    const after = await tx.purchaseOrder.update({
      where: { id },
      data: {
        ...headerData(fd, before.usdNokRate.toString()),
        supplierId,
        // RECEIVED sadece "teslim alındı" butonu ile (stok hareketi oluşturur)
        status: status === "RECEIVED" && before.status !== "RECEIVED" ? before.status : status,
      },
    });
    await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "PurchaseOrder", entityId: id, action: "UPDATE", before, after });
    await recomputeLanded(tx, ctx.companyId, id);
  });
  revalidatePath(`/purchases/${id}`);
}

export async function saveItem(fd: FormData) {
  const ctx = await requireRole("ADMIN");
  const orderId = str(fd, "orderId")!;
  const id = str(fd, "id");
  const landedOverride = dec(fd, "landedOverride");
  await db.$transaction(async (tx) => {
    const order = await tx.purchaseOrder.findFirstOrThrow({ where: { id: orderId, companyId: ctx.companyId } });
    const variantId = str(fd, "variantId");
    let weight = dec(fd, "unitWeightKg");
    if (!weight && variantId) {
      const v = await tx.variant.findFirst({ where: { id: variantId, companyId: ctx.companyId } });
      weight = v?.weightKg?.toString() ?? null;
    }
    const data = {
      variantId,
      description: str(fd, "description"),
      quantity: int(fd, "quantity") ?? 0,
      unitPriceUsd: decOr(fd, "unitPriceUsd", 0),
      unitWeightKg: weight,
      landedOverridden: landedOverride !== null,
      ...(landedOverride !== null ? { landedUnitCostNok: landedOverride } : {}),
    };
    if (order.status === "RECEIVED") throw new Error("Teslim alınmış siparişin kalemleri değiştirilemez");
    if (id) {
      const before = await tx.purchaseItem.findFirstOrThrow({ where: { id, companyId: ctx.companyId } });
      const after = await tx.purchaseItem.update({ where: { id }, data });
      await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "PurchaseItem", entityId: id, action: "UPDATE", before, after });
    } else {
      const after = await tx.purchaseItem.create({ data: { ...data, companyId: ctx.companyId, purchaseOrderId: orderId } });
      await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "PurchaseItem", entityId: after.id, action: "CREATE", after });
    }
    await recomputeLanded(tx, ctx.companyId, orderId);
  });
  revalidatePath(`/purchases/${orderId}`);
}

export async function deleteItem(fd: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = str(fd, "id")!;
  const orderId = str(fd, "orderId")!;
  await db.$transaction(async (tx) => {
    const before = await tx.purchaseItem.findFirstOrThrow({ where: { id, companyId: ctx.companyId }, include: { purchaseOrder: true } });
    if (before.purchaseOrder.status === "RECEIVED") throw new Error("Teslim alınmış siparişin kalemleri silinemez");
    await tx.purchaseItem.delete({ where: { id } });
    await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "PurchaseItem", entityId: id, action: "DELETE", before });
    await recomputeLanded(tx, ctx.companyId, orderId);
  });
  revalidatePath(`/purchases/${orderId}`);
}

export async function receivePurchase(fd: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = str(fd, "id")!;
  await db.$transaction((tx) => receiveOrder(tx, ctx.companyId, id, ctx.userId));
  revalidatePath(`/purchases/${id}`);
  revalidatePath("/stock");
}
