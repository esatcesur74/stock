import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { t } from "@/i18n";
import { db } from "@/lib/db";
import { getContext, hasRole, requireRole } from "@/lib/auth";
import { hasTestData, loadTestData, removeTestData } from "@/modules/demo/test-data";
import { logAudit } from "@/lib/audit";
import { decryptJson, encryptJson } from "@/lib/crypto";
import { date, dec, dv, int, isoDate, str } from "@/lib/form";
import { DEFAULT_API_VERSION, normalizeShop, type ShopifyConfig } from "@/modules/integrations/shopify/client";
import { registerShopifyWebhooks, syncShopifyProducts, importShopifyOrders } from "@/modules/integrations/shopify/sync";
import type { VippsConfig } from "@/modules/integrations/vipps/client";
import { rotateMcpToken } from "@/modules/mcp/server";
import { Field, PageHeader, TableWrap } from "@/components/ui";
import { Flash, Submit } from "@/components/submit";

async function saveCompany(fd: FormData) {
  "use server";
  const ctx = await requireRole("OWNER");
  await db.$transaction(async (tx) => {
    const before = await tx.company.findUniqueOrThrow({ where: { id: ctx.companyId } });
    const after = await tx.company.update({
      where: { id: ctx.companyId },
      data: {
        name: str(fd, "name") ?? before.name,
        orgNr: str(fd, "orgNr"),
        mvaRegisteredFrom: date(fd, "mvaRegisteredFrom"),
        mvaRatePct: dec(fd, "mvaRatePct") ?? "25",
        defaultUsdNok: dec(fd, "defaultUsdNok") ?? before.defaultUsdNok,
        lowStockDefault: int(fd, "lowStockDefault") ?? before.lowStockDefault,
        incomeTaxRatePct: dec(fd, "incomeTaxRatePct"),
      },
    });
    await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "Company", entityId: ctx.companyId, action: "UPDATE", before, after });
  });
  revalidatePath("/settings");
}

async function saveShopify(fd: FormData) {
  "use server";
  const ctx = await requireRole("ADMIN");
  const existing = await db.integration.findUnique({ where: { companyId_provider: { companyId: ctx.companyId, provider: "SHOPIFY" } } });
  const prev = existing ? decryptJson<ShopifyConfig>(existing.configEncrypted) : null;
  const shop = normalizeShop(str(fd, "shop") ?? prev?.shop ?? "");
  const cfg: ShopifyConfig = {
    shop,
    accessToken: str(fd, "accessToken") ?? prev?.accessToken,
    clientId: str(fd, "clientId") ?? prev?.clientId,
    apiSecret: str(fd, "apiSecret") ?? prev?.apiSecret,
    apiVersion: str(fd, "apiVersion") ?? DEFAULT_API_VERSION,
    feePct: Number(dec(fd, "feePct") ?? 0),
    feeFixed: Number(dec(fd, "feeFixed") ?? 0),
  };
  await db.$transaction(async (tx) => {
    await tx.integration.upsert({
      where: { companyId_provider: { companyId: ctx.companyId, provider: "SHOPIFY" } },
      create: { companyId: ctx.companyId, provider: "SHOPIFY", configEncrypted: encryptJson(cfg), lookupKey: shop },
      update: { configEncrypted: encryptJson(cfg), lookupKey: shop, active: true },
    });
    // Log'a gizli değerler yazılmaz
    await logAudit(tx, {
      companyId: ctx.companyId,
      profileId: ctx.userId,
      entity: "Integration",
      entityId: "SHOPIFY",
      action: existing ? "UPDATE" : "CREATE",
      after: { shop, apiVersion: cfg.apiVersion, feePct: cfg.feePct, feeFixed: cfg.feeFixed },
    });
  });
  revalidatePath("/settings");
}

async function saveVipps(fd: FormData) {
  "use server";
  const ctx = await requireRole("ADMIN");
  const existing = await db.integration.findUnique({ where: { companyId_provider: { companyId: ctx.companyId, provider: "VIPPS" } } });
  const prev = existing ? decryptJson<VippsConfig>(existing.configEncrypted) : null;
  const msn = str(fd, "msn") ?? prev?.msn ?? "";
  const vippsNumber = str(fd, "vippsNumber") ?? undefined;
  const changedUnit = msn !== prev?.msn || vippsNumber !== prev?.vippsNumber;
  const cfg: VippsConfig = {
    clientId: str(fd, "clientId") ?? prev?.clientId ?? "",
    clientSecret: str(fd, "clientSecret") ?? prev?.clientSecret ?? "",
    subscriptionKey: str(fd, "subscriptionKey") ?? prev?.subscriptionKey ?? "",
    msn,
    vippsNumber,
    testMode: fd.get("testMode") === "on",
    // Satış birimi değişirse ledger ve cursor sıfırlanır
    ledgerIds: changedUnit ? undefined : prev?.ledgerIds,
    cursors: changedUnit ? undefined : prev?.cursors,
  };
  await db.$transaction(async (tx) => {
    await tx.integration.upsert({
      where: { companyId_provider: { companyId: ctx.companyId, provider: "VIPPS" } },
      create: { companyId: ctx.companyId, provider: "VIPPS", configEncrypted: encryptJson(cfg), lookupKey: msn },
      update: { configEncrypted: encryptJson(cfg), lookupKey: msn, active: true },
    });
    await logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "Integration", entityId: "VIPPS", action: existing ? "UPDATE" : "CREATE", after: { msn, vippsNumber, testMode: cfg.testMode } });
  });
  revalidatePath("/settings");
}

async function syncProducts(fd: FormData) {
  "use server";
  const ctx = await requireRole("ADMIN");
  let msg: string;
  try {
    const r = await syncShopifyProducts(ctx.companyId, ctx.userId, fd.get("importMissing") === "on");
    msg = `Shopify: ${r.total} variants, ${r.matched} matched, ${r.created} created, ${r.skipped} skipped.`;
  } catch (e) {
    msg = `Error: ${e instanceof Error ? e.message : String(e)}`;
  }
  redirect(`/settings?msg=${encodeURIComponent(msg)}`);
}

async function importOrders(fd: FormData) {
  "use server";
  const ctx = await requireRole("ADMIN");
  let msg: string;
  try {
    const since = date(fd, "since") ?? undefined;
    const r = await importShopifyOrders(ctx.companyId, ctx.userId, { since, deductStock: fd.get("deductStock") === "on" });
    msg = `Shopify orders: ${r.added} new, ${r.updated} updated${r.failed ? `, ${r.failed} failed` : ""}.`;
  } catch (e) {
    msg = `Error: ${e instanceof Error ? e.message : String(e)}`;
  }
  redirect(`/settings?msg=${encodeURIComponent(msg)}`);
}

async function registerWebhooks() {
  "use server";
  const ctx = await requireRole("ADMIN");
  const base = process.env.APP_URL;
  let msg: string;
  if (!base) msg = "APP_URL is not set (.env).";
  else {
    try {
      msg = (await registerShopifyWebhooks(ctx.companyId, `${base.replace(/\/$/, "")}/api/webhooks/shopify`)).join(" · ");
    } catch (e) {
      msg = `Error: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  redirect(`/settings?msg=${encodeURIComponent(msg)}`);
}

async function newMcpToken() {
  "use server";
  const ctx = await requireRole("OWNER");
  await rotateMcpToken(ctx.companyId);
  await db.$transaction((tx) => logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "Integration", entityId: "MCP", action: "UPDATE", after: { rotated: true } }));
  redirect(`/settings?msg=${encodeURIComponent("New Claude key created. The old address no longer works.")}#ai`);
}

async function disableMcp() {
  "use server";
  const ctx = await requireRole("OWNER");
  await db.integration.updateMany({ where: { companyId: ctx.companyId, provider: "MCP" }, data: { active: false } });
  await db.$transaction((tx) => logAudit(tx, { companyId: ctx.companyId, profileId: ctx.userId, entity: "Integration", entityId: "MCP", action: "UPDATE", after: { active: false } }));
  redirect(`/settings?msg=${encodeURIComponent("Claude connection turned off.")}#ai`);
}

async function loadTest() {
  "use server";
  const ctx = await requireRole("OWNER");
  let msg: string;
  try {
    const r = await loadTestData(ctx.companyId, ctx.userId);
    msg = `Test data loaded: ${r.products} products, ${r.variants} variants, ${r.sales} sales.`;
  } catch (e) {
    msg = `Error: ${e instanceof Error ? e.message : String(e)}`;
  }
  redirect(`/settings?msg=${encodeURIComponent(msg)}#test-data`);
}

async function removeTest() {
  "use server";
  const ctx = await requireRole("OWNER");
  const r = await removeTestData(ctx.companyId);
  redirect(`/settings?msg=${encodeURIComponent(`Test data removed: ${r.sales} sales, ${r.products} products.`)}#test-data`);
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ msg?: string }> }) {
  const ctx = await getContext();
  const sp = await searchParams;
  const c = ctx.company;
  const s = t.settings;
  const [integ, members, events] = await Promise.all([
    db.integration.findUnique({ where: { companyId_provider: { companyId: ctx.companyId, provider: "SHOPIFY" } } }),
    db.membership.findMany({ where: { companyId: ctx.companyId }, include: { profile: true } }),
    db.webhookEvent.findMany({ where: { companyId: ctx.companyId, provider: "SHOPIFY" }, orderBy: { createdAt: "desc" }, take: 10 }),
  ]);
  const shopify = integ ? decryptJson<ShopifyConfig>(integ.configEncrypted) : null;
  const vippsInteg = await db.integration.findUnique({ where: { companyId_provider: { companyId: ctx.companyId, provider: "VIPPS" } } });
  const vipps = vippsInteg ? decryptJson<VippsConfig>(vippsInteg.configEncrypted) : null;
  const isOwner = hasRole(ctx, "OWNER");
  const isAdmin = hasRole(ctx, "ADMIN");
  const mcpInteg = isOwner ? await db.integration.findUnique({ where: { companyId_provider: { companyId: ctx.companyId, provider: "MCP" } } }) : null;
  const mcpToken = mcpInteg?.active ? decryptJson<{ token: string }>(mcpInteg.configEncrypted).token : null;
  const mcpUrl = mcpToken ? `${(process.env.APP_URL ?? "").replace(/\/$/, "")}/api/mcp/${mcpToken}` : null;
  const testLoaded = isOwner ? await hasTestData(ctx.companyId) : false;
  const webhookUrl = `${(process.env.APP_URL ?? "https://<uygulama-adresi>").replace(/\/$/, "")}/api/webhooks/shopify`;

  return (
    <div className="max-w-4xl space-y-6">
      <PageHeader title={s.title} />
      <Flash message={sp.msg} />

      <section className="space-y-2">
        <h2 className="font-semibold">{s.company}</h2>
        <form action={saveCompany} className="card grid gap-3 sm:grid-cols-3">
          <Field label={t.onboarding.name} name="name" defaultValue={c.name} />
          <Field label={t.onboarding.orgNr} name="orgNr" defaultValue={c.orgNr} />
          <Field label={s.mvaFrom} name="mvaRegisteredFrom" type="date" defaultValue={isoDate(c.mvaRegisteredFrom)} />
          <Field label={s.mvaRate} name="mvaRatePct" type="number" defaultValue={dv(c.mvaRatePct)} />
          <Field label={s.fx} name="defaultUsdNok" type="number" defaultValue={dv(c.defaultUsdNok)} />
          <Field label={s.lowStock} name="lowStockDefault" type="number" defaultValue={c.lowStockDefault} />
          <Field label={s.incomeTax} name="incomeTaxRatePct" type="number" defaultValue={dv(c.incomeTaxRatePct)} hint={s.incomeTaxHint} />
          {isOwner && (
            <div className="sm:col-span-3">
              <Submit className="btn">{t.common.save}</Submit>
            </div>
          )}
        </form>
      </section>

      {isOwner && (
        <section className="space-y-2" id="ai">
          <h2 className="font-semibold">
            Claude connection (MCP) {mcpUrl && <span className="badge bg-green-100 text-green-800">On</span>}
          </h2>
          <div className="card space-y-3">
            <p className="text-xs text-neutral-500">
              With this address Claude can read your profit, sales, stock, purchasing, VAT and customer stats. It can only read, never change anything. Treat the address like a password: don’t share it. If it leaks, create a new key.
            </p>
            {mcpUrl && (
              <>
                <label className="block">
                  <span className="label">MCP address</span>
                  <input className="input font-mono text-xs" readOnly value={mcpUrl} />
                </label>
                <p className="text-xs text-neutral-500">
                  claude.ai: Settings → Connectors → Add custom connector → paste this address. Claude Code:{" "}
                  <code className="rounded bg-neutral-100 px-1">claude mcp add --transport http ekip &lt;address&gt;</code>
                </p>
              </>
            )}
            <div className="flex gap-2">
              <form action={newMcpToken}>
                <Submit className="btn-secondary">{mcpUrl ? "Create new key" : "Turn on Claude connection"}</Submit>
              </form>
              {mcpUrl && (
                <form action={disableMcp}>
                  <Submit className="btn-secondary">Turn off</Submit>
                </form>
              )}
            </div>
          </div>
        </section>
      )}


      {isAdmin && (
        <section className="space-y-2">
          <h2 className="font-semibold">
            {s.shopify.title} {integ && <span className="badge bg-green-100 text-green-800">{s.shopify.connected}</span>}
          </h2>
          <form action={saveShopify} className="card grid gap-3 sm:grid-cols-2">
            <Field label={s.shopify.shop} name="shop" defaultValue={shopify?.shop} required />
            <Field label={s.shopify.apiVersion} name="apiVersion" defaultValue={shopify?.apiVersion ?? DEFAULT_API_VERSION} />
            <Field label={`${s.shopify.token} (shpat_…)`} name="accessToken" type="password" placeholder={shopify?.accessToken ? "••••••" : ""} hint={s.shopify.keepSecret} />
            <Field label="Client ID (Dev Dashboard app)" name="clientId" defaultValue={shopify?.clientId} />
            <Field label={s.shopify.secret} name="apiSecret" type="password" placeholder={shopify?.apiSecret ? "••••••" : ""} hint={s.shopify.keepSecret} />
            <div className="grid grid-cols-2 gap-3">
              <Field label={s.shopify.feePct} name="feePct" type="number" defaultValue={shopify?.feePct ?? ""} />
              <Field label={s.shopify.feeFixed} name="feeFixed" type="number" defaultValue={shopify?.feeFixed ?? ""} />
            </div>
            <div className="text-xs text-neutral-500 sm:col-span-2">
              {s.shopify.webhookUrl}: <code>{webhookUrl}</code>
            </div>
            <div className="sm:col-span-2">
              <Submit className="btn">{t.common.save}</Submit>
            </div>
          </form>
          {integ && (
            <div className="card flex flex-wrap items-center gap-3">
              <form action={syncProducts} className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="importMissing" /> {s.shopify.importMissing}
                </label>
                <Submit className="btn-secondary">{s.shopify.sync}</Submit>
              </form>
              <form action={registerWebhooks}>
                <Submit className="btn-secondary">Register webhooks</Submit>
              </form>
              <form action={importOrders} className="flex w-full flex-wrap items-center gap-3 border-t pt-3">
                <label className="flex items-center gap-2 text-sm">
                  Since <input className="input w-40" type="date" name="since" />
                </label>
                <label className="flex items-center gap-2 text-sm" title="Leave off if you counted stock after these orders">
                  <input type="checkbox" name="deductStock" /> Deduct from stock
                </label>
                <Submit className="btn-secondary">Import past orders</Submit>
                <span className="text-xs text-neutral-500">Empty date = all orders. Existing orders are updated, not duplicated.</span>
              </form>
              {integ.lastSyncAt && <span className="text-xs text-neutral-500">Last match: {integ.lastSyncAt.toLocaleString("nb-NO", { timeZone: "Europe/Oslo" })}</span>}
            </div>
          )}
          {events.length > 0 && (
            <TableWrap>
              <table className="table">
                <thead>
                  <tr>
                    <th>{t.common.date}</th>
                    <th>Topic</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((e) => (
                    <tr key={e.id}>
                      <td>{e.createdAt.toLocaleString("nb-NO", { timeZone: "Europe/Oslo" })}</td>
                      <td>{e.topic}</td>
                      <td className={e.error ? "text-red-700" : "text-green-700"}>{e.error ?? (e.processedAt ? "OK" : "…")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )}
        </section>
      )}

      {isAdmin && (
        <section className="space-y-2">
          <h2 className="font-semibold">
            Vipps MobilePay {vippsInteg && <span className="badge bg-green-100 text-green-800">{s.shopify.connected}</span>}
          </h2>
          <form action={saveVipps} className="card grid gap-3 sm:grid-cols-2">
            <p className="text-xs text-neutral-500 sm:col-span-2">
              Only needed with a Vipps online product (Payment Integration). With just a Vipps number, upload the settlement report under Sales → Vipps payments instead. Keys: portal.vippsmobilepay.com → For developers → API keys.
            </p>
            <Field label="Merchant Serial Number (MSN)" name="msn" defaultValue={vipps?.msn} required />
            <Field label="Vipps number (pop-up/QR, if any)" name="vippsNumber" defaultValue={vipps?.vippsNumber} />
            <Field label="client_id" name="clientId" defaultValue={vipps?.clientId} />
            <Field label="client_secret" name="clientSecret" type="password" placeholder={vipps?.clientSecret ? "••••••" : ""} hint={s.shopify.keepSecret} />
            <Field label="Ocp-Apim-Subscription-Key" name="subscriptionKey" type="password" placeholder={vipps?.subscriptionKey ? "••••••" : ""} hint={s.shopify.keepSecret} />
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="testMode" defaultChecked={vipps?.testMode} /> Test environment (apitest.vipps.no)
            </label>
            <div className="sm:col-span-2">
              <Submit className="btn">{t.common.save}</Submit>
            </div>
          </form>
        </section>
      )}

      {isOwner && (
        <section className="space-y-2" id="test-data">
          <h2 className="font-semibold">Test data</h2>
          <div className="card space-y-3 text-sm">
            <p className="text-neutral-600">
              Sample products, a received purchase, online orders in EUR and pop-up sales, to see how the app works with data.
              Everything is marked TEST and can be removed in one click; your real products and orders are not touched.
            </p>
            {testLoaded ? (
              <form action={removeTest}>
                <Submit className="btn-secondary">Remove test data</Submit>
              </form>
            ) : (
              <form action={loadTest}>
                <Submit className="btn">Load test data</Submit>
              </form>
            )}
          </div>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold">{s.members}</h2>
        <TableWrap>
          <table className="table">
            <tbody>
              {members.map((m) => (
                <tr key={m.id}>
                  <td>{m.profile.email}</td>
                  <td>{t.roles[m.role]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </section>
    </div>
  );
}
