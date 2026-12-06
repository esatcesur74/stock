import Link from "next/link";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { getContext, requireRole } from "@/lib/auth";
import { date, isoDate, str } from "@/lib/form";
import { d, formatNok, parseAmount } from "@/lib/money";
import { exMva } from "@/modules/mva/mva";
import { addShipping, deleteShipping, findSaleByRef, linkShipping } from "@/modules/shipping/service";
import { Empty, PageHeader, SALES_TABS, Stat, TableWrap, Tabs } from "@/components/ui";
import { Flash, Submit } from "@/components/submit";

function today() {
  return new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
}

async function add(fd: FormData) {
  "use server";
  const ctx = await requireRole("STAFF");
  const amount = parseAmount(fd.get("amount"));
  if (!amount) redirect(`/shipping?msg=${encodeURIComponent("Enter an amount.")}`);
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
  const msg = ref && !saleId ? `No sale found for "${ref}", saved without a link.` : "Shipping cost added.";
  redirect(`/shipping?msg=${encodeURIComponent(msg)}`);
}

async function relink(fd: FormData) {
  "use server";
  const ctx = await requireRole("STAFF");
  const ref = str(fd, "ref");
  const saleId = ref ? await findSaleByRef(ctx.companyId, ref) : null;
  if (ref && !saleId) redirect(`/shipping?msg=${encodeURIComponent(`No sale found for "${ref}".`)}`);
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

  // Shipping charged (excl. VAT) vs paid, for sales that have shipping costs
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
      <PageHeader title="Sales" />
      <Tabs items={SALES_TABS} active="/shipping" />
      <Flash message={sp.msg} />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={`Charged ${year} (excl. VAT)`} value={formatNok(charged)} />
        <Stat label={`Paid ${year}`} value={formatNok(paid)} />
        <Stat label="Result" value={formatNok(charged.minus(paid))} tone={charged.lt(paid) ? "neg" : "pos"} />
        <Stat label="Not linked to a sale" value={unlinked} tone={unlinked ? "neg" : undefined} />
      </div>

      <form action={add} className="card grid gap-3 sm:grid-cols-6">
        <label className="block sm:col-span-2">
          <span className="label">Order no. / tracking no.</span>
          <input className="input" name="ref" list="orders" placeholder="#1001" />
          <datalist id="orders">
            {recent.map((r) => (
              <option key={r.orderNumber} value={r.orderNumber!} />
            ))}
          </datalist>
        </label>
        <label className="block">
          <span className="label">Tracking no.</span>
          <input className="input" name="trackingNo" />
        </label>
        <label className="block">
          <span className="label">Carrier</span>
          <input className="input" name="carrier" list="carriers" placeholder="Bring" />
          <datalist id="carriers">
            {["Bring", "PostNord", "Helthjem", "Porterbuddy", "Instabox", "UPS"].map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
        <label className="block">
          <span className="label">Amount (NOK)</span>
          <input className="input" name="amount" inputMode="decimal" required />
        </label>
        <label className="block">
          <span className="label">Date</span>
          <input className="input" type="date" name="date" defaultValue={isoDate(today())} />
        </label>
        <label className="flex items-center gap-2 text-sm sm:col-span-4">
          <input type="checkbox" name="inclMva" defaultChecked /> Amount includes VAT (after VAT registration, profit uses the amount excl. VAT)
        </label>
        <div className="sm:col-span-2 sm:text-right">
          <Submit className="btn">Add shipping cost</Submit>
        </div>
      </form>

      <div className="inline-flex gap-1 rounded-full border border-neutral-100 bg-white p-1">
        <Link href="/shipping" className={`tab ${!sp.open ? "tab-on" : ""}`}>All</Link>
        <Link href="/shipping?open=1" className={`tab ${sp.open ? "tab-on" : ""}`}>Not linked</Link>
      </div>

      {costs.length === 0 ? (
        <Empty>No shipping costs yet.</Empty>
      ) : (
        <TableWrap>
          <table className="table min-w-[800px]">
            <thead>
              <tr>
                <th>Date</th>
                <th>Carrier</th>
                <th>Tracking no.</th>
                <th className="num">Paid (invoice)</th>
                <th className="num">In profit</th>
                <th>Sale</th>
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
                      <input className="input w-28" name="ref" list="orders" defaultValue={c.sale?.orderNumber ?? ""} placeholder="order no." />
                      <Submit className="btn-secondary">Link</Submit>
                      {c.sale && (
                        <Link href={`/sales/${c.sale.id}`} className="self-center text-xs underline">open</Link>
                      )}
                    </form>
                  </td>
                  <td>
                    <form action={remove}>
                      <input type="hidden" name="id" value={c.id} />
                      <Submit className="text-xs text-red-700 hover:underline">Delete</Submit>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      <p className="text-xs text-neutral-500">
        An order can have several shipping costs (e.g. a return). The sale’s “shipping paid” is their total. If you change it by hand on the sale page, your value is kept.
      </p>
    </div>
  );
}
