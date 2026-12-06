import { notFound } from "next/navigation";
import { revalidatePath } from "next/cache";
import { t } from "@/i18n";
import { db } from "@/lib/db";
import { getContext, requireRole } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { dec, dv, str } from "@/lib/form";
import { d, formatNok, formatPct } from "@/lib/money";
import { recalcSale } from "@/modules/sales/service";
import { calcSale, type Overrides } from "@/modules/sales/calc";
import { cancelSale, refundItem } from "@/modules/sales/manual";
import { syncSaleShipping } from "@/modules/shipping/service";
import { PageHeader, Stat, TableWrap } from "@/components/ui";
import { Submit } from "@/components/submit";
import { AskClaude } from "@/components/ask-claude";

const ov = (j: unknown): Overrides => (j && typeof j === "object" ? { ...(j as Overrides) } : {});

/** Marks a field as "manual" when the form value differs from the stored one. */
function applyField(
  fd: FormData,
  formKey: string,
  field: string,
  current: { toString(): string },
  data: Record<string, unknown>,
  o: Overrides,
  flag = true,
) {
  const v = dec(fd, formKey);
  if (v === null || d(v).eq(d(current))) return;
  data[field] = v;
  if (flag) o[field] = true;
}

async function saveSale(fd: FormData) {
  "use server";
  const ctx = await requireRole("ADMIN");
  const id = str(fd, "id")!;
  await db.$transaction(async (tx) => {
    const before = await tx.sale.findFirstOrThrow({ where: { id, companyId: ctx.companyId }, include: { items: true } });
    const reset = fd.get("reset") === "on";

    for (const item of before.items) {
      const o = reset ? {} : ov(item.overrides);
      const data: Record<string, unknown> = {};
      // listPrice/unitCost girdi alanıdır (bayrak gerekmez); diğerleri hesaplanan alan
      for (const k of ["listPriceNok", "discountNok", "discountPct", "unitCostNok", "netNok"] as const) {
        applyField(fd, `${k}_${item.id}`, k, item[k], data, o, k !== "listPriceNok" && k !== "unitCostNok");
      }
      // Yüzde değiştiyse tutar ondan hesaplanır, tutar değiştiyse yüzde ondan
      if (o.discountPct && "discountNok" in data) delete o.discountPct;
      else if ("discountPct" in data) delete o.discountNok;
      // Elle girilen maliyet otomatik güncellemelerden korunur
      if ("unitCostNok" in data) data.costSource = "MANUAL";
      await tx.saleItem.update({ where: { id: item.id }, data: { ...data, overrides: o } });
    }

    const o = reset ? {} : ov(before.overrides);
    const data: Record<string, unknown> = {};
    for (const k of ["paymentFeeNok", "shippingChargedNok", "shippingPaidNok", "profitNok"] as const) applyField(fd, k, k, before[k], data, o);
    const mva = fd.get("mvaApplicable") === "on";
    const trackingNo = str(fd, "trackingNo")?.replace(/\s*,\s*/g, ",") ?? null;
    if (trackingNo !== before.trackingNo) o.trackingNo = true;
    await tx.sale.update({ where: { id }, data: { ...data, trackingNo, mvaApplicable: mva, notes: str(fd, "notes"), overrides: o } });
    const after = await recalcSale(tx, ctx.companyId, id);
    await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "Sale", entityId: id, action: "UPDATE", before, after });
  });
  // Sıfırlamada ödenen kargo, girilen kargo kayıtlarından yeniden alınır
  if (await db.shippingCost.count({ where: { companyId: ctx.companyId, saleId: id } })) await syncSaleShipping(ctx.companyId, id);
  revalidatePath(`/sales/${id}`);
}

async function refund(fd: FormData) {
  "use server";
  const ctx = await requireRole("STAFF");
  const saleId = str(fd, "saleId")!;
  await db.$transaction((tx) =>
    refundItem(tx, ctx.companyId, ctx.userId, str(fd, "itemId")!, Number(str(fd, "qty") ?? 0), fd.get("restock") === "on"),
  );
  revalidatePath(`/sales/${saleId}`);
}

async function cancel(fd: FormData) {
  "use server";
  const ctx = await requireRole("ADMIN");
  const saleId = str(fd, "saleId")!;
  await db.$transaction((tx) => cancelSale(tx, ctx.companyId, ctx.userId, saleId));
  revalidatePath(`/sales/${saleId}`);
}

export default async function SalePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getContext();
  const sale = await db.sale.findFirst({ where: { id, companyId: ctx.companyId }, include: { items: { include: { variant: true } }, shippingCosts: true } });
  if (!sale) notFound();
  const logs = await db.auditLog.findMany({ where: { companyId: ctx.companyId, entity: "Sale", entityId: id }, orderBy: { createdAt: "desc" }, take: 10 });

  const s = t.sales;
  const o = ov(sale.overrides);
  const calc = calcSale(
    { mvaApplicable: sale.mvaApplicable, mvaRatePct: ctx.company.mvaRatePct, shippingChargedNok: sale.shippingChargedNok, shippingPaidNok: sale.shippingPaidNok, paymentFeeNok: sale.paymentFeeNok },
    sale.items.map((i) => ({ ...i, overrides: ov(i.overrides) })),
  );
  const mark = (k: string, over: Overrides = o) => (over[k] ? <span className="ml-1 text-xs text-amber-700">({t.purchases.overridden})</span> : null);

  return (
    <div className="space-y-4">
      <PageHeader
        title={`${t.channels[sale.channel]} ${sale.orderNumber ?? ""}`}
        back="/sales"
        sub={`${sale.soldAt.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Oslo" })}${sale.currency !== "NOK" ? ` · paid in ${sale.currency}, 1 ${sale.currency} = ${Number(sale.fxRate).toFixed(4)} NOK (Norges Bank)` : ""}`}
        actions={
          <AskClaude
            prompt={`Explain the profit on this sale and whether the price is healthy. Sale ${sale.orderNumber ?? ""} (${t.channels[sale.channel]}): gross ${formatNok(sale.grossTotalNok)} incl. VAT ${formatNok(sale.mvaNok)}, net revenue ${formatNok(sale.netRevenueNok)}, product cost ${formatNok(sale.costTotalNok)}, shipping charged ${formatNok(sale.shippingChargedNok)}, shipping paid ${formatNok(sale.shippingPaidNok)}, payment fee ${formatNok(sale.paymentFeeNok)}, profit ${formatNok(sale.profitNok)} (${formatPct(sale.marginPct)}). Items: ${sale.items.map((i) => `${i.quantity}× ${i.title} at ${formatNok(i.listPriceNok)}, cost ${formatNok(i.unitCostNok)}`).join("; ")}.`}
          />
        }
      />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={s.gross} value={formatNok(sale.grossTotalNok)} sub={`${s.mva}: ${formatNok(sale.mvaNok)}`} />
        <Stat label={s.net} value={formatNok(sale.netRevenueNok)} />
        <Stat label={s.profit} value={formatNok(sale.profitNok)} tone={Number(sale.profitNok) < 0 ? "neg" : "pos"} />
        <Stat label={s.margin} value={formatPct(sale.marginPct)} sub={`${s.shippingDiff}: ${formatNok(calc.shippingDiffNok)}`} />
      </div>

      <form action={saveSale} className="space-y-4">
        <input type="hidden" name="id" value={sale.id} />
        <TableWrap>
          <table className="table min-w-[900px]">
            <thead>
              <tr>
                <th>{t.products.title}</th>
                <th className="num">Qty</th>
                <th>{s.listPrice}</th>
                <th>{s.discount}</th>
                <th>{s.discountPct}</th>
                <th>{s.net}</th>
                <th>{s.cost} / unit</th>
                <th className="num">{s.profit}</th>
              </tr>
            </thead>
            <tbody>
              {sale.items.map((i) => {
                const io = ov(i.overrides);
                return (
                  <tr key={i.id}>
                    <td>
                      {i.title}
                      <div className="font-mono text-xs text-neutral-500">{i.variant?.sku ?? i.skuSnapshot ?? "not matched"}</div>
                    </td>
                    <td className="num">
                      {i.quantity}
                      {i.refundedQty > 0 && <span className="block text-xs text-red-700">−{i.refundedQty} returned</span>}
                    </td>
                    <td><input className="input w-28" name={`listPriceNok_${i.id}`} defaultValue={dv(i.listPriceNok)} inputMode="decimal" /></td>
                    <td><input className="input w-24" name={`discountNok_${i.id}`} defaultValue={dv(i.discountNok)} inputMode="decimal" />{mark("discountNok", io)}</td>
                    <td><input className="input w-20" name={`discountPct_${i.id}`} defaultValue={dv(i.discountPct)} inputMode="decimal" />{mark("discountPct", io)}</td>
                    <td><input className="input w-28" name={`netNok_${i.id}`} defaultValue={dv(i.netNok)} inputMode="decimal" />{mark("netNok", io)}</td>
                    <td><input className="input w-28" name={`unitCostNok_${i.id}`} defaultValue={dv(i.unitCostNok)} inputMode="decimal" />
                      {i.costSource === "ESTIMATE" && <span className="block text-xs text-amber-700">estimate</span>}
                      {i.costSource === "NONE" && <span className="block text-xs text-red-700">no cost</span>}
                    </td>
                    <td className="num">{formatNok(i.profitNok)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>

        <div className="card grid gap-3 sm:grid-cols-4">
          <label className="block">
            <span className="label">{s.fee}{mark("paymentFeeNok")}</span>
            <input className="input" name="paymentFeeNok" defaultValue={dv(sale.paymentFeeNok)} inputMode="decimal" />
          </label>
          <label className="block">
            <span className="label">{s.shippingCharged}{mark("shippingChargedNok")}</span>
            <input className="input" name="shippingChargedNok" defaultValue={dv(sale.shippingChargedNok)} inputMode="decimal" />
          </label>
          <label className="block">
            <span className="label">{s.shippingPaid}{mark("shippingPaidNok")}</span>
            <input className="input" name="shippingPaidNok" defaultValue={dv(sale.shippingPaidNok)} inputMode="decimal" />
            {sale.shippingCosts.length > 0 && (
              <span className="mt-1 block text-xs text-neutral-500">
                Shipping costs: {sale.shippingCosts.map((c) => `${c.trackingNo ?? c.orderRef ?? "—"} ${formatNok(c.amountNok)}`).join(", ")}
              </span>
            )}
          </label>
          <label className="block">
            <span className="label">Tracking no.{mark("trackingNo")}</span>
            <input className="input" name="trackingNo" defaultValue={sale.trackingNo ?? ""} placeholder="comma separated if several" />
          </label>
          <label className="block">
            <span className="label">{s.profit}{mark("profitNok")}</span>
            <input className="input" name="profitNok" defaultValue={dv(sale.profitNok)} inputMode="decimal" />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="mvaApplicable" defaultChecked={sale.mvaApplicable} /> {s.mvaApplicable}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="reset" /> Reset manual changes
          </label>
          <label className="block sm:col-span-2">
            <span className="label">{t.common.notes}</span>
            <input className="input" name="notes" defaultValue={sale.notes ?? ""} />
          </label>
          <p className="text-xs text-neutral-500 sm:col-span-4">{s.overrideHint}</p>
          <div className="sm:col-span-4">
            <Submit className="btn">{t.common.save} &amp; {s.recalc.toLowerCase()}</Submit>
          </div>
        </div>
      </form>

      {sale.channel !== "SHOPIFY" && sale.status !== "CANCELLED" && (
        <section className="card space-y-3">
          <h2 className="font-semibold">Return / cancel</h2>
          {sale.items
            .filter((i) => i.quantity > i.refundedQty)
            .map((i) => (
              <form key={i.id} action={refund} className="flex flex-wrap items-center gap-2 text-sm">
                <input type="hidden" name="saleId" value={sale.id} />
                <input type="hidden" name="itemId" value={i.id} />
                <span className="min-w-48 flex-1">{i.title}</span>
                <input className="input w-20" name="qty" defaultValue={i.quantity - i.refundedQty} inputMode="numeric" />
                <label className="flex items-center gap-1">
                  <input type="checkbox" name="restock" defaultChecked /> Back to stock
                </label>
                <Submit className="btn-secondary">Return</Submit>
              </form>
            ))}
          <form action={cancel}>
            <input type="hidden" name="saleId" value={sale.id} />
            <Submit className="btn-danger">Cancel sale (all items go back to stock)</Submit>
          </form>
        </section>
      )}
      {sale.channel === "SHOPIFY" && <p className="text-xs text-neutral-500">{"Shopify returns and cancellations come in from Shopify automatically."}</p>}

      {logs.length > 0 && (
        <details className="card text-sm">
          <summary className="cursor-pointer font-medium">Change log</summary>
          <ul className="mt-2 space-y-1">
            {logs.map((l) => (
              <li key={l.id} className="text-neutral-600">
                {l.createdAt.toLocaleString("nb-NO", { timeZone: "Europe/Oslo" })} · {l.action} · {l.source}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
