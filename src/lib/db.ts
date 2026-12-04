import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient; prismaUrl?: string };

function createClient() {
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
  return new PrismaClient({ adapter });
}

/**
 * Prisma, Supabase'e servis rolüyle bağlanır ve RLS'i atlar.
 * Bu yüzden her sorgu `companyId` ile filtrelenmelidir (bkz. lib/auth.ts → getContext).
 * RLS, Supabase istemcisi/REST üzerinden yapılan erişimler için ikinci savunma hattıdır.
 */
// Geliştirmede .env değişirse (DATABASE_URL) eski bağlantı yeniden kullanılmasın
const reuse = globalForPrisma.prisma && globalForPrisma.prismaUrl === process.env.DATABASE_URL;
export const db = reuse ? globalForPrisma.prisma! : createClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = db;
  globalForPrisma.prismaUrl = process.env.DATABASE_URL;
}

export type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];
