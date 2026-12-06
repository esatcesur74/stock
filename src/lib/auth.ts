import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { createSupabaseServer } from "@/lib/supabase/server";
import type { Role } from "@/generated/prisma/client";

export const ACTIVE_COMPANY_COOKIE = "ekip_company";

export interface AppContext {
  userId: string;
  email: string;
  companyId: string;
  role: Role;
  company: Awaited<ReturnType<typeof db.company.findUniqueOrThrow>>;
}

export const getUser = cache(async () => {
  const supabase = await createSupabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
});

/** Oturum + aktif şirket. Üyeliği yoksa onboarding'e gönderir. */
export const getContext = cache(async (): Promise<AppContext> => {
  const user = await getUser();
  if (!user) redirect("/login");

  const memberships = await db.membership.findMany({
    where: { profileId: user.id },
    include: { company: true },
    orderBy: { createdAt: "asc" },
  });
  if (memberships.length === 0) {
    // Profil sadece ilk girişte oluşturulur (her istekte yazma yapmamak için)
    await db.profile.upsert({ where: { id: user.id }, create: { id: user.id, email: user.email ?? "" }, update: {} });
    redirect("/onboarding");
  }

  const wanted = (await cookies()).get(ACTIVE_COMPANY_COOKIE)?.value;
  const m = memberships.find((x) => x.companyId === wanted) ?? memberships[0];
  return { userId: user.id, email: user.email ?? "", companyId: m.companyId, role: m.role, company: m.company };
});

const rank: Record<Role, number> = { STAFF: 1, ADMIN: 2, OWNER: 3 };

export function hasRole(ctx: AppContext, min: Role) {
  return rank[ctx.role] >= rank[min];
}

/** Server action'larda yetki kontrolü. */
export async function requireRole(min: Role): Promise<AppContext> {
  const ctx = await getContext();
  if (!hasRole(ctx, min)) throw new Error("You don't have permission for this");
  return ctx;
}
