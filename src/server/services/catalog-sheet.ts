import "server-only";
import ExcelJS from "exceljs";
import { db, type Tx } from "@/lib/db";
import { D, Decimal, qty3, usdToLbp, type RoundingMode } from "@/lib/money";
import { BusinessError } from "../action";
import { addStock, lockVariants, removeStock } from "./inventory";
import { audit } from "../audit";

/**
 * The "fill-in sheet": an Excel workbook listing items (all, or only those missing something),
 * with empty yellow columns the owner fills in offline and uploads back.
 * Rows are matched by SKU. An empty cell means "leave as is".
 */

export type SheetScope = "missing" | "all";

// Column keys → header text. Parsing matches on any alias (case/space-insensitive),
// so the sheet keeps working if someone renames a header slightly or uploads the old CSV.
const HEADERS = {
  sku: { label: "SKU", aliases: ["sku", "رمز الصنف"] },
  item: { label: "الصنف / Item", aliases: [] },
  brand: { label: "الماركة / Brand", aliases: [] },
  category: { label: "القسم / Category", aliases: [] },
  mode: { label: "البيع / Sold by", aliases: [] },
  curPrice: { label: "السعر الحالي $", aliases: [] },
  curPriceLbp: { label: "السعر الحالي ل.ل", aliases: [] },
  curCost: { label: "الكلفة الحالية $", aliases: [] },
  curBarcode: { label: "الباركود الحالي", aliases: [] },
  curStock: { label: "المخزون الحالي", aliases: [] },
  missing: { label: "شو ناقص / Missing", aliases: [] },
  newPrice: { label: "✏️ سعر جديد $", aliases: ["سعر جديد $", "سعر جديد", "new price", "new price $", "price"] },
  newPriceLbp: { label: "✏️ سعر جديد ل.ل", aliases: ["سعر جديد ل.ل", "new price lbp", "price lbp", "price_lbp"] },
  newCost: { label: "✏️ كلفة جديدة $", aliases: ["كلفة جديدة $", "كلفة جديدة", "new cost", "cost"] },
  newBarcode: { label: "✏️ باركود جديد", aliases: ["باركود جديد", "new barcode", "barcode", "barcodes"] },
  newBrand: { label: "✏️ ماركة جديدة", aliases: ["ماركة جديدة", "الماركة الصحيحة", "new brand"] },
  counted: { label: "✏️ الكمية الموجودة (جرد)", aliases: ["الكمية الموجودة (جرد)", "الكمية الموجودة", "جرد", "counted", "counted qty", "stock count"] },
  // Accepted on upload only (columns of the older CSV export)
  wholesale: { label: "", aliases: ["wholesale_price"] },
  minStock: { label: "", aliases: ["min_stock"] },
  reorderQty: { label: "", aliases: ["reorder_qty"] },
  active: { label: "", aliases: ["active"] },
} as const;
type Key = keyof typeof HEADERS;

const SHEET_ORDER: Key[] = ["sku", "item", "brand", "category", "mode", "curPrice", "curPriceLbp", "curCost", "curBarcode", "curStock", "missing", "newPrice", "newPriceLbp", "newCost", "newBarcode", "newBrand", "counted"];
const EDITABLE: Key[] = ["newPrice", "newPriceLbp", "newCost", "newBarcode", "newBrand", "counted"];

const norm = (s: string) => s.replace(/[✏️️]/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

interface Pricing { rate: Decimal; increment: number; mode: RoundingMode }

async function pricing(orgId: string): Promise<Pricing> {
  const s = await db.storeSettings.findUnique({ where: { organizationId: orgId } });
  return { rate: D(s?.exchangeRate ?? 89500), increment: s?.lbpRounding ?? 5000, mode: (s?.lbpRoundingMode as RoundingMode) ?? "NEAREST" };
}

// ───────────────────────────── Export ─────────────────────────────

export async function buildCatalogSheet(orgId: string, scope: SheetScope, canCost: boolean, brandId?: string | null): Promise<{ buffer: Buffer; rows: number }> {
  const [vs, pr] = await Promise.all([
    db.productVariant.findMany({
      where: { organizationId: orgId, active: true, product: { active: true }, ...(brandId === undefined ? {} : { brandId }) },
      include: { product: { include: { category: true } }, brand: true, barcodes: true },
      orderBy: [{ product: { category: { sortOrder: "asc" } } }, { product: { nameAr: "asc" } }, { sku: "asc" }],
    }),
    pricing(orgId),
  ]);
  // Category → brand → item, so each brand's items sit together (no brand last)
  const coll = new Intl.Collator("ar");
  vs.sort((a, b) =>
    (a.product.category.sortOrder - b.product.category.sortOrder) ||
    coll.compare(a.product.category.nameAr, b.product.category.nameAr) ||
    (a.brand ? 0 : 1) - (b.brand ? 0 : 1) ||
    coll.compare(a.brand?.nameAr ?? "", b.brand?.nameAr ?? "") ||
    coll.compare(a.product.nameAr, b.product.nameAr) ||
    coll.compare(a.sku, b.sku));

  const wb = new ExcelJS.Workbook();
  wb.creator = "24i POS";
  const ws = wb.addWorksheet("الأصناف", { views: [{ rightToLeft: true, state: "frozen", xSplit: 2, ySplit: 1 }] });
  const order = canCost ? SHEET_ORDER : SHEET_ORDER.filter((k) => k !== "curCost" && k !== "newCost");
  ws.columns = order.map((k) => ({
    header: HEADERS[k].label,
    key: k,
    width: { sku: 12, item: 40, brand: 14, category: 16, mode: 9, missing: 30, curBarcode: 16, newBarcode: 18, newBrand: 16, counted: 16 }[k as string] ?? 13,
  }));

  let n = 0;
  for (const v of vs) {
    const sandwich = v.product.category.code === "SW" || v.product.categoryId === "cat_sw";
    const miss: string[] = [];
    if (v.price === null) miss.push("ما في سعر");
    else if (v.priceIsDefault) miss.push("سعر مبدئي");
    if (canCost && v.cost === null) miss.push("ما في كلفة");
    if (v.sellMode === "UNIT" && !sandwich && v.barcodes.length === 0) miss.push("ما في باركود");
    if (v.trackStock && !sandwich && D(v.stockQty).lte(0)) miss.push("ما في مخزون");
    if (scope === "missing" && miss.length === 0) continue;
    n++;
    const name = v.product.nameAr + (v.labelAr ? " – " + v.labelAr : "");
    ws.addRow({
      sku: v.sku,
      item: name,
      brand: v.brand?.nameAr ?? "",
      category: v.product.category.nameAr,
      mode: v.sellMode === "WEIGHT" ? "بالكيلو" : "بالحبة",
      curPrice: v.price === null ? null : Number(v.price),
      curPriceLbp: v.price === null ? null : usdToLbp(v.price, pr.rate, pr.increment, pr.mode).toNumber(),
      curCost: v.cost === null ? null : Number(v.cost),
      curBarcode: v.barcodes.map((b) => b.code).join(" "),
      curStock: Number(v.stockQty),
      missing: miss.join("، "),
    });
  }

  const head = ws.getRow(1);
  head.height = 30;
  head.eachCell((c, col) => {
    const k = order[col - 1];
    const edit = EDITABLE.includes(k);
    c.font = { bold: true, color: { argb: edit ? "FF000000" : "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: edit ? "FFFFD966" : "FF2F5597" } };
    c.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
  });
  for (let r = 2; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    order.forEach((k, i) => {
      const c = row.getCell(i + 1);
      if (EDITABLE.includes(k)) c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF2CC" } };
      else if (k !== "sku") c.font = { color: { argb: "FF595959" } };
      if (k === "curPriceLbp") c.numFmt = "#,##0";
      if (k === "newPriceLbp") c.numFmt = "#,##0";
      if (k === "curBarcode" || k === "newBarcode") c.numFmt = "@"; // keep long codes as text (no 6.22E+12)
    });
  }
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: order.length } };

  const help = wb.addWorksheet("طريقة الاستعمال", { views: [{ rightToLeft: true }] });
  help.getColumn(1).width = 110;
  [
    "كيف تعبّي هالملف",
    "",
    "1. عبّي بس العواميد الصفر (اللي عليها ✏️). العواميد الزرق للقراءة بس، ما تغيّرها.",
    "2. الخانة الفاضية = ما بيتغيّر شي. عبّي بس اللي بدك تغيّرو.",
    "3. سعر جديد: يا بالدولار يا بالليرة، مش الاتنين. إذا كتبت بالليرة، السيستم بيحوّلو عالدولار حسب سعر الصرف.",
    "4. باركود جديد: امسح الباركود بالـ scanner جوّا الخانة. إذا في أكتر من واحد، افصل بينهن بمسافة. الباركود القديم بيضل.",
    "5. ماركة جديدة: اكتب اسم الماركة الصحيحة للصنف. إذا الماركة مش موجودة، السيستم بيعملها. لتشيل الماركة اكتب: بلا",
    "6. الكمية الموجودة (جرد): اكتب شو في فعلياً بالمحل. السيستم بيعمل جرد وبيصحّح المخزون. للكيلو فيك تكتب كسور (مثلاً 2.5)، للحبة عدد صحيح.",
    "7. ما تمحي عامود الـ SKU ولا تغيّرو: هيك السيستم بيعرف أي صنف.",
    "8. بعد ما تخلص: الكتالوج ← المنتجات ← استيراد/تصدير ← ارفع الملف. رح تشوف شو رح يتغيّر قبل ما تأكّد.",
    "",
    `سعر الصرف وقت التصدير: ${pr.rate.toString()} ل.ل للدولار`,
  ].forEach((t, i) => {
    const c = help.getCell(i + 1, 1);
    c.value = t;
    c.alignment = { wrapText: true };
    if (i === 0) c.font = { bold: true, size: 14 };
  });

  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  return { buffer, rows: n };
}

// ───────────────────────────── Import ─────────────────────────────

type Cell = string | number | null;
export interface SheetRow { line: number; cells: Partial<Record<Key, Cell>> }

function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function cellValue(v: ExcelJS.CellValue): Cell {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return v;
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "1" : "0";
  if (v instanceof Date) return null;
  if (typeof v === "object") {
    if ("result" in v) return cellValue(v.result as ExcelJS.CellValue); // formula
    if ("richText" in v) return v.richText.map((t) => t.text).join("");
    if ("text" in v) return String(v.text); // hyperlink
  }
  return null;
}

export async function readSheet(file: File): Promise<SheetRow[]> {
  let grid: Cell[][];
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".csv") || file.type === "text/csv") {
    grid = parseCsv(await file.text());
  } else if (lower.endsWith(".xlsx")) {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(Buffer.from(await file.arrayBuffer()) as unknown as ArrayBuffer);
    } catch {
      throw new BusinessError("INVALID_FILE");
    }
    // The first sheet that has an SKU header
    const ws = wb.worksheets.find((w) => {
      const r = w.getRow(1).values as ExcelJS.CellValue[];
      return Array.isArray(r) && r.some((x) => typeof cellValue(x) === "string" && (HEADERS.sku.aliases as readonly string[]).includes(norm(String(cellValue(x)))));
    });
    if (!ws) throw new BusinessError("SHEET_NO_SKU");
    grid = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const vals: Cell[] = [];
      for (let c = 1; c <= ws.columnCount; c++) vals.push(cellValue(row.getCell(c).value));
      grid[n - 1] = vals;
    });
  } else {
    throw new BusinessError("INVALID_FILE");
  }
  if (grid.length < 2) throw new BusinessError("INVALID_FILE");

  const header = (grid[0] ?? []).map((h) => norm(String(h ?? "")));
  const colOf: Partial<Record<Key, number>> = {};
  for (const k of Object.keys(HEADERS) as Key[]) {
    const names = [norm(HEADERS[k].label), ...HEADERS[k].aliases.map(norm)].filter(Boolean);
    const i = header.findIndex((h) => names.includes(h));
    if (i >= 0) colOf[k] = i;
  }
  if (colOf.sku === undefined) throw new BusinessError("SHEET_NO_SKU");

  const out: SheetRow[] = [];
  for (let r = 1; r < grid.length; r++) {
    const row = grid[r];
    if (!row) continue;
    const cells: Partial<Record<Key, Cell>> = {};
    for (const [k, i] of Object.entries(colOf) as [Key, number][]) {
      const v = row[i];
      cells[k] = typeof v === "string" ? (v.trim() === "" ? null : v.trim()) : v ?? null;
    }
    if (cells.sku === null || cells.sku === undefined) continue;
    out.push({ line: r + 1, cells });
  }
  return out;
}

export interface PlannedChange {
  line: number;
  sku: string;
  name: string;
  variantId: string;
  price?: { from: string | null; to: string };
  cost?: { from: string | null; to: string };
  wholesale?: { from: string | null; to: string | null };
  minStock?: string | null;
  reorderQty?: string | null;
  active?: boolean;
  barcodes?: string[];
  count?: { from: string; to: string };
  brand?: { from: string | null; to: string | null };
}
export interface SheetIssue { line: number; sku: string; message: string; level: "error" | "warn" }
export interface SheetPlan { changes: PlannedChange[]; issues: SheetIssue[]; rows: number }

/** Parse a number typed in Excel or a CSV ("1,250,000", " 2.5 ", 2.4999999). Returns undefined when not a number. */
function toNum(v: Cell | undefined): Decimal | null | undefined {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return Number.isFinite(v) ? D(v) : undefined;
  const t = v.replace(/[,\s$]/g, "").replace(/ل\.?ل\.?$/, "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
  if (t === "") return null;
  return /^\d+(\.\d+)?$/.test(t) ? D(t) : undefined;
}

export async function planSheet(orgId: string, rows: SheetRow[], perms: { canCost: boolean; canStock: boolean }): Promise<SheetPlan> {
  const pr = await pricing(orgId);
  const skus = [...new Set(rows.map((r) => String(r.cells.sku).trim()))];
  const vs = await db.productVariant.findMany({
    where: { organizationId: orgId, sku: { in: skus } },
    include: { product: true, unit: true, barcodes: true, brand: true },
  });
  const bySku = new Map(vs.map((v) => [v.sku, v]));

  // Codes typed anywhere in the sheet, to catch a barcode already owned by another item
  const typed = new Set<string>();
  for (const r of rows) for (const c of splitCodes(r.cells.newBarcode)) typed.add(c);
  const owners = typed.size
    ? await db.barcode.findMany({ where: { organizationId: orgId, code: { in: [...typed] } }, include: { variant: { include: { product: true } } } })
    : [];
  const ownerOf = new Map(owners.map((b) => [b.code, b]));
  const claimed = new Map<string, string>(); // code → sku in this sheet

  const changes: PlannedChange[] = [];
  const issues: SheetIssue[] = [];
  for (const r of rows) {
    const sku = String(r.cells.sku).trim();
    const v = bySku.get(sku);
    const issue = (message: string, level: "error" | "warn" = "error") => issues.push({ line: r.line, sku, message, level });
    if (!v) { issue("SKU مش موجود بالسيستم"); continue; }
    const ch: PlannedChange = { line: r.line, sku, name: v.product.nameAr + (v.labelAr ? " – " + v.labelAr : ""), variantId: v.id };

    // Price: USD wins; LBP is converted (rounded down to 4 dp so the LBP shown never exceeds what was typed)
    const usd = toNum(r.cells.newPrice);
    const lbp = toNum(r.cells.newPriceLbp);
    if (usd === undefined) issue("السعر بالدولار مش رقم");
    else if (lbp === undefined) issue("السعر بالليرة مش رقم");
    else {
      let to: Decimal | null = null;
      if (usd !== null && lbp !== null) issue("كتبت سعر بالدولار وسعر بالليرة: اعتمدت الدولار", "warn");
      if (usd !== null) to = usd.toDecimalPlaces(4);
      else if (lbp !== null) {
        if (lbp.lt(1000)) issue("السعر بالليرة صغير كتير: يمكن قصدك دولار؟");
        else to = lbp.div(pr.rate).toDecimalPlaces(4, Decimal.ROUND_FLOOR);
      }
      if (to !== null) {
        if (to.lte(0)) issue("السعر لازم يكون أكبر من صفر");
        else if (v.price === null || !D(v.price).eq(to) || v.priceIsDefault) ch.price = { from: v.price?.toString() ?? null, to: to.toString() };
      }
    }

    const cost = toNum(r.cells.newCost);
    if (cost === undefined) issue("الكلفة مش رقم");
    else if (cost !== null) {
      if (!perms.canCost) issue("ما عندك صلاحية تغيّر الكلفة");
      else if (v.cost === null || !D(v.cost).eq(cost.toDecimalPlaces(4))) ch.cost = { from: v.cost?.toString() ?? null, to: cost.toDecimalPlaces(4).toString() };
    }
    const effPrice = ch.price ? D(ch.price.to) : v.price !== null ? D(v.price) : null;
    const effCost = ch.cost ? D(ch.cost.to) : v.cost !== null ? D(v.cost) : null;
    if ((ch.price || ch.cost) && effPrice && effCost && effPrice.lt(effCost)) issue(`انتبه: سعر المبيع (${effPrice}) أقل من الكلفة (${effCost})`, "warn");

    for (const [key, field] of [["wholesale", "wholesale"], ["minStock", "minStock"], ["reorderQty", "reorderQty"]] as const) {
      if (!(key in r.cells)) continue;
      const n = toNum(r.cells[key]);
      if (n === undefined) { issue(`${key} مش رقم`); continue; }
      if (n === null) continue;
      if (field === "wholesale") ch.wholesale = { from: v.wholesalePrice?.toString() ?? null, to: n.toString() };
      else ch[field] = n.toString();
    }
    if (r.cells.active !== null && r.cells.active !== undefined) {
      const a = !["0", "false", "no", "لا"].includes(String(r.cells.active).trim().toLowerCase());
      if (a !== v.active) ch.active = a;
    }

    const codes = splitCodes(r.cells.newBarcode);
    const add: string[] = [];
    for (const code of codes) {
      if (!/^[0-9A-Za-z\-.]{3,64}$/.test(code)) { issue(`باركود غلط: ${code}`); continue; }
      const own = ownerOf.get(code);
      if (own && own.variantId !== v.id) { issue(`الباركود ${code} مستعمل لصنف تاني: ${own.variant.product.nameAr} (${own.variant.sku})`); continue; }
      const other = claimed.get(code);
      if (other && other !== sku) { issue(`الباركود ${code} مكتوب لصنفين بالملف (${other} و ${sku})`); continue; }
      claimed.set(code, sku);
      if (!own && !add.includes(code)) add.push(code);
    }
    if (add.length) ch.barcodes = add;

    const counted = toNum(r.cells.counted);
    if (counted === undefined) issue("الكمية الموجودة مش رقم");
    else if (counted !== null) {
      if (!perms.canStock) issue("ما عندك صلاحية تعمل جرد");
      else if (!v.trackStock) issue("هيدا الصنف ما بينحسب مخزونو");
      else if (!v.unit.allowsDecimal && !counted.isInteger()) issue("هيدا الصنف بالحبة: الكمية لازم تكون عدد صحيح");
      else if (!D(v.stockQty).eq(qty3(counted))) ch.count = { from: v.stockQty.toString(), to: qty3(counted).toString() };
    }

    if (r.cells.newBrand !== null && r.cells.newBrand !== undefined) {
      const name = String(r.cells.newBrand).replace(/\s+/g, " ").trim();
      const clear = ["بلا", "بلا ماركة", "-", "none"].includes(name.toLowerCase());
      if (name.length > 60) issue("اسم الماركة طويل كتير");
      else if (clear) { if (v.brand) ch.brand = { from: v.brand.nameAr, to: null }; }
      else if (!v.brand || ![v.brand.nameAr, v.brand.nameEn].some((x) => x.trim().toLowerCase() === name.toLowerCase())) ch.brand = { from: v.brand?.nameAr ?? null, to: name };
    }

    if (ch.brand || ch.price || ch.cost || ch.wholesale || ch.minStock !== undefined || ch.reorderQty !== undefined || ch.active !== undefined || ch.barcodes || ch.count) changes.push(ch);
  }
  return { changes, issues, rows: rows.length };
}

function splitCodes(v: Cell | undefined): string[] {
  if (v === null || v === undefined) return [];
  // Excel turns long numeric codes into numbers; keep all digits
  const s = typeof v === "number" ? BigInt(Math.round(v)).toString() : v;
  return s.split(/[\s,،;|]+/).map((x) => x.trim()).filter(Boolean);
}

export async function applySheetPlan(orgId: string, userId: string, plan: SheetPlan) {
  const counts = { prices: 0, costs: 0, barcodes: 0, counts: 0, brands: 0, newBrands: 0, other: 0 };
  await db.$transaction(async (tx: Tx) => {
    // Brand names typed in the sheet → brand ids (creating missing brands once)
    const allBrands = await tx.brand.findMany({ where: { organizationId: orgId } });
    const brandKey = (x: string) => x.replace(/\s+/g, " ").trim().toLowerCase();
    const brandId = new Map<string, string>();
    for (const b of allBrands) { brandId.set(brandKey(b.nameEn), b.id); brandId.set(brandKey(b.nameAr), b.id); }
    const resolveBrand = async (name: string) => {
      const k = brandKey(name);
      let id = brandId.get(k);
      if (!id) {
        id = (await tx.brand.create({ data: { organizationId: orgId, nameAr: name.trim(), nameEn: name.trim() } })).id;
        brandId.set(k, id);
        counts.newBrands++;
      }
      return id;
    };
    const ids = plan.changes.filter((c) => c.count).map((c) => c.variantId);
    const locked = ids.length ? await lockVariants(tx, orgId, ids) : new Map();
    for (const c of plan.changes) {
      const data: Record<string, unknown> = {};
      const hist = (field: string, from: string | null, to: string | null) =>
        tx.priceHistory.create({ data: { organizationId: orgId, variantId: c.variantId, field, oldValue: from, newValue: to, userId } });
      if (c.price) { data.price = c.price.to; data.priceIsDefault = false; await hist("price", c.price.from, c.price.to); counts.prices++; }
      if (c.cost) { data.cost = c.cost.to; await hist("cost", c.cost.from, c.cost.to); counts.costs++; }
      if (c.wholesale) { data.wholesalePrice = c.wholesale.to; await hist("wholesalePrice", c.wholesale.from, c.wholesale.to); counts.other++; }
      if (c.minStock !== undefined) { data.minStock = c.minStock; counts.other++; }
      if (c.reorderQty !== undefined) { data.reorderQty = c.reorderQty; counts.other++; }
      if (c.active !== undefined) { data.active = c.active; counts.other++; }
      if (c.brand) {
        const id = c.brand.to ? await resolveBrand(c.brand.to) : null;
        data.brandId = id;
        if (id) {
          const v = await tx.productVariant.findUniqueOrThrow({ where: { id: c.variantId }, select: { productId: true } });
          const link = await tx.productBrand.findUnique({ where: { productId_brandId: { productId: v.productId, brandId: id } } });
          if (!link) await tx.productBrand.create({ data: { organizationId: orgId, productId: v.productId, brandId: id } });
        }
        counts.brands++;
      }
      if (Object.keys(data).length) await tx.productVariant.update({ where: { id: c.variantId, organizationId: orgId }, data });
      for (const code of c.barcodes ?? []) {
        await tx.barcode.create({ data: { organizationId: orgId, variantId: c.variantId, code } });
        counts.barcodes++;
      }
      if (c.count) {
        const current = locked.get(c.variantId)!;
        const delta = D(c.count.to).minus(current.stockQty);
        const base = { organizationId: orgId, variantId: c.variantId, reason: "Stock count (sheet) / جرد من الملف", refType: "ADJUSTMENT", userId, current };
        if (delta.gt(0)) {
          const v = await tx.productVariant.findUnique({ where: { id: c.variantId }, select: { cost: true } });
          await addStock(tx, { ...base, type: "COUNT", quantity: delta, unitCost: v?.cost?.toString() ?? "0", source: "ADJUSTMENT" });
        } else if (delta.lt(0)) {
          await removeStock(tx, { ...base, type: "COUNT", quantity: delta.neg(), allowNegative: true });
        }
        counts.counts++;
      }
    }
    await audit({ organizationId: orgId, userId, action: "catalog.sheet_import", details: { ...counts, rows: plan.rows, issues: plan.issues.length } }, tx);
  }, { timeout: 120_000 });
  return counts;
}
