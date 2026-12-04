import { tierNames } from "@/lib/manager/campaign";
import writeXlsxFile, { type Cell, type SheetData } from "write-excel-file/node";
import { requireManager } from "@/lib/auth/server";
import { HttpProblem, problem } from "@/lib/auth/http";
import { getLedger } from "@/lib/manager/server";
import { cardStates, displayDate, displayTime } from "@/lib/manager/presentation";
import { issueKindLabel, ledgerFilters, type LedgerRow } from "@/lib/manager/report";

const maxRows = 25_000;
const batchSize = 1000;

const columns = [
  "رقم البطاقة", "الحملة", "الحالة", "رقم فاتورة الإصدار", "مبلغ فاتورة الإصدار (د.أ)", "موظف الإصدار",
  "وقت الإصدار (عمّان)", "الجائزة", "رقم فاتورة الاستبدال", "موظف الاستبدال", "وقت الاستبدال (عمّان)",
  "صافي فاتورة الاستبدال (د.أ)", "المبلغ المؤهل (د.أ)", "الخصم الفعلي (د.أ)", "نوع الإصدار", "وقت الشراء (عمّان)", "فئة البطاقة", "تاريخ الشراء (عمّان)",
];

function amount(fils: number | null): Cell {
  return fils === null ? null : { value: fils / 1000, type: Number, format: "0.000" };
}

function cells(row: LedgerRow): Cell[] {
  return [
    row.id, row.campaign_name, row.original_status === "cancelled" ? "ملغاة" : cardStates[row.status],
    row.issue_receipt, amount(row.issue_amount_fils), row.issuer, displayTime(row.issued_at), row.prize_name,
    row.redeem_receipt, row.redeemer, row.redeemed_at ? displayTime(row.redeemed_at) : null,
    amount(row.purchase_net_fils), amount(row.eligible_amount_fils), amount(row.applied_amount_fils),
    issueKindLabel(row.issue_kind), row.purchased_at ? displayTime(row.purchased_at) : null,
    row.tier ? tierNames[row.tier] : null, row.purchased_on ? displayDate(row.purchased_on) : null,
  ];
}

export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  try {
    const { client } = await requireManager();
    const params = new URL(request.url).searchParams;
    const filters = ledgerFilters(params);
    const asOf = params.get("asOf") ?? undefined;
    if (asOf && (!/^\d{4}-\d{2}-\d{2}T/.test(asOf) || !Number.isFinite(Date.parse(asOf)) || Date.parse(asOf) > Date.now())) {
      problem(400, "invalid_date_range");
    }
    if (!filters.valid) problem(400, "invalid_date_range");
    const first = await getLedger(client, filters, 0, batchSize, asOf);
    if (first.count > maxRows) problem(413, "export_too_large");
    const data: SheetData = [
      columns.map(value => ({ value, fontWeight: "bold", backgroundColor: "#F6E2E9" })),
      ...first.rows.map(cells),
    ];
    for (let offset = batchSize; offset < first.count; offset += batchSize) {
      const result = await getLedger(client, filters, offset, batchSize, first.asOf);
      data.push(...result.rows.map(cells));
    }
    const file = await writeXlsxFile(data, {
      rightToLeft: true, stickyRowsCount: 1, sheet: filters.mode === "issues" ? "المنح" : "الاستبدال",
      columns: columns.map((_, index) => ({ width: index === 0 ? 40 : 26 })),
    }).toBuffer();
    return new Response(new Uint8Array(file), {
      headers: {
        ...headers, "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="scratch-${filters.mode}-${filters.from}-${filters.to}.xlsx"`,
      },
    });
  } catch (error) {
    return Response.json({ error: error instanceof HttpProblem ? error.code : "export_failed" }, {
      status: error instanceof HttpProblem ? error.status : 500, headers,
    });
  }
}
