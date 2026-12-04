import { redirect } from "next/navigation";
import { t } from "@/i18n";
import { db } from "@/lib/db";
import { getUser } from "@/lib/auth";
import { Field } from "@/components/ui";
import { Submit } from "@/components/submit";

async function createCompany(formData: FormData) {
  "use server";
  const user = await getUser();
  if (!user) redirect("/login");
  const mvaFrom = String(formData.get("mvaRegisteredFrom") || "");
  await db.$transaction(async (tx) => {
    await tx.profile.upsert({ where: { id: user.id }, create: { id: user.id, email: user.email ?? "" }, update: {} });
    const company = await tx.company.create({
      data: {
        name: String(formData.get("name")),
        orgNr: String(formData.get("orgNr") || "") || null,
        mvaRegisteredFrom: mvaFrom ? new Date(`${mvaFrom}T00:00:00Z`) : null,
      },
    });
    await tx.membership.create({ data: { companyId: company.id, profileId: user.id, role: "OWNER" } });
  });
  redirect("/dashboard");
}

export default async function OnboardingPage() {
  const user = await getUser();
  if (!user) redirect("/login");
  const existing = await db.membership.count({ where: { profileId: user.id } });
  if (existing > 0) redirect("/dashboard");

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form action={createCompany} className="card w-full max-w-sm space-y-3">
        <h1 className="text-xl font-semibold">{t.onboarding.title}</h1>
        <Field label={t.onboarding.name} name="name" defaultValue="EKIP" required />
        <Field label={t.onboarding.orgNr} name="orgNr" />
        <Field label={t.onboarding.mvaFrom} name="mvaRegisteredFrom" type="date" defaultValue="2026-07-01" />
        <Submit className="btn w-full">{t.onboarding.create}</Submit>
      </form>
    </main>
  );
}
