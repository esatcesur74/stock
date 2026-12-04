import "server-only";
import type { Tx } from "@/lib/db";
import type { AuditAction, AuditSource } from "@/generated/prisma/client";

/** Prisma Decimal/Date içeren nesneyi JSON'a çevirir. */
function toJson(v: unknown): object | undefined {
  if (v === undefined || v === null) return undefined;
  return JSON.parse(JSON.stringify(v, (_k, val) => (typeof val === "bigint" ? val.toString() : val)));
}

export async function logAudit(
  tx: Tx,
  e: {
    companyId: string;
    profileId?: string | null;
    entity: string;
    entityId: string;
    action: AuditAction;
    before?: unknown;
    after?: unknown;
    source?: AuditSource;
  },
) {
  await tx.auditLog.create({
    data: {
      companyId: e.companyId,
      profileId: e.profileId ?? null,
      entity: e.entity,
      entityId: e.entityId,
      action: e.action,
      before: toJson(e.before),
      after: toJson(e.after),
      source: e.source ?? "USER",
    },
  });
}
