import { revalidatePath } from "next/cache";
import { t } from "@/i18n";
import { db } from "@/lib/db";
import { getContext, requireRole } from "@/lib/auth";
import { logAudit } from "@/lib/audit";
import { date, isoDate, str } from "@/lib/form";
import { Empty, Field, PageHeader, PRODUCT_TABS, TableWrap, Tabs } from "@/components/ui";
import { Submit } from "@/components/submit";

async function saveDrop(fd: FormData) {
  "use server";
  const ctx = await requireRole("ADMIN");
  const id = str(fd, "id");
  const data = {
    name: str(fd, "name") ?? "Drop",
    season: str(fd, "season"),
    startsAt: date(fd, "startsAt"),
    endsAt: date(fd, "endsAt"),
  };
  await db.$transaction(async (tx) => {
    if (id) {
      const before = await tx.drop.findFirstOrThrow({ where: { id, companyId: ctx.companyId } });
      const after = await tx.drop.update({ where: { id }, data });
      await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "Drop", entityId: id, action: "UPDATE", before, after });
    } else {
      const after = await tx.drop.create({ data: { ...data, companyId: ctx.companyId } });
      await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "Drop", entityId: after.id, action: "CREATE", after });
    }
  });
  revalidatePath("/drops");
}

export default async function DropsPage() {
  const ctx = await getContext();
  const drops = await db.drop.findMany({
    where: { companyId: ctx.companyId },
    orderBy: [{ startsAt: "desc" }, { createdAt: "desc" }],
    include: { _count: { select: { products: true } } },
  });

  return (
    <div className="space-y-4">
      <PageHeader title={t.drops.title} />
      <Tabs items={PRODUCT_TABS} active="/drops" />
      <form action={saveDrop} className="card grid gap-3 sm:grid-cols-5 sm:items-end">
        <Field label={t.drops.name} name="name" required />
        <Field label={t.drops.season} name="season" placeholder="SS27" />
        <Field label={t.drops.startsAt} name="startsAt" type="date" />
        <Field label={t.drops.endsAt} name="endsAt" type="date" />
        <Submit className="btn">{t.common.add}</Submit>
      </form>

      {drops.length === 0 ? (
        <Empty>{t.common.empty}</Empty>
      ) : (
        <TableWrap>
          <table className="table">
            <thead>
              <tr>
                <th>{t.drops.name}</th>
                <th>{t.drops.season}</th>
                <th>{t.drops.startsAt}</th>
                <th>{t.drops.endsAt}</th>
                <th className="num">{t.products.title}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {drops.map((dr) => (
                <tr key={dr.id}>
                  <td colSpan={6} className="p-0">
                    <form action={saveDrop} className="grid grid-cols-2 items-center gap-2 p-2 sm:grid-cols-6">
                      <input type="hidden" name="id" value={dr.id} />
                      <input className="input" name="name" defaultValue={dr.name} />
                      <input className="input" name="season" defaultValue={dr.season ?? ""} />
                      <input className="input" type="date" name="startsAt" defaultValue={isoDate(dr.startsAt)} />
                      <input className="input" type="date" name="endsAt" defaultValue={isoDate(dr.endsAt)} />
                      <span className="num text-sm">{dr._count.products}</span>
                      <Submit className="btn-secondary">{t.common.save}</Submit>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </div>
  );
}
