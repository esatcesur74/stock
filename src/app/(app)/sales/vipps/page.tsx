import Link from "next/link";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { getContext, requireRole } from "@/lib/auth";
import { str } from "@/lib/form";
import { formatNok } from "@/lib/money";
import { linkPayment, syncVipps } from "@/modules/integrations/vipps/sync";
import { importVippsCsv } from "@/modules/integrations/vipps/csv";
import { Empty, PageHeader, Stat, TableWrap } from "@/components/ui";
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
    msg = `Vipps: ${r.imported} yeni kayıt, ${r.matched} satış eşleşti.`;
  } catch (e) {
    msg = `Hata: ${e instanceof Error ? e.message : String(e)}`;
  }
  redirect(`/sales/vipps?msg=${encodeURIComponent(msg)}`);
}

async function upload(fd: FormData) {
  "use server";
  const ctx = await requireRole("STAFF");
  const file = fd.get("file");
  let msg: string;
  if (!(file instanceof File) || file.size === 0) msg = "Hata: dosya seç.";
  else {
    try {
      const r = await importVippsCsv(ctx.companyId, ctx.userId, await file.text());
      msg = `Vipps raporu: ${r.added} yeni ödeme, ${r.matched} satış eşleşti${r.skipped ? `, ${r.skipped} satır okunamadı` : ""}.`;
    } catch (e) {
      msg = `Hata: ${e instanceof Error ? e.message : String(e)}`;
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

  // Eşleştirme için aday satışlar: son 60 gün, ödeme bağlı olmayan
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
        title="Vipps ödemeleri"
        back="/sales"
        actions={
          integ && (
            <form action={runSync}>
              <Submit className="btn">Şimdi senkronize et</Submit>
            </form>
          )
        }
      />
      <Flash message={sp.msg} />
      <form action={upload} className="card space-y-2">
        <div className="text-sm font-medium">Vipps raporu yükle (CSV)</div>
        <p className="text-xs text-neutral-500">
          Vipps portalı → Reports → Settlement report → CSV indir, sonra buraya sürükle ya da seç. Aynı dosyayı tekrar yüklemek kopya oluşturmaz.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="file"
            name="file"
            accept=".csv,text/csv"
            required
            className="flex-1 cursor-pointer rounded border-2 border-dashed border-neutral-300 p-4 text-sm hover:border-neutral-500"
          />
          <Submit className="btn">Yükle</Submit>
        </div>
      </form>
      {(integ || total > 0) && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Stat label="Eşleşmeyen tahsilat" value={unmatched} tone={unmatched ? "neg" : undefined} />
            {integ && (
              <Stat label="Son senkronizasyon" value={integ.lastSyncAt ? integ.lastSyncAt.toLocaleString("nb-NO", { timeZone: "Europe/Oslo" }) : "—"} />
            )}
          </div>
          <div className="flex gap-2 text-sm">
            <Link href="/sales/vipps" className={`rounded px-2 py-1 ${!sp.all ? "bg-neutral-900 text-white" : "bg-white"}`}>Eşleşmeyenler</Link>
            <Link href="/sales/vipps?all=1" className={`rounded px-2 py-1 ${sp.all ? "bg-neutral-900 text-white" : "bg-white"}`}>Tümü</Link>
          </div>
          {payments.length === 0 ? (
            <Empty>Kayıt yok.</Empty>
          ) : (
            <TableWrap>
              <table className="table min-w-[800px]">
                <thead>
                  <tr>
                    <th>Tarih</th>
                    <th>Tür</th>
                    <th>Referans</th>
                    <th className="num">Tutar</th>
                    <th className="num">Ücret</th>
                    <th>Satış</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.id}>
                      <td className="whitespace-nowrap">{p.occurredAt.toLocaleString("nb-NO", { timeZone: "Europe/Oslo" })}</td>
                      <td>{p.entryType === "capture" ? "Tahsilat" : "İade"}</td>
                      <td className="font-mono text-xs">{p.reference ?? p.pspReference}</td>
                      <td className="num">{formatNok(p.amountNok)}</td>
                      <td className="num">{formatNok(p.feeNok)}</td>
                      <td>
                        {p.entryType === "capture" ? (
                          <form action={link} className="flex gap-1">
                            <input type="hidden" name="paymentId" value={p.id} />
                            <select className="input max-w-64" name="saleId" defaultValue={p.saleId ?? ""}>
                              <option value="">— eşleşmedi —</option>
                              {p.sale && !candidates.some((c) => c.id === p.saleId) && (
                                <option value={p.sale.id}>{p.sale.orderNumber ?? p.sale.id.slice(0, 8)}</option>
                              )}
                              {candidates.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {day(c.soldAt)} · {c.orderNumber ?? c.channel} · {formatNok(c.grossTotalNok)}
                                </option>
                              ))}
                            </select>
                            <Submit className="btn-secondary">Kaydet</Submit>
                            {!p.saleId && (
                              <Link href="/sales/new?channel=VIPPS" className="btn-secondary" title="Bu ödeme için satış gir">
                                + Satış
                              </Link>
                            )}
                          </form>
                        ) : p.sale ? (
                          <Link href={`/sales/${p.sale.id}`} className="underline">{p.sale.orderNumber ?? "satış"}</Link>
                        ) : (
                          "—"
                        )}
                        {p.match === "AUTO" && <span className="ml-1 text-xs text-green-700">otomatik</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
          <p className="text-xs text-neutral-500">
            Vipps hangi ürünün satıldığını bilmez. Pop-up satışını ürünleriyle “Yeni satış”tan gir (kanal: Vipps veya Pop-up). Aynı gün ve aynı tutarlı ödeme otomatik eşleşir, Vipps ücreti satışa yazılır.
          </p>
        </>
      )}
    </div>
  );
}
