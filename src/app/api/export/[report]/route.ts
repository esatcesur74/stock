import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";
import { toNum } from "@/lib/money";
import { margin, salesAnalytics, stockValuation } from "@/modules/dashboard/queries";

type Cell = string | number | null;
interface Sheet {
  name: string;
  columns: string[];
  rows: Cell[][];
}

async function build(report: string, companyId: string, sp: URLSearchParams): Promise<Sheet[]> {
  const year = sp.get("year") && sp.get("year") !== "all" ? Number(sp.get("year")) : undefined;
  const dropId = sp.get("drop") || undefined;

  if (report === "drops") {
    const a = await salesAnalytics(companyId, { year, dropId });
    const head = ["Net revenue", "Cost", "Shipping paid", "Shipping charged (net)", "Payment fees", "Profit", "Margin %", "Units"];
    const row = (t: Parameters<typeof margin>[0]): Cell[] => [
      toNum(t.revenue), toNum(t.cost), toNum(t.shippingPaid), toNum(t.shippingCharged), toNum(t.fees), toNum(t.profit), toNum(margin(t)), t.units,
    ];
    return [
      { name: "Drop", columns: ["Drop", ...head], rows: a.byDrop.map((r) => [r.name, ...row(r)]) },
      { name: "Monthly", columns: ["Month", ...head], rows: a.byMonth.map((r) => [r.month, ...row(r)]) },
      { name: "Yearly", columns: ["Year", ...head], rows: a.byYear.map((r) => [r.year, ...row(r)]) },
      {
        name: "Best sellers",
        columns: ["SKU", "Product", "Units", "Net revenue", "Profit"],
        rows: a.bestSellers.map((b) => [b.sku, b.name, b.units, toNum(b.revenue), toNum(b.profit)]),
      },
    ];
  }

  if (report === "stock") {
    const s = await stockValuation(companyId, dropId);
    return [
      {
        name: "Stok",
        columns: ["SKU", "Product", "Color", "Size", "Drop", "Stock", "Unit cost", "Cost source", "Stock value"],
        rows: s.rows.map((r) => [
          r.v.sku, r.v.product.name, r.v.color, r.v.size, r.v.product.drop?.name ?? null, r.v.stockQty, toNum(r.unitCost),
          r.source === "ACTUAL" ? "Actual" : r.source === "ESTIMATE" ? "Estimate" : "-", toNum(r.value),
        ]),
      },
    ];
  }

  if (report === "sales") {
    const sales = await db.sale.findMany({ where: { companyId }, orderBy: { soldAt: "desc" } });
    return [
      {
        name: "Sales",
        columns: ["Date", "Order", "Channel", "Status", "VAT applies", "Gross", "Net revenue", "VAT", "Cost", "Payment fee", "Shipping charged", "Shipping paid", "Profit", "Margin %"],
        rows: sales.map((s) => [
          s.soldAt.toISOString().slice(0, 10), s.orderNumber, s.channel, s.status, s.mvaApplicable ? "Yes" : "No",
          toNum(s.grossTotalNok), toNum(s.netRevenueNok), toNum(s.mvaNok), toNum(s.costTotalNok), toNum(s.paymentFeeNok),
          toNum(s.shippingChargedNok), toNum(s.shippingPaidNok), toNum(s.profitNok), toNum(s.marginPct),
        ]),
      },
    ];
  }
  throw new Error("Bilinmeyen rapor");
}

function toCsv(sheet: Sheet) {
  // Norveç Excel'i için: ; ayırıcı, ondalık virgül, UTF-8 BOM
  const esc = (v: Cell) => {
    if (v === null || v === undefined) return "";
    const s = typeof v === "number" ? String(v).replace(".", ",") : v;
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return "﻿" + [sheet.columns, ...sheet.rows].map((r) => r.map(esc).join(";")).join("\r\n");
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ report: string }> }) {
  const { report } = await ctx.params;
  const app = await getContext();
  const sp = req.nextUrl.searchParams;
  const format = sp.get("format") === "csv" ? "csv" : "xlsx";
  let sheets: Sheet[];
  try {
    sheets = await build(report, app.companyId, sp);
  } catch {
    return NextResponse.json({ error: "unknown report" }, { status: 404 });
  }
  const stamp = new Date().toISOString().slice(0, 10);

  if (format === "csv") {
    return new NextResponse(toCsv(sheets[0]), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="ekip-${report}-${stamp}.csv"` },
    });
  }

  const wb = new ExcelJS.Workbook();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name);
    ws.addRow(s.columns).font = { bold: true };
    s.rows.forEach((r) => ws.addRow(r));
    ws.columns.forEach((c) => (c.width = 16));
  }
  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="ekip-${report}-${stamp}.xlsx"`,
    },
  });
}
