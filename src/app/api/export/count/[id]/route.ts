import { NextResponse, type NextRequest } from "next/server";
import ExcelJS from "exceljs";
import { db } from "@/lib/db";
import { AuthError, requireOrgUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { audit } from "@/server/audit";
import { D } from "@/lib/money";

/** One stock count as Excel: every item grouped by category → brand, with system qty, counted, difference, and the notes. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireOrgUser("inventory.manage");
    const { id } = await params;
    const count = await db.stockCount.findFirst({
      where: { id, organizationId: user.organizationId },
      include: { items: { include: { variant: { include: { product: { include: { category: true } }, brand: true, unit: true, barcodes: true } } } } },
    });
    if (!count) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
    const canCost = can(user.role, "catalog.costs");
    const coll = new Intl.Collator("ar");
    const rows = count.items.slice().sort((a, b) => {
      const x = a.variant, y = b.variant;
      return x.product.category.sortOrder - y.product.category.sortOrder || coll.compare(x.product.category.nameAr, y.product.category.nameAr)
        || (x.brand ? 0 : 1) - (y.brand ? 0 : 1) || coll.compare(x.brand?.nameAr ?? "", y.brand?.nameAr ?? "")
        || coll.compare(x.product.nameAr, y.product.nameAr) || coll.compare(x.labelAr ?? "", y.labelAr ?? "");
    });

    const wb = new ExcelJS.Workbook();
    wb.creator = "24i POS";
    const ws = wb.addWorksheet("الجرد", { views: [{ rightToLeft: true, state: "frozen", ySplit: 1 }] });
    ws.columns = [
      { header: "SKU", key: "sku", width: 12 },
      { header: "القسم", key: "cat", width: 16 },
      { header: "الماركة", key: "brand", width: 14 },
      { header: "الصنف", key: "item", width: 38 },
      { header: "الوحدة", key: "unit", width: 8 },
      { header: "الباركود", key: "bc", width: 16 },
      { header: "المتوقع (وقت بدء الجرد)", key: "exp", width: 14 },
      { header: "بالسيستم هلّق", key: "cur", width: 12 },
      { header: "المعدود", key: "cnt", width: 10 },
      { header: "الفرق", key: "diff", width: 10 },
      { header: "السعر $", key: "price", width: 10 },
      ...(canCost ? [{ header: "الكلفة $", key: "cost", width: 10 }, { header: "قيمة الفرق $", key: "val", width: 12 }] : []),
    ];
    for (const i of rows) {
      const v = i.variant;
      const counted = i.countedQty === null ? null : D(i.countedQty);
      const diff = counted ? counted.minus(D(v.stockQty)) : null;
      ws.addRow({
        sku: v.sku, cat: v.product.category.nameAr, brand: v.brand?.nameAr ?? "",
        item: v.product.nameAr + (v.labelAr ? " – " + v.labelAr : ""), unit: v.unit.code,
        bc: v.barcodes.map((b) => b.code).join(" "),
        exp: Number(i.expectedQty), cur: Number(v.stockQty), cnt: counted ? counted.toNumber() : null, diff: diff ? diff.toNumber() : null,
        price: v.price === null ? null : Number(v.price),
        ...(canCost ? { cost: v.cost === null ? null : Number(v.cost), val: diff && v.cost !== null ? diff.mul(D(v.cost)).toDecimalPlaces(2).toNumber() : null } : {}),
      });
    }
    ws.getRow(1).eachCell((c) => {
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F6E56" } };
      c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    });
    ws.getColumn("bc").numFmt = "@";
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: ws.columnCount } };

    const n = wb.addWorksheet("ملاحظات", { views: [{ rightToLeft: true }] });
    n.getColumn(1).width = 100;
    n.addRow(["ملاحظات وأصناف مش بالسيستم"]).font = { bold: true, size: 13 };
    for (const line of (count.notes ?? "").split(/\r?\n/)) n.addRow([line]);

    await audit({ organizationId: user.organizationId, userId: user.id, action: "export.count", entity: "StockCount", entityId: count.id });
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="jard-${count.createdAt.toISOString().slice(0, 10)}.xlsx"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error(e);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}
