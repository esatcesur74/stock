import { t } from "@/i18n";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";
import { Field, PageHeader, Select } from "@/components/ui";
import { createProduct } from "../actions";
import { Submit } from "@/components/submit";

export default async function NewProductPage() {
  const ctx = await getContext();
  const drops = await db.drop.findMany({ where: { companyId: ctx.companyId }, orderBy: { name: "asc" } });
  return (
    <div className="max-w-2xl space-y-4">
      <PageHeader title={t.products.new} back="/products" />
      <form action={createProduct} className="card grid gap-3 sm:grid-cols-2">
        <Field label={t.products.name} name="name" required className="sm:col-span-2" />
        <Select
          label={t.products.drop}
          name="dropId"
          options={[{ value: "", label: t.drops.none }, ...drops.map((d) => ({ value: d.id, label: d.name }))]}
        />
        <Field label={t.products.category} name="category" placeholder="Hoodie, cap…" />
        <Field label="SKU prefix" name="skuBase" placeholder="EKIP-HOODIE" />
        <Field label={t.products.salePrice} name="salePriceNok" type="number" required />
        <Field label="Sizes (comma separated)" name="sizes" placeholder="S, M, L, XL" />
        <Field label="Colors (comma separated)" name="colors" placeholder="Black, White" />
        <Field label={t.products.weight} name="weightKg" type="number" />
        <Field label={t.products.estimatedCost} name="estimatedUnitCostNok" type="number" hint={t.products.estimatedHint} />
        <label className="block sm:col-span-2">
          <span className="label">{t.products.description}</span>
          <textarea className="input" name="description" rows={2} />
        </label>
        <div className="sm:col-span-2">
          <Submit className="btn">{t.common.save}</Submit>
        </div>
      </form>
    </div>
  );
}
