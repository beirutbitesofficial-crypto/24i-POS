"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { Search, ExternalLink, AlertTriangle, Download, Pencil, Plus, EyeOff, Eye, X, ScanBarcode, Minus, Barcode } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useI18n } from "@/lib/i18n/client";
import { quickEditVariant, sheetEditItem, sheetAddItem } from "@/server/actions/catalog";
import { quickStock } from "@/server/actions/inventory";
import { cn } from "@/lib/utils";

export type SheetItem = {
  id: string; productId: string; sku: string; name: string; label: string; category: string;
  brandId: string | null; brand: string | null; unit: string;
  barcode: string; price: string; cost: string; stock: string; isDefault: boolean;
  nameAr: string; labelAr: string; categoryId: string; unitId: string; active: boolean;
};
export type Opt = { id: string; name: string };
export type SheetOptions = { brands: Opt[]; categories: Opt[]; units: Opt[] };

type Field = "barcode" | "cost" | "price" | "stock";
type CellState = "saving" | "saved" | "error";
const ALL = "__all";
const NONE = "__none";
const KEY = "24i.brandSheet.brand";
const MONEY = /^\d+(\.\d{1,4})?$/;

function fmtQty(s: string) {
  const n = Number(s);
  return Number.isFinite(n) ? String(Math.round(n * 1000) / 1000) : s;
}

export function BrandSheet({ items, canCost, canStock, locale, options }: { items: SheetItem[]; canCost: boolean; canStock: boolean; locale: string; options: SheetOptions }) {
  const { t, te } = useI18n();
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [newCode, setNewCode] = useState("");
  const coll = useMemo(() => new Intl.Collator(locale === "ar" ? "ar" : "en"), [locale]);
  const [rows, setRows] = useState(items);
  const [brand, setBrand] = useState<string>(ALL);
  const [q, setQ] = useState("");
  const [missing, setMissing] = useState(false);
  const [cells, setCells] = useState<Record<string, CellState>>({});
  const tableRef = useRef<HTMLTableElement>(null);

  useEffect(() => setRows(items), [items]);
  useEffect(() => {
    try { const b = localStorage.getItem(KEY); if (b) setBrand(b); } catch { /* storage unavailable */ }
  }, []);
  const pick = (b: string) => {
    setBrand(b);
    try { localStorage.setItem(KEY, b); } catch { /* storage unavailable */ }
  };

  // Brand chips: name, item count, how many still have no price
  const brands = useMemo(() => {
    const m = new Map<string, { id: string; name: string; n: number; noPrice: number }>();
    for (const r of rows) {
      if (r.active === hidden) continue;
      const id = r.brandId ?? NONE;
      const e = m.get(id) ?? { id, name: r.brand ?? t("pos.noBrand"), n: 0, noPrice: 0 };
      e.n++;
      if (!r.price) e.noPrice++;
      m.set(id, e);
    }
    return [...m.values()].sort((a, b) => (a.id === NONE ? 1 : 0) - (b.id === NONE ? 1 : 0) || coll.compare(a.name, b.name));
  }, [rows, coll, t, hidden]);
  const activeBrand = brand === ALL || brands.some((b) => b.id === brand) ? brand : ALL;

  const visible = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows
      .filter((r) => r.active !== hidden)
      .filter((r) => activeBrand === ALL || (r.brandId ?? NONE) === activeBrand)
      .filter((r) => !missing || !r.price)
      .filter((r) => !s || `${r.name} ${r.label} ${r.sku} ${r.barcode} ${r.brand ?? ""} ${r.category}`.toLowerCase().includes(s))
      .sort((a, b) =>
        (a.brand ? 0 : 1) - (b.brand ? 0 : 1) || coll.compare(a.brand ?? "", b.brand ?? "") ||
        coll.compare(a.category, b.category) || coll.compare(a.name, b.name) || coll.compare(a.label, b.label));
  }, [rows, activeBrand, missing, q, coll, hidden]);

  const setVal = (id: string, f: Field, v: string, saved = false) =>
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, [f]: v, ...(saved && f === "price" ? { isDefault: false } : {}) } : r)));

  const save = async (r: SheetItem, f: Field, raw: string) => {
    const v = raw.trim();
    const orig = items.find((x) => x.id === r.id)?.[f] ?? "";
    const key = `${r.id}:${f}`;
    if (f === "stock") {
      if (!v || !/^\d+(\.\d{1,3})?$/.test(v)) { setCells((c) => ({ ...c, [key]: "error" })); toast.error(t("cat.badNumber")); return; }
      if (Number(v) === Number(orig)) return;
      setCells((c) => ({ ...c, [key]: "saving" }));
      const res = await quickStock({ variantId: r.id, mode: "SET", quantity: v, reason: "COUNT" });
      if (res.ok) {
        const bal = res.data.balance;
        items.forEach((x) => { if (x.id === r.id) x.stock = bal; });
        setVal(r.id, "stock", bal);
        setCells((c) => ({ ...c, [key]: "saved" }));
      } else {
        setCells((c) => ({ ...c, [key]: "error" }));
        toast.error(te(res.error));
      }
      return;
    }
    if (f !== "barcode" && v && !MONEY.test(v)) {
      setCells((c) => ({ ...c, [key]: "error" }));
      toast.error(t("cat.badNumber"));
      return;
    }
    if (v === orig && cells[key] !== "error") return;
    setCells((c) => ({ ...c, [key]: "saving" }));
    const res = await quickEditVariant({ id: r.id, [f]: f === "barcode" ? v : v || null });
    if (res.ok) {
      items.forEach((x) => { if (x.id === r.id) x[f] = v; }); // new baseline for "changed?"
      setVal(r.id, f, v, true);
      setCells((c) => ({ ...c, [key]: "saved" }));
    } else {
      setCells((c) => ({ ...c, [key]: "error" }));
      toast.error(te(res.error));
    }
  };

  // Enter = next row, same column (like a spreadsheet)
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" && e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const col = e.currentTarget.dataset.col;
    const all = Array.from(tableRef.current?.querySelectorAll<HTMLInputElement>(`input[data-col="${col}"]`) ?? []);
    const i = all.indexOf(e.currentTarget);
    const next = all[e.key === "ArrowUp" ? i - 1 : i + 1];
    if (next) { next.focus(); next.select(); } else e.currentTarget.blur();
  };

  const cell = (r: SheetItem, f: Field, cls: string) => {
    const st = cells[`${r.id}:${f}`];
    return (
      <input
        data-col={f}
        inputMode={f === "barcode" ? "numeric" : "decimal"}
        dir="ltr"
        value={f === "stock" && !st ? fmtQty(r.stock) : r[f]}
        onChange={(e) => { setVal(r.id, f, e.target.value); if (st) setCells((c) => { const n = { ...c }; delete n[`${r.id}:${f}`]; return n; }); }}
        onBlur={(e) => save(r, f, e.target.value)}
        onKeyDown={onKey}
        onFocus={(e) => e.target.select()}
        placeholder={f === "price" ? t("cat.noPrice") : "—"}
        className={cn(
          "num h-9 w-full rounded-md border bg-transparent px-2 text-sm outline-none transition focus:border-gold-500 focus:bg-ivory-50 focus:ring-2 focus:ring-gold-500/20",
          st === "saved" ? "border-success/50 bg-success-soft" : st === "error" ? "border-danger bg-danger-soft" : st === "saving" ? "border-gold-300 opacity-70" : "border-transparent hover:border-ivory-300",
          f === "price" && !r.price && !st && "border-warn/40 bg-warn-soft placeholder:text-warn",
          cls,
        )}
      />
    );
  };

  const chip = "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-sm transition";
  const on = "border-ink-900 bg-ink-900 text-white";
  const off = "border-ivory-300 bg-ivory-50 hover:bg-ivory-200";
  const shown = rows.filter((r) => r.active !== hidden);
  const totalNoPrice = shown.filter((r) => !r.price).length;
  const hiddenCount = rows.filter((r) => !r.active).length;
  const cols = canCost ? 8 : 6;
  // No categories in this screen: a new item takes the category most used by its brand
  const catFor = (b: string) => {
    const n = new Map<string, number>();
    for (const r of rows) if (b === ALL || (r.brandId ?? NONE) === b) n.set(r.categoryId, (n.get(r.categoryId) ?? 0) + 1);
    return [...n.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? options.categories[0]?.id ?? "";
  };
  const done = () => { setEditing(null); setAdding(false); router.refresh(); };
  const exportHref = `/api/export/sheet?scope=all${activeBrand !== ALL ? `&brand=${encodeURIComponent(activeBrand)}` : ""}`;
  let lastBrand: string | null | undefined;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => pick(ALL)} className={cn(chip, activeBrand === ALL ? on : off)}>
          {t("pos.allBrands")} <span className="num text-xs opacity-70">{shown.length}</span>
        </button>
        {brands.map((b) => (
          <button key={b.id} type="button" onClick={() => pick(b.id)} className={cn(chip, activeBrand === b.id ? on : off)}>
            {b.name}
            <span className="num text-xs opacity-70">{b.n}</span>
            {b.noPrice > 0 && <span className="num rounded-full bg-warn px-1.5 text-[10px] font-semibold text-white" title={t("cat.noPrice")}>{b.noPrice}</span>}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative sm:w-80">
          <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("cat.searchProducts")} className="ps-9" />
        </div>
        <button type="button" onClick={() => setMissing((m) => !m)} className={cn(chip, missing ? "border-warn bg-warn text-white" : "border-warn/40 bg-warn-soft text-warn")}>
          <AlertTriangle className="size-3.5" />{t("cat.noPrice")} <span className="num text-xs">{totalNoPrice}</span>
        </button>
        <button type="button" onClick={() => { setAdding((a) => !a); setEditing(null); }} className={cn(chip, "border-gold-500 bg-gold-500 text-white sm:ms-auto")}>
          <Plus className="size-4" />{t("cat.addItem")}
        </button>
        <button type="button" onClick={() => { setHidden((h) => !h); setEditing(null); }} className={cn(chip, hidden ? on : off)}>
          <EyeOff className="size-3.5" />{t("cat.hiddenItems")} <span className="num text-xs opacity-70">{hiddenCount}</span>
        </button>
        <Link prefetch={false} href={`/catalog/labels${activeBrand !== ALL ? `?brand=${encodeURIComponent(activeBrand)}` : ""}`} className={cn(chip, off)}><Barcode className="size-4" />{t("cat.labelsThis")}</Link>
        <a href={exportHref} className={cn(chip, off)}><Download className="size-4" />{t("cat.exportThis")}</a>
      </div>

      <p className="text-xs text-muted">{t("cat.sheetTip")} {t("cat.sheetEditTip")}</p>

      {canStock && !hidden && (
        <StockScanner rows={rows} onChange={(id, bal) => { items.forEach((x) => { if (x.id === id) x.stock = bal; }); setVal(id, "stock", bal); }}
          onNew={(code) => { setNewCode(code); setAdding(true); setEditing(null); }} />
      )}

      {adding && (
        <Card className="p-3">
          <ItemEditor
            key={newCode} mode="add" options={options} barcode={newCode}
            init={{ nameAr: "", labelAr: "", brandId: activeBrand !== ALL && activeBrand !== NONE ? activeBrand : null, categoryId: catFor(activeBrand), unitId: options.units.find((u) => u.id === "un3")?.id ?? options.units[0]?.id ?? "" }}
            onDone={() => { setNewCode(""); done(); }} onCancel={() => { setAdding(false); setNewCode(""); }} catFor={catFor}
          />
        </Card>
      )}

      <Card className="overflow-hidden p-0">
        <div className="max-h-[70vh] overflow-auto">
          <table ref={tableRef} className="w-full min-w-[760px] border-collapse text-sm">
            <thead className="sticky top-0 z-10 bg-ivory-100 text-xs text-muted">
              <tr className="[&>th]:border-b [&>th]:border-ivory-300 [&>th]:px-2 [&>th]:py-2 [&>th]:text-start [&>th]:font-medium">
                <th className="min-w-56">{t("cat.product")}</th>
                <th className="w-24">SKU</th>
                <th className="w-40">{t("cat.barcode")}</th>
                <th className="w-20">{t("cat.unit")}</th>
                {canCost && <th className="w-28">{t("cat.cost")}</th>}
                <th className="w-28">{t("common.price")}</th>
                {canCost && <th className="w-20">{t("cat.margin")}</th>}
                <th className="w-24">{t("cat.stock")}</th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr><td colSpan={cols} className="px-3 py-10 text-center text-muted">{q ? t("pos.notFound", { q }) : "—"}</td></tr>
              )}
              {visible.map((r) => {
                const header = activeBrand === ALL && r.brandId !== lastBrand;
                lastBrand = r.brandId;
                const p = Number(r.price), c = Number(r.cost);
                const margin = r.price && r.cost && p > 0 ? Math.round(((p - c) / p) * 100) : null;
                return (
                  <FragmentRow key={r.id} header={header ? (r.brand ?? t("pos.noBrand")) : null} cols={cols}>
                    <tr className="border-b border-ivory-200 hover:bg-ivory-50/60 [&>td]:px-2 [&>td]:py-1">
                      <td>
                        <div className="flex items-center gap-2">
                          <div className="min-w-0">
                            <div className="truncate font-medium text-fg">{r.name}{r.label && <span className="text-muted"> · {r.label}</span>}</div>
                            {r.isDefault && <div className="truncate text-xs text-info">{t("cat.defaultPrice")}</div>}
                          </div>
                          <button type="button" onClick={() => { setEditing(editing === r.id ? null : r.id); setAdding(false); }}
                            className={cn("ms-auto inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-xs transition", editing === r.id ? "border-gold-500 bg-gold-500 text-white" : "border-ivory-300 text-ink-500 hover:border-gold-500 hover:text-gold-700")}
                            title={t("common.edit")}>
                            <Pencil className="size-3.5" />{t("common.edit")}
                          </button>
                        </div>
                      </td>
                      <td className="num text-xs text-muted">{r.sku}</td>
                      <td>{cell(r, "barcode", "")}</td>
                      <td className="text-xs text-muted">{r.unit}</td>
                      {canCost && <td>{cell(r, "cost", "")}</td>}
                      <td>{cell(r, "price", "font-semibold")}</td>
                      {canCost && <td className={cn("num text-xs", margin === null ? "text-muted" : margin < 10 ? "text-danger" : "text-success")}>{margin === null ? "—" : `${margin}%`}</td>}
                      <td>{canStock ? cell(r, "stock", "") : <span className="num text-muted">{fmtQty(r.stock)}</span>}</td>
                    </tr>
                    {editing === r.id && (
                      <tr className="border-b border-gold-300 bg-gold-50/40">
                        <td colSpan={cols} className="px-3 py-3">
                          <ItemEditor mode="edit" options={options} item={r}
                            init={{ nameAr: r.nameAr, labelAr: r.labelAr, brandId: r.brandId, categoryId: r.categoryId, unitId: r.unitId }}
                            onDone={done} onCancel={() => setEditing(null)} />
                        </td>
                      </tr>
                    )}
                  </FragmentRow>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function FragmentRow({ header, cols, children }: { header: string | null; cols: number; children: React.ReactNode }) {
  return (
    <>
      {header && (
        <tr className="bg-ivory-200/70">
          <td colSpan={cols} className="px-3 py-1.5 text-sm font-semibold text-fg">{header}</td>
        </tr>
      )}
      {children}
    </>
  );
}

type EditorInit = { nameAr: string; labelAr: string; brandId: string | null; categoryId: string; unitId: string };

/** One small form for everything about an item (name, size, brand, category, unit, hide/restore). */
function ItemEditor({ mode, options, init, item, onDone, onCancel, catFor, barcode: initCode = "" }: {
  mode: "add" | "edit"; options: SheetOptions; init: EditorInit; item?: SheetItem; onDone: () => void; onCancel: () => void; catFor?: (brand: string) => string; barcode?: string;
}) {
  const [code, setCode] = useState(initCode);
  const { t, te } = useI18n();
  const [f, setF] = useState(init);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof EditorInit>(k: K, v: EditorInit[K]) => setF((x) => ({ ...x, [k]: v }));
  const field = "h-9 w-full rounded-md border border-ivory-300 bg-ivory-50 px-2 text-sm outline-none focus:border-gold-500 focus:ring-2 focus:ring-gold-500/20";
  const lbl = "mb-1 block text-xs text-muted";

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!f.nameAr.trim()) { toast.error(t("cat.nameRequired")); return; }
    setBusy(true);
    const res = mode === "add"
      ? await sheetAddItem({ name: f.nameAr.trim(), label: f.labelAr.trim(), brandId: f.brandId, categoryId: f.categoryId, unitId: f.unitId, barcode: code.trim() || undefined })
      : await sheetEditItem({
          id: item!.id,
          ...(f.nameAr.trim() !== init.nameAr ? { name: f.nameAr.trim() } : {}),
          ...(f.labelAr.trim() !== init.labelAr ? { label: f.labelAr.trim() } : {}),
          ...(f.brandId !== init.brandId ? { brandId: f.brandId } : {}),
          ...(f.unitId !== init.unitId ? { unitId: f.unitId } : {}),
        });
    setBusy(false);
    if (!res.ok) { toast.error(te(res.error)); return; }
    toast.success(t("common.saved"));
    onDone();
  };

  const toggleActive = async () => {
    if (!item) return;
    setBusy(true);
    const res = await sheetEditItem({ id: item.id, active: !item.active });
    setBusy(false);
    if (!res.ok) { toast.error(te(res.error)); return; }
    toast.success(item.active ? t("cat.itemHidden") : t("cat.itemRestored"));
    onDone();
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      {mode === "add" && <div className="text-sm font-semibold">{t("cat.addItem")}</div>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="lg:col-span-2"><span className={lbl}>{t("cat.itemName")}</span>
          <input autoFocus className={field} value={f.nameAr} onChange={(e) => set("nameAr", e.target.value)} placeholder={t("cat.itemNameHint")} /></label>
        <label><span className={lbl}>{t("cat.itemSize")}</span>
          <input className={field} value={f.labelAr} onChange={(e) => set("labelAr", e.target.value)} placeholder={t("cat.itemSizeHint")} /></label>
        <label><span className={lbl}>{t("cat.brand")}</span>
          <select className={field} value={f.brandId ?? ""} onChange={(e) => { set("brandId", e.target.value || null); if (mode === "add" && catFor) set("categoryId", catFor(e.target.value || NONE)); }}>
            <option value="">{t("pos.noBrand")}</option>
            {options.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select></label>
        <label><span className={lbl}>{t("cat.unit")}</span>
          <select className={field} value={f.unitId} onChange={(e) => set("unitId", e.target.value)}>
            {options.units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select></label>
        {mode === "add" && (
          <label><span className={lbl}>{t("cat.barcode")}</span>
            <input className={field} dir="ltr" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} /></label>
        )}
      </div>
      {mode === "add" && <p className="text-xs text-muted">{t("cat.addItemTip")}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy} className="h-9 rounded-md bg-ink-900 px-4 text-sm font-medium text-white disabled:opacity-50">{t("common.save")}</button>
        <button type="button" onClick={onCancel} className="inline-flex h-9 items-center gap-1 rounded-md border border-ivory-300 px-3 text-sm"><X className="size-4" />{t("common.cancel")}</button>
        {item && (
          <button type="button" disabled={busy} onClick={toggleActive}
            className={cn("inline-flex h-9 items-center gap-1 rounded-md border px-3 text-sm disabled:opacity-50", item.active ? "border-danger/40 text-danger" : "border-success/50 text-success")}>
            {item.active ? <><EyeOff className="size-4" />{t("cat.hideItem")}</> : <><Eye className="size-4" />{t("cat.restoreItem")}</>}
          </button>
        )}
        {item && (
          <Link prefetch={false} href={`/catalog/products/${item.productId}`} className="ms-auto inline-flex items-center gap-1 text-xs text-muted hover:text-gold-700">
            <ExternalLink className="size-3.5" />{t("cat.moreSettings")}
          </Link>
        )}
      </div>
    </form>
  );
}

/** Scan (or type) a barcode → see the item's stock → add or subtract. Unknown code → add it as a new item. */
function StockScanner({ rows, onChange, onNew }: { rows: SheetItem[]; onChange: (id: string, balance: string) => void; onNew: (code: string) => void }) {
  const { t, te } = useI18n();
  const [code, setCode] = useState("");
  const [found, setFound] = useState<SheetItem | null | undefined>(undefined); // undefined = nothing scanned yet, null = not found
  const [qty, setQty] = useState("1");
  const [busy, setBusy] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);
  const live = found ? rows.find((r) => r.id === found.id) ?? found : found;

  const look = (e?: React.FormEvent) => {
    e?.preventDefault();
    const c = code.trim();
    if (!c) return;
    const hit = rows.find((r) => r.barcode === c) ?? rows.find((r) => r.sku.toLowerCase() === c.toLowerCase()) ?? null;
    setFound(hit);
    setQty("1");
    if (hit) setTimeout(() => { qtyRef.current?.focus(); qtyRef.current?.select(); }, 0);
  };

  const move = async (mode: "ADD" | "REMOVE") => {
    if (!live) return;
    if (!/^\d+(\.\d{1,3})?$/.test(qty.trim()) || !(Number(qty) > 0)) { toast.error(t("cat.badNumber")); return; }
    setBusy(true);
    const res = await quickStock({ variantId: live.id, mode, quantity: qty.trim(), reason: mode === "ADD" ? "NEW_GOODS" : "CORRECTION" });
    setBusy(false);
    if (!res.ok) { toast.error(te(res.error)); return; }
    onChange(live.id, res.data.balance);
    toast.success(`${live.name}${live.label ? " · " + live.label : ""}: ${fmtQty(res.data.balance)}`);
    setCode(""); setFound(undefined);
    codeRef.current?.focus();
  };

  return (
    <Card className="space-y-3 border-gold-300 p-3">
      <form onSubmit={look} className="flex items-center gap-2">
        <ScanBarcode className="size-5 shrink-0 text-gold-600" />
        <input ref={codeRef} value={code} onChange={(e) => { setCode(e.target.value); setFound(undefined); }} dir="ltr" inputMode="numeric"
          placeholder={t("cat.scanStock")}
          className="h-10 min-w-0 flex-1 rounded-md border border-ivory-300 bg-ivory-50 px-3 text-sm outline-none focus:border-gold-500 focus:ring-2 focus:ring-gold-500/20" />
        <button type="submit" className="h-10 shrink-0 rounded-md bg-ink-900 px-4 text-sm font-medium text-white">{t("cat.find")}</button>
      </form>
      {live && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-ivory-100 p-3">
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">{live.name}{live.label && <span className="text-muted"> · {live.label}</span>}</div>
            <div className="text-xs text-muted">{live.brand ?? t("pos.noBrand")} · {t("cat.stock")}: <span className="num text-base font-semibold text-fg">{fmtQty(live.stock)}</span> {live.unit}</div>
          </div>
          <input ref={qtyRef} value={qty} onChange={(e) => setQty(e.target.value)} dir="ltr" inputMode="decimal"
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void move("ADD"); } }}
            className="num h-10 w-24 rounded-md border border-ivory-300 bg-white px-2 text-center text-base outline-none focus:border-gold-500" />
          <button type="button" disabled={busy} onClick={() => move("ADD")} className="inline-flex h-10 items-center gap-1 rounded-md bg-success px-4 text-sm font-medium text-white disabled:opacity-50"><Plus className="size-4" />{t("cat.stockAdd")}</button>
          <button type="button" disabled={busy} onClick={() => move("REMOVE")} className="inline-flex h-10 items-center gap-1 rounded-md bg-danger px-4 text-sm font-medium text-white disabled:opacity-50"><Minus className="size-4" />{t("cat.stockSub")}</button>
        </div>
      )}
      {live === null && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-warn-soft p-3 text-sm">
          <span className="flex-1">{t("cat.codeNotFound", { code: code.trim() })}</span>
          <button type="button" onClick={() => { onNew(code.trim()); setCode(""); setFound(undefined); }} className="inline-flex h-9 items-center gap-1 rounded-md bg-gold-500 px-3 font-medium text-white"><Plus className="size-4" />{t("cat.addAsNew")}</button>
        </div>
      )}
    </Card>
  );
}
