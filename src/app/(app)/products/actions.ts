"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireRole } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { dec, int, str } from "@/lib/form";
import { createSupabaseServer } from "@/lib/supabase/server";
import { refreshEstimatedSaleCosts } from "@/modules/sales/cost-refresh";

function skuPart(s: string) {
  return s
    .normalize("NFKD")
    .replace(/[^\w]/g, "")
    .toUpperCase()
    .slice(0, 6);
}

function list(v: string | null) {
  return (v ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

export async function createProduct(fd: FormData) {
  const ctx = await requireRole("ADMIN");
  const name = str(fd, "name") ?? "Product";
  const skuBase = str(fd, "skuBase") ?? skuPart(name);
  const sizes = list(str(fd, "sizes"));
  const colors = list(str(fd, "colors"));
  const price = dec(fd, "salePriceNok") ?? "0";
  const weight = dec(fd, "weightKg");

  const combos: { size: string | null; color: string | null }[] = [];
  for (const c of colors.length ? colors : [null]) for (const s of sizes.length ? sizes : [null]) combos.push({ size: s, color: c });

  const product = await db.$transaction(async (tx) => {
    const p = await tx.product.create({
      data: {
        companyId: ctx.companyId,
        name,
        dropId: str(fd, "dropId"),
        category: str(fd, "category"),
        description: str(fd, "description"),
        estimatedUnitCostNok: dec(fd, "estimatedUnitCostNok"),
        variants: {
          create: combos.map((c) => ({
            companyId: ctx.companyId,
            size: c.size,
            color: c.color,
            sku: [skuBase, c.color && skuPart(c.color), c.size && skuPart(c.size)].filter(Boolean).join("-"),
            salePriceNok: price,
            weightKg: weight,
          })),
        },
      },
      include: { variants: true },
    });
    await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "Product", entityId: p.id, action: "CREATE", after: p });
    return p;
  });
  redirect(`/products/${product.id}`);
}

export async function updateProduct(fd: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = str(fd, "id")!;
  await db.$transaction(async (tx) => {
    const before = await tx.product.findFirstOrThrow({ where: { id, companyId: ctx.companyId } });
    const after = await tx.product.update({
      where: { id },
      data: {
        name: str(fd, "name") ?? before.name,
        dropId: str(fd, "dropId"),
        category: str(fd, "category"),
        description: str(fd, "description"),
        estimatedUnitCostNok: dec(fd, "estimatedUnitCostNok"),
        archived: fd.get("archived") === "on",
      },
      include: { variants: { select: { id: true } } },
    });
    await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "Product", entityId: id, action: "UPDATE", before, after });
    // Tahmini maliyet değiştiyse tahmini maliyetle kaydedilmiş satışlar güncellensin
    await refreshEstimatedSaleCosts(tx, ctx.companyId, after.variants.map((v) => v.id));
  });
  revalidatePath(`/products/${id}`);
  revalidatePath("/products");
}

export async function saveVariant(fd: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = str(fd, "id");
  const productId = str(fd, "productId")!;
  const data = {
    sku: str(fd, "sku") ?? `SKU-${Date.now()}`,
    size: str(fd, "size"),
    color: str(fd, "color"),
    salePriceNok: dec(fd, "salePriceNok") ?? "0",
    estimatedUnitCostNok: dec(fd, "estimatedUnitCostNok"),
    weightKg: dec(fd, "weightKg"),
    lowStockThreshold: int(fd, "lowStockThreshold"),
  };
  await db.$transaction(async (tx) => {
    await tx.product.findFirstOrThrow({ where: { id: productId, companyId: ctx.companyId } });
    if (id) {
      const before = await tx.variant.findFirstOrThrow({ where: { id, companyId: ctx.companyId } });
      const after = await tx.variant.update({ where: { id }, data });
      await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "Variant", entityId: id, action: "UPDATE", before, after });
      await refreshEstimatedSaleCosts(tx, ctx.companyId, [id]);
    } else {
      const after = await tx.variant.create({ data: { ...data, companyId: ctx.companyId, productId } });
      await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "Variant", entityId: after.id, action: "CREATE", after });
    }
  });
  revalidatePath(`/products/${productId}`);
}

const BUCKET = "product-images";
const MAX_IMAGE = 4 * 1024 * 1024;

export async function uploadProductImage(fd: FormData) {
  const ctx = await requireRole("STAFF");
  const id = str(fd, "id")!;
  const file = fd.get("image");
  if (!(file instanceof File) || file.size === 0) redirect(`/products/${id}?msg=${encodeURIComponent("No image selected")}`);
  if (file.size > MAX_IMAGE) redirect(`/products/${id}?msg=${encodeURIComponent("Image must be under 4 MB")}`);
  if (!file.type.startsWith("image/")) redirect(`/products/${id}?msg=${encodeURIComponent("Images only")}`);

  const product = await db.product.findFirstOrThrow({ where: { id, companyId: ctx.companyId } });
  const ext = (file.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
  const path = `${ctx.companyId}/${id}/${Date.now()}.${ext}`;

  const supabase = await createSupabaseServer();
  const { error } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type, upsert: false });
  if (error) redirect(`/products/${id}?msg=${encodeURIComponent(`Upload failed: ${error.message}`)}`);
  const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
  if (product.imagePath) await supabase.storage.from(BUCKET).remove([product.imagePath]);

  await db.$transaction(async (tx) => {
    const after = await tx.product.update({ where: { id }, data: { imageUrl: data.publicUrl, imagePath: path } });
    await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "Product", entityId: id, action: "UPDATE", before: { imageUrl: product.imageUrl }, after: { imageUrl: after.imageUrl } });
  });
  revalidatePath(`/products/${id}`);
  revalidatePath("/products");
}

export async function removeProductImage(fd: FormData) {
  const ctx = await requireRole("STAFF");
  const id = str(fd, "id")!;
  const product = await db.product.findFirstOrThrow({ where: { id, companyId: ctx.companyId } });
  if (product.imagePath) {
    const supabase = await createSupabaseServer();
    await supabase.storage.from(BUCKET).remove([product.imagePath]);
  }
  await db.product.update({ where: { id }, data: { imageUrl: null, imagePath: null } });
  revalidatePath(`/products/${id}`);
  revalidatePath("/products");
}

/** "Sadece sample kaldı": ürünü arşivler, listelerden/stoktan/raporlardan çıkar. Geri alınabilir. */
export async function setSampleOnly(fd: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = str(fd, "id")!;
  const on = str(fd, "on") === "1";
  await db.$transaction(async (tx) => {
    const before = await tx.product.findFirstOrThrow({ where: { id, companyId: ctx.companyId } });
    const after = await tx.product.update({ where: { id }, data: { sampleOnly: on, archived: on } });
    await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "Product", entityId: id, action: "UPDATE", before: { archived: before.archived, sampleOnly: before.sampleOnly }, after: { archived: after.archived, sampleOnly: after.sampleOnly } });
  });
  revalidatePath(`/products/${id}`);
  revalidatePath("/products");
  revalidatePath("/stock");
}

/** Kalıcı silme: sadece hiç satışı ve stok hareketi olmayan ürünlerde. */
export async function deleteProduct(fd: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = str(fd, "id")!;
  const product = await db.product.findFirstOrThrow({ where: { id, companyId: ctx.companyId }, include: { variants: { select: { id: true } } } });
  const ids = product.variants.map((v) => v.id);
  const [sales, moves] = await Promise.all([
    db.saleItem.count({ where: { variantId: { in: ids } } }),
    db.stockMovement.count({ where: { variantId: { in: ids } } }),
  ]);
  if (sales > 0 || moves > 0) redirect(`/products/${id}?msg=${encodeURIComponent("A product with sales or stock movements can't be deleted. Archive it instead.")}`);
  if (product.imagePath) {
    const supabase = await createSupabaseServer();
    await supabase.storage.from(BUCKET).remove([product.imagePath]);
  }
  await db.$transaction(async (tx) => {
    await tx.product.delete({ where: { id } });
    await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "Product", entityId: id, action: "DELETE", before: product });
  });
  redirect("/products");
}

export async function archiveVariant(fd: FormData) {
  const ctx = await requireRole("ADMIN");
  const id = str(fd, "id")!;
  const v = await db.variant.findFirstOrThrow({ where: { id, companyId: ctx.companyId } });
  await db.$transaction(async (tx) => {
    const after = await tx.variant.update({ where: { id }, data: { archived: !v.archived } });
    await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "Variant", entityId: id, action: "UPDATE", before: v, after });
  });
  revalidatePath(`/products/${v.productId}`);
}
