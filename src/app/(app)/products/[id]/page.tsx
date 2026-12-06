import { notFound } from "next/navigation";
import { t } from "@/i18n";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";
import { dv } from "@/lib/form";
import { formatNok } from "@/lib/money";
import { Field, PageHeader, Select, TableWrap } from "@/components/ui";
import Image from "next/image";
import { effectiveUnitCost } from "@/modules/inventory/costing";
import { Flash, Submit } from "@/components/submit";
import {
  archiveVariant,
  deleteProduct,
  removeProductImage,
  saveVariant,
  setSampleOnly,
  updateProduct,
  uploadProductImage,
} from "../actions";

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ msg?: string }>;
}) {
  const { id } = await params;
  const ctx = await getContext();
  const [product, drops] = await Promise.all([
    db.product.findFirst({
      where: { id, companyId: ctx.companyId },
      include: { variants: { orderBy: [{ archived: "asc" }, { color: "asc" }, { size: "asc" }] } },
    }),
    db.drop.findMany({ where: { companyId: ctx.companyId }, orderBy: { name: "asc" } }),
  ]);
  if (!product) notFound();
  const sp = await searchParams;

  return (
    <div className="space-y-4">
      <PageHeader title={product.name} back="/products" />
      <Flash message={sp.msg} tone="warn" />
      {product.sampleOnly && (
        <p className="rounded bg-neutral-100 p-2 text-sm">This product was archived as “sample only”. It’s hidden from lists, stock and reports.</p>
      )}

      <div className="card flex flex-wrap items-center gap-4">
        {product.imageUrl ? (
          <Image src={product.imageUrl} alt={product.name} width={120} height={120} className="h-28 w-28 rounded object-cover" />
        ) : (
          <div className="flex h-28 w-28 items-center justify-center rounded bg-neutral-100 text-xs text-neutral-400">No image</div>
        )}
        <form action={uploadProductImage} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="id" value={product.id} />
          <input type="file" name="image" accept="image/*" capture="environment" className="text-sm" required />
          <Submit className="btn-secondary">{product.imageUrl ? "Change image" : "Upload image"}</Submit>
        </form>
        {product.imageUrl && (
          <form action={removeProductImage}>
            <input type="hidden" name="id" value={product.id} />
            <Submit className="btn-danger">Remove image</Submit>
          </form>
        )}
        <div className="ml-auto flex flex-wrap gap-2">
          <form action={setSampleOnly}>
            <input type="hidden" name="id" value={product.id} />
            <input type="hidden" name="on" value={product.sampleOnly ? "0" : "1"} />
            <Submit className={product.sampleOnly ? "btn-secondary" : "btn-danger"}>
              {product.sampleOnly ? "Restore (make active)" : "Sample only, archive"}
            </Submit>
          </form>
          <form action={deleteProduct}>
            <input type="hidden" name="id" value={product.id} />
            <Submit className="btn-danger" title="Only for products without sales or stock movements">
              Delete permanently
            </Submit>
          </form>
        </div>
      </div>

      <form action={updateProduct} className="card grid gap-3 sm:grid-cols-3">
        <input type="hidden" name="id" value={product.id} />
        <Field label={t.products.name} name="name" defaultValue={product.name} required />
        <Select
          label={t.products.drop}
          name="dropId"
          defaultValue={product.dropId}
          options={[{ value: "", label: t.drops.none }, ...drops.map((d) => ({ value: d.id, label: d.name }))]}
        />
        <Field label={t.products.category} name="category" defaultValue={product.category} />
        <Field
          label={t.products.estimatedCost}
          name="estimatedUnitCostNok"
          type="number"
          defaultValue={dv(product.estimatedUnitCostNok)}
          hint={t.products.estimatedHint}
        />
        <label className="block sm:col-span-2">
          <span className="label">{t.products.description}</span>
          <textarea className="input" name="description" rows={2} defaultValue={product.description ?? ""} />
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" name="archived" defaultChecked={product.archived} /> {t.products.archived}
        </label>
        <div className="sm:col-span-3">
          <Submit className="btn">{t.common.save}</Submit>
        </div>
      </form>

      <h2 className="font-semibold">{t.products.variants}</h2>
      <TableWrap>
        <table className="table min-w-[900px]">
          <thead>
            <tr>
              <th>{t.products.sku}</th>
              <th>{t.products.size}</th>
              <th>{t.products.color}</th>
              <th>{t.products.salePrice}</th>
              <th>{t.products.estimatedCost}</th>
              <th>{t.products.weight}</th>
              <th>{t.products.lowStock}</th>
              <th className="num">{t.products.stock}</th>
              <th className="num">{t.products.avgCost}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {product.variants.map((v) => (
              <tr key={v.id} className={v.archived ? "opacity-50" : ""}>
                <td colSpan={10} className="p-0">
                  <div className="flex items-center gap-2 p-2">
                    <form action={saveVariant} className="grid flex-1 grid-cols-[1.4fr_.6fr_.8fr_1fr_1fr_.7fr_.7fr_.5fr_1fr_auto] items-center gap-2">
                      <input type="hidden" name="id" value={v.id} />
                      <input type="hidden" name="productId" value={product.id} />
                      <input className="input" name="sku" defaultValue={v.sku} />
                      <input className="input" name="size" defaultValue={v.size ?? ""} />
                      <input className="input" name="color" defaultValue={v.color ?? ""} />
                      <input className="input" name="salePriceNok" defaultValue={dv(v.salePriceNok)} inputMode="decimal" title={v.shopPrice != null ? `Web price in shop currency: ${dv(v.shopPrice)}` : undefined} />
                      <input
                        className="input"
                        name="estimatedUnitCostNok"
                        defaultValue={dv(v.estimatedUnitCostNok)}
                        placeholder={product.estimatedUnitCostNok ? dv(product.estimatedUnitCostNok) : ""}
                        inputMode="decimal"
                      />
                      <input className="input" name="weightKg" defaultValue={dv(v.weightKg)} inputMode="decimal" />
                      <input className="input" name="lowStockThreshold" defaultValue={v.lowStockThreshold ?? ""} inputMode="numeric" />
                      <span className="num">{v.stockQty}</span>
                      {(() => {
                        const c = effectiveUnitCost({ avgCostNok: v.avgCostNok, estimatedUnitCostNok: v.estimatedUnitCostNok, productEstimatedUnitCostNok: product.estimatedUnitCostNok });
                        return (
                          <span className="num">
                            {c.source === "NONE" ? t.common.none : formatNok(c.cost)}
                            {c.source === "ESTIMATE" && <span className="block text-xs text-amber-700">tahmini</span>}
                          </span>
                        );
                      })()}
                      <Submit className="btn-secondary">{t.common.save}</Submit>
                    </form>
                    <form action={archiveVariant}>
                      <input type="hidden" name="id" value={v.id} />
                      <Submit className="btn-secondary" title={t.products.archived}>
                        {v.archived ? "↺" : "×"}
                      </Submit>
                    </form>
                  </div>
                </td>
              </tr>
            ))}
            <tr>
              <td colSpan={10} className="p-0">
                <form action={saveVariant} className="grid grid-cols-[1.4fr_.6fr_.8fr_1fr_1fr_.7fr_.7fr_auto] items-center gap-2 p-2">
                  <input type="hidden" name="productId" value={product.id} />
                  <input className="input" name="sku" placeholder={t.products.sku} required />
                  <input className="input" name="size" placeholder={t.products.size} />
                  <input className="input" name="color" placeholder={t.products.color} />
                  <input className="input" name="salePriceNok" placeholder={t.products.salePrice} inputMode="decimal" required />
                  <input className="input" name="estimatedUnitCostNok" placeholder={t.products.estimatedCost} inputMode="decimal" />
                  <input className="input" name="weightKg" placeholder="kg" inputMode="decimal" />
                  <input className="input" name="lowStockThreshold" placeholder={t.products.lowStock} inputMode="numeric" />
                  <Submit className="btn">{t.products.addVariant}</Submit>
                </form>
              </td>
            </tr>
          </tbody>
        </table>
      </TableWrap>
    </div>
  );
}
