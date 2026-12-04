import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { syncVipps } from "@/modules/integrations/vipps/sync";

/** Vercel Cron: tüm şirketlerin Vipps verisini çeker. CRON_SECRET ile korunur. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const integrations = await db.integration.findMany({ where: { provider: "VIPPS", active: true }, select: { companyId: true } });
  const results: Record<string, unknown> = {};
  for (const i of integrations) {
    try {
      results[i.companyId] = await syncVipps(i.companyId);
    } catch (e) {
      results[i.companyId] = { error: e instanceof Error ? e.message : String(e) };
    }
  }
  return NextResponse.json({ ok: true, results });
}
