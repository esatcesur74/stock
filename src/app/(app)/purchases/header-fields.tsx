import { t } from "@/i18n";
import { dv, isoDate } from "@/lib/form";
import { Field, Select } from "@/components/ui";

type Opt = { id: string; name: string };

export function PurchaseHeaderFields({
  drops,
  suppliers,
  order,
  defaultRate,
}: {
  drops: Opt[];
  suppliers: Opt[];
  defaultRate: string;
  order?: {
    dropId: string | null;
    supplierId: string | null;
    reference: string | null;
    type: string;
    status: string;
    orderDate: Date;
    usdNokRate: { toString(): string };
    shippingNok: { toString(): string };
    customsNok: { toString(): string };
    importMvaNok: { toString(): string };
    otherCostsNok: { toString(): string };
    allocation: string;
    notes: string | null;
  };
}) {
  const p = t.purchases;
  return (
    <>
      <Select
        label={t.products.drop}
        name="dropId"
        defaultValue={order?.dropId}
        options={[{ value: "", label: t.drops.none }, ...drops.map((d) => ({ value: d.id, label: d.name }))]}
      />
      <Select
        label={p.type}
        name="type"
        defaultValue={order?.type ?? "BULK"}
        options={[
          { value: "BULK", label: p.BULK },
          { value: "SAMPLE", label: p.SAMPLE },
        ]}
      />
      {order && (
        <Select
          label={p.status}
          name="status"
          defaultValue={order.status}
          options={(["DRAFT", "ORDERED", "SHIPPED", "CANCELLED"] as const)
            .map((s) => ({ value: s as string, label: p[s] as string }))
            .concat(order.status === "RECEIVED" ? [{ value: "RECEIVED", label: p.RECEIVED }] : [])}
        />
      )}
      <Select
        label={p.supplier}
        name="supplierId"
        defaultValue={order?.supplierId}
        options={[{ value: "", label: t.common.none }, ...suppliers.map((s) => ({ value: s.id, label: s.name }))]}
      />
      <Field label={p.newSupplier} name="newSupplier" />
      <Field label={p.reference} name="reference" defaultValue={order?.reference} />
      <Field label={p.orderDate} name="orderDate" type="date" defaultValue={isoDate(order?.orderDate ?? new Date())} />
      <Field label={p.rate} name="usdNokRate" type="number" defaultValue={order ? dv(order.usdNokRate) : defaultRate} required />
      <Field label={p.shipping} name="shippingNok" type="number" defaultValue={order ? dv(order.shippingNok) : ""} />
      <Field label={p.customs} name="customsNok" type="number" defaultValue={order ? dv(order.customsNok) : ""} />
      <Field label={p.importMva} name="importMvaNok" type="number" defaultValue={order ? dv(order.importMvaNok) : ""} hint={p.importMvaHint} />
      <Field label={p.other} name="otherCostsNok" type="number" defaultValue={order ? dv(order.otherCostsNok) : ""} />
      <Select
        label={p.allocation}
        name="allocation"
        defaultValue={order?.allocation ?? "BY_WEIGHT"}
        options={[
          { value: "BY_WEIGHT", label: p.BY_WEIGHT },
          { value: "BY_VALUE", label: p.BY_VALUE },
          { value: "BY_QTY", label: p.BY_QTY },
        ]}
      />
      <label className="block sm:col-span-2">
        <span className="label">{t.common.notes}</span>
        <textarea className="input" name="notes" rows={2} defaultValue={order?.notes ?? ""} />
      </label>
    </>
  );
}
