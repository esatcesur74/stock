import Link from "next/link";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { getContext, requireRole } from "@/lib/auth";
import { str } from "@/lib/form";
import { formatNok } from "@/lib/money";
import { linkPayment, syncVipps } from "@/modules/integrations/vipps/sync";
import { importVippsCsv } from "@/modules/integrations/vipps/csv";
import { Empty, PageHeader, SALES_TABS, Stat, TableWrap, Tabs } from "@/components/ui";
import { Flash, Submit } from "@/components/submit";

function daysAgo(n: number) {
  return new Date(Date.now() - n * 24 * 3600 * 1000);
}

async function runSync() {
  "use server";
  const ctx = await requireRole("STAFF");
  let msg: string;
  try {
    const r = await syncVipps(ctx.companyId);
    msg = `Vipps: ${r.imported} new records, ${r.matched} sales matched.`;
  } catch (e) {
    msg = `Error: ${e instanceof Error ? e.message : String(e)}`;
  }
  redirect(`/sales/vipps?msg=${encodeURIComponent(msg)}`);
}

async function upload(fd: FormData) {
  "use server";
  const ctx = await requireRole("STAFF");
  const file = fd.get("file");
  let msg: string;
  if (!(file instanceof File) || file.size === 0) msg = "Error: choose a file.";
  else {
    try {
      const r = await importVippsCsv(ctx.companyId, ctx.userId, await file.text());
      msg = `Vipps report: ${r.added} new payments, ${r.matched} sales matched${r.skipped ? `, ${r.skipped} rows could not be read` : ""}.`;
    } catch (e) {
      msg = `Error: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  redirect(`/sales/vipps?msg=${encodeURIComponent(msg)}`);
}

async function link(fd: FormData) {
  "use server";
  const ctx = await requireRole("STAFF");
  await linkPayment(ctx.companyId, ctx.userId, str(fd, "paymentId")!, str(fd, "saleId"));
  revalidatePath("/sales/vipps");
}

export default async function VippsPage({ searchParams }: { searchParams: Promise<{ msg?: string; all?: string }> }) {
  const ctx = await getContext();
  const sp = await searchParams;
  const integ = await db.integration.findUnique({ where: { companyId_provider: { companyId: ctx.companyId, provider: "VIPPS" } } });
  const payments = await db.paymentTransaction.findMany({
    where: { companyId: ctx.companyId, provider: "VIPPS", entryType: { in: ["capture", "refund"] }, ...(sp.all ? {} : { saleId: null, entryType: "capture" }) },
    include: { sale: true },
    orderBy: { occurredAt: "desc" },
    take: 300,
  });
  const total = await db.paymentTransaction.count({ where: { companyId: ctx.companyId, provider: "VIPPS" } });
  const unmatched = await db.paymentTransaction.count({ where: { companyId: ctx.companyId, provider: "VIPPS", entryType: "capture", saleId: null } });

  // Candidate sales for matching: last 60 days
  const since = daysAgo(60);
  const candidates = await db.sale.findMany({
    where: { companyId: ctx.companyId, soldAt: { gte: since }, status: { not: "CANCELLED" }, channel: { not: "SHOPIFY" } },
    orderBy: { soldAt: "desc" },
    take: 200,
  });
  const day = (dt: Date) => dt.toLocaleDateString("nb-NO", { timeZone: "Europe/Oslo" });

  return (
    <div className="space-y-4">
      <PageHeader
        title="Sales"
        actions={
          integ && (
            <form action={runSync}>
              <Submit className="btn">Sync now</Submit>
            </form>
          )
        }
      />
      <Tabs items={SALES_TABS} active="/sales/vipps" />
      <Flash message={sp.msg} />
      <form action={upload} className="card space-y-2">
        <div className="text-sm font-medium">Upload Vipps report (CSV)</div>
        <p className="text-xs text-neutral-500">
          Vipps portal → Reports → Settlement report → download CSV, then drop it here. Uploading the same file twice creates no duplicates.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="file"
            name="file"
            accept=".csv,text/csv"
            required
            className="flex-1 cursor-pointer rounded border-2 border-dashed border-neutral-300 p-4 text-sm hover:border-neutral-500"
          />
          <Submit className="btn">Upload</Submit>
        </div>
      </form>
      {(integ || total > 0) && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Stat label="Unmatched payments" value={unmatched} tone={unmatched ? "neg" : undefined} />
            {integ && (
              <Stat label="Last sync" value={integ.lastSyncAt ? integ.lastSyncAt.toLocaleString("nb-NO", { timeZone: "Europe/Oslo" }) : "—"} />
            )}
          </div>
          <div className="inline-flex gap-1 rounded-full border border-neutral-100 bg-white p-1">
            <Link href="/sales/vipps" className={`tab ${!sp.all ? "tab-on" : ""}`}>Unmatched</Link>
            <Link href="/sales/vipps?all=1" className={`tab ${sp.all ? "tab-on" : ""}`}>All</Link>
          </div>
          {payments.length === 0 ? (
            <Empty>No Vipps payments yet. Upload a settlement report above.</Empty>
          ) : (
            <TableWrap>
              <table className="table min-w-[800px]">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Type</th>
                    <th>Reference</th>
                    <th className="num">Amount</th>
                    <th className="num">Fee</th>
                    <th>Sale</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <td className="whitespace-nowrap">{p.occurredAt.toLocaleString("nb-NO", { timeZone: "Europe/Oslo" })}</td>
                      <td>{p.entryType === "capture" ? "Payment" : "Refund"}</td>
                      <td className="font-mono text-xs">{p.reference ?? p.pspReference}</td>
                      <td className="num">{formatNok(p.amountNok)}</td>
                      <td className="num">{formatNok(p.feeNok)}</td>
                      <td>
                        {p.entryType === "capture" ? (
                          <form action={link} className="flex gap-1">
                            <input type="hidden" name="paymentId" value={p.id} />
                            <select className="input max-w-64" name="saleId" defaultValue={p.saleId ?? ""}>
                              <option value="">— not matched —</option>
                              {p.sale && !candidates.some((c) => c.id === p.saleId) && (
                                <option value={p.sale.id}>{p.sale.orderNumber ?? p.sale.id.slice(0, 8)}</option>
                              )}
                              {candidates.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {day(c.soldAt)} · {c.orderNumber ?? c.channel} · {formatNok(c.grossTotalNok)}
                                </option>
                              ))}
                            </select>
                            <Submit className="btn-secondary">Save</Submit>
                            {!p.saleId && (
                              <Link href="/sales/new?channel=VIPPS" className="btn-secondary" title="Add the sale for this payment">
                                + Sale
                              </Link>
                            )}
                          </form>
                        ) : p.sale ? (
                          <Link href={`/sales/${p.sale.id}`} className="underline">{p.sale.orderNumber ?? "sale"}</Link>
                        ) : (
                          "—"
                        )}
                        {p.match === "AUTO" && <span className="ml-1 text-xs text-green-700">auto</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
          <p className="text-xs text-neutral-500">
            Vipps doesn’t know which products were sold. Add the pop-up sale with its products under “+ New → Sale” (channel Vipps or Pop-up). A payment with the same amount on the same day is matched automatically and the Vipps fee is added to the sale.
          </p>
        </>
      )}
    </div>
  );
}
