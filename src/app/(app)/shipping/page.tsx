import Link from "next/link";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { getContext, requireRole } from "@/lib/auth";
import { date, isoDate, str } from "@/lib/form";
import { d, formatNok, parseAmount } from "@/lib/money";
import { exMva } from "@/modules/mva/mva";
import { addShipping, deleteShipping, findSaleByRef, linkShipping } from "@/modules/shipping/service";
import { Empty, PageHeader, Stat, TableWrap } from "@/components/ui";
import { Flash, Submit } from "@/components/submit";

function today() {
  return new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
}

async function add(fd: FormData) {
  "use server";
  const ctx = await requireRole("STAFF");
  const amount = parseAmount(fd.get("amount"));
  if (!amount) redirect(`/shipping?msg=${encodeURIComponent("Tutar gir.")}`);
  const ref = str(fd, "ref");
  const saleId = ref ? await findSaleByRef(ctx.companyId, ref) : null;
  await addShipping(ctx.companyId, ctx.userId, {
    saleId,
    trackingNo: str(fd, "trackingNo")?.replace(/\s/g, "") ?? null,
    carrier: str(fd, "carrier"),
    amount,
    inclMva: fd.get("inclMva") === "on",
    date: date(fd, "date") ?? today(),
  });
  const msg = ref && !saleId ? `"${ref}" ile satış bulunamadı, kayıt eşleşmeden eklendi.` : "Kargo eklendi.";
  redirect(`/shipping?msg=${encodeURIComponent(msg)}`);
}

async function relink(fd: FormData) {
  "use server";
  const ctx = await requireRole("STAFF");
  const ref = str(fd, "ref");
  const saleId = ref ? await findSaleByRef(ctx.companyId, ref) : null;
  if (ref && !saleId) redirect(`/shipping?msg=${encodeURIComponent(`"${ref}" ile satış bulunamadı.`)}`);
  await linkShipping(ctx.companyId, ctx.userId, str(fd, "id")!, saleId);
  revalidatePath("/shipping");
}

async function remove(fd: FormData) {
  "use server";
  const ctx = await requireRole("ADMIN");
  await deleteShipping(ctx.companyId, ctx.userId, str(fd, "id")!);
  revalidatePath("/shipping");
}

export default async function ShippingPage({ searchParams }: { searchParams: Promise<{ msg?: string; open?: string }> }) {
  const ctx = await getContext();
  const sp = await searchParams;
  const costs = await db.shippingCost.findMany({
    where: { companyId: ctx.companyId, ...(sp.open ? { saleId: null } : {}) },
    include: { sale: { select: { id: true, orderNumber: true, channel: true } } },
    orderBy: [{ invoiceDate: "desc" }, { createdAt: "desc" }],
    take: 300,
  });
  const recent = await db.sale.findMany({
    where: { companyId: ctx.companyId, orderNumber: { not: null }, status: { not: "CANCELLED" } },
    select: { orderNumber: true },
    orderBy: { soldAt: "desc" },
    take: 100,
  });

  // Müşteriden alınan (MVA hariç) ile ödenen kargo: kargo kaydı olan satışlarda
  const year = today().getUTCFullYear();
  const shipped = await db.sale.findMany({
    where: { companyId: ctx.companyId, soldAt: { gte: new Date(Date.UTC(year, 0, 1)) }, shippingCosts: { some: {} } },
    select: { shippingChargedNok: true, shippingPaidNok: true, mvaApplicable: true },
  });
  const charged = shipped.reduce((s, x) => s.plus(exMva(x.shippingChargedNok, x.mvaApplicable, ctx.company.mvaRatePct)), d(0));
  const paid = shipped.reduce((s, x) => s.plus(d(x.shippingPaidNok)), d(0));
  const unlinked = await db.shippingCost.count({ where: { companyId: ctx.companyId, saleId: null } });
  const day = (dt: Date | null) => (dt ? dt.toLocaleDateString("nb-NO", { timeZone: "UTC" }) : "—");

  return (
    <div className="space-y-4">
      <PageHeader title="Kargo" />
      <Flash message={sp.msg} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={`Müşteriden alınan ${year} (MVA hariç)`} value={formatNok(charged)} />
        <Stat label={`Ödenen ${year}`} value={formatNok(paid)} />
        <Stat label="Fark" value={formatNok(charged.minus(paid))} tone={charged.lt(paid) ? "neg" : "pos"} />
        <Stat label="Satışa bağlı olmayan" value={unlinked} tone={unlinked ? "neg" : undefined} />
      </div>

      <form action={add} className="card grid gap-3 sm:grid-cols-6">
        <label className="block sm:col-span-2">
          <span className="label">Sipariş no / sendingsnummer</span>
          <input className="input" name="ref" list="orders" placeholder="#1001" />
          <datalist id="orders">
            {recent.map((r) => (
              <option key={r.orderNumber} value={r.orderNumber!} />
            ))}
          </datalist>
        </label>
        <label className="block">
          <span className="label">Sendingsnummer</span>
          <input className="input" name="trackingNo" />
        </label>
        <label className="block">
          <span className="label">Taşıyıcı</span>
          <input className="input" name="carrier" list="carriers" placeholder="Bring" />
          <datalist id="carriers">
            {["Bring", "PostNord", "Helthjem", "Porterbuddy", "Instabox", "UPS"].map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
        <label className="block">
          <span className="label">Tutar (NOK)</span>
          <input className="input" name="amount" inputMode="decimal" required />
        </label>
        <label className="block">
          <span className="label">Tarih</span>
          <input className="input" type="date" name="date" defaultValue={isoDate(today())} />
        </label>
        <label className="flex items-center gap-2 text-sm sm:col-span-4">
          <input type="checkbox" name="inclMva" defaultChecked /> Tutar MVA dahil (MVA kaydından sonra kâra MVA hariç tutar yazılır)
        </label>
        <div className="sm:col-span-2 sm:text-right">
          <Submit className="btn">Kargo ekle</Submit>
        </div>
      </form>

      <div className="flex gap-2 text-sm">
        <Link href="/shipping" className={`rounded px-2 py-1 ${!sp.open ? "bg-neutral-900 text-white" : "bg-white"}`}>Tümü</Link>
        <Link href="/shipping?open=1" className={`rounded px-2 py-1 ${sp.open ? "bg-neutral-900 text-white" : "bg-white"}`}>Bağlı olmayanlar</Link>
      </div>

      {costs.length === 0 ? (
        <Empty>Kargo kaydı yok.</Empty>
      ) : (
        <TableWrap>
          <table className="table min-w-[800px]">
            <thead>
              <tr>
                <th>Tarih</th>
                <th>Taşıyıcı</th>
                <th>Sendingsnummer</th>
                <th className="num">Ödenen (fatura)</th>
                <th className="num">Kâra giren</th>
                <th>Satış</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {costs.map((c) => (
                <tr key={c.id}>
                  <td className="whitespace-nowrap">{day(c.invoiceDate)}</td>
                  <td>{c.description ?? "—"}</td>
                  <td className="font-mono text-xs">{c.trackingNo ?? "—"}</td>
                  <td className="num">{c.grossNok ? formatNok(c.grossNok) : "—"}</td>
                  <td className="num">{formatNok(c.amountNok)}</td>
                  <td>
                    <form action={relink} className="flex gap-1">
                      <input type="hidden" name="id" value={c.id} />
                      <input className="input w-28" name="ref" list="orders" defaultValue={c.sale?.orderNumber ?? ""} placeholder="sipariş no" />
                      <Submit className="btn-secondary">Bağla</Submit>
                      {c.sale && (
                        <Link href={`/sales/${c.sale.id}`} className="self-center text-xs underline">aç</Link>
                      )}
                    </form>
                  </td>
                  <td>
                    <form action={remove}>
                      <input type="hidden" name="id" value={c.id} />
                      <Submit className="text-xs text-red-700 hover:underline">Sil</Submit>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <p className="text-xs text-neutral-500">
        Bir siparişe birden fazla kargo (ör. iade gönderisi) eklenebilir; satıştaki “ödenen kargo” bunların toplamıdır. Satış sayfasında elle değiştirirsen o değer korunur.
      </p>
    </div>
  );
}
