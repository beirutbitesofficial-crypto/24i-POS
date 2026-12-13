"use client";
import { useMemo, useState } from "react";
import { Barcode, Minus, Plus, Printer, Search, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { useI18n } from "@/lib/i18n/client";
import { useAction } from "@/hooks/use-action";
import { generateMissingBarcodes } from "@/server/actions/catalog";
import { formatUsd } from "@/lib/money";
import { cn } from "@/lib/utils";
import { BarcodeSvg } from "./barcode-svg";

export type LabelRow = {
  id: string; name: string; sub: string; brandId: string | null; sku: string; barcode: string | null;
  price: string | null; perKg: boolean; unit: string; search: string;
};

export const LABEL_SIZES = ["40x30", "50x30", "58x40", "receipt80"] as const;

const NONE = "__none";

export function LabelsPicker({ rows, brands, initialBrand }: { rows: LabelRow[]; brands: { id: string; name: string }[]; initialBrand?: string | null }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string | null>(initialBrand ?? null);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [size, setSize] = useState<(typeof LABEL_SIZES)[number]>("40x30");
  const [showPrice, setShowPrice] = useState(true);
  const gen = useAction(generateMissingBarcodes);

  const inBrand = (r: LabelRow) => !cat || (r.brandId ?? NONE) === cat;
  const missing = rows.filter((r) => !r.barcode).length;
  const brandMissing = rows.filter((r) => !r.barcode && inBrand(r));
  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(r.brandId ?? NONE, (m.get(r.brandId ?? NONE) ?? 0) + 1);
    return m;
  }, [rows]);
  const chips = [...brands.filter((b) => counts.has(b.id)), ...(counts.has(NONE) ? [{ id: NONE, name: t("rep.noBrand") }] : [])];
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((r) => (!cat || (r.brandId ?? NONE) === cat) && (!onlyMissing || !r.barcode) && (!s || r.search.includes(s)));
  }, [rows, q, cat, onlyMissing]);
  const addAllShown = () => setQty((m) => {
    const next = { ...m };
    for (const r of shown) if (r.barcode) next[r.id] = Math.min(500, (next[r.id] ?? 0) + 1);
    return next;
  });
  const total = Object.values(qty).reduce((a, b) => a + b, 0);
  const bump = (id: string, d: number) => setQty((m) => ({ ...m, [id]: Math.max(0, Math.min(500, (m[id] ?? 0) + d)) }));
  const printable = Object.entries(qty).filter(([id, n]) => n > 0 && rows.find((r) => r.id === id)?.barcode);

  const print = () => {
    const items = printable.map(([id, n]) => `${id}.${n}`).join(",");
    window.open(`/labels/print?size=${size}&price=${showPrice ? 1 : 0}&i=${items}`, "_blank");
  };
  const chip = "rounded-full border px-3 py-1.5 text-sm whitespace-nowrap transition";

  return (
    <div className="space-y-4">
      {missing > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gold-200 bg-gold-50 px-4 py-3">
          <div className="flex items-center gap-3 text-sm text-fg">
            <Barcode className="size-5 text-gold-600" />
            {t("bc.missing", { count: missing })}
          </div>
          <div className="flex flex-wrap gap-2">
            {cat && brandMissing.length > 0 && (
              <Button variant="gold" loading={gen.pending} onClick={() => gen.run({ variantIds: brandMissing.map((r) => r.id) })}>
                <Wand2 className="size-4" />{t("bc.generateBrand", { count: brandMissing.length })}
              </Button>
            )}
            <Button variant={cat ? "outline" : "gold"} loading={gen.pending} onClick={() => gen.run({})}><Wand2 className="size-4" />{t("bc.generateAll")}</Button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative lg:w-80">
          <Search className="pointer-events-none absolute top-1/2 size-4 -translate-y-1/2 text-muted start-3" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("cat.searchProducts")}
            className="h-10 w-full rounded-lg border border-ivory-300 bg-ivory-50 ps-9 pe-3 text-sm focus:border-gold-400 focus:outline-none" />
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-thin">
          <button type="button" onClick={() => setCat(null)} className={cn(chip, !cat ? "border-ink-900 bg-ink-900 text-white" : "border-ivory-300 bg-ivory-50")}>{t("common.all")}</button>
          {chips.map((c) => (
            <button key={c.id} type="button" onClick={() => setCat(c.id)} className={cn(chip, cat === c.id ? "border-ink-900 bg-ink-900 text-white" : "border-ivory-300 bg-ivory-50")}>
              {c.name} <span className="num text-xs opacity-60">{counts.get(c.id)}</span>
            </button>
          ))}
          <button type="button" onClick={() => setOnlyMissing((x) => !x)} className={cn(chip, onlyMissing ? "border-gold-500 bg-gold-500 text-white" : "border-gold-200 bg-gold-50 text-gold-700")}>{t("bc.noBarcode")}</button>
        </div>
      </div>

      <Card className="divide-y divide-ivory-200 overflow-hidden">
        {shown.map((r) => {
          const n = qty[r.id] ?? 0;
          return (
            <div key={r.id} className={cn("flex items-center gap-3 px-4 py-3 transition", n > 0 && "bg-gold-50/60")}>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-fg">{r.name}</div>
                <div className="truncate text-xs text-muted">{[r.sub, r.price ? `${formatUsd(r.price)}${r.perKg ? `/${r.unit}` : ""}` : null].filter(Boolean).join(" · ")}</div>
                <div className="mt-1 sm:hidden">
                  {r.barcode ? (
                    <div className="inline-block w-40 rounded-md bg-white px-1 pt-1" dir="ltr">
                      <BarcodeSvg code={r.barcode} className="h-6 w-full" />
                      <div className="num text-center text-[10px] tracking-widest text-black">{r.barcode}</div>
                    </div>
                  ) : <span className="text-xs text-warn">{t("bc.noBarcode")}</span>}
                </div>
              </div>
              <div className="hidden w-44 shrink-0 sm:block">
                {r.barcode ? (
                  <div className="rounded-md bg-white px-1 pt-1" dir="ltr">
                    <BarcodeSvg code={r.barcode} className="h-6 w-full" />
                    <div className="num text-center text-[10px] tracking-widest text-black">{r.barcode}</div>
                  </div>
                ) : <span className="text-xs text-warn">{t("bc.noBarcode")}</span>}
              </div>
              <div className="flex shrink-0 items-center gap-1" dir="ltr">
                <button type="button" onClick={() => bump(r.id, -1)} disabled={!n} aria-label="-1"
                  className="grid size-8 place-items-center rounded-lg border border-ivory-300 text-fg-2 disabled:opacity-30"><Minus className="size-4" /></button>
                <span className="num w-8 text-center font-semibold">{n}</span>
                <button type="button" onClick={() => bump(r.id, 1)} disabled={!r.barcode} aria-label="+1"
                  className="grid size-8 place-items-center rounded-lg border border-gold-300 bg-gold-50 text-gold-700 disabled:opacity-30"><Plus className="size-4" /></button>
              </div>
            </div>
          );
        })}
        {shown.length === 0 && <p className="py-12 text-center text-sm text-muted">{t("common.none")}</p>}
      </Card>

      <div className="sticky bottom-3 z-20 rounded-2xl border border-ivory-300 bg-ivory-50/95 shadow-[var(--shadow-lift)] backdrop-blur">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <span className="text-sm text-muted">{t("bc.selected", { count: total })}</span>
          <Button variant="outline" disabled={!shown.some((r) => r.barcode)} onClick={addAllShown}><Plus className="size-4" />{t("bc.addAllShown")}</Button>
          {total > 0 && <Button variant="ghost" onClick={() => setQty({})}>{t("bc.clear")}</Button>}
          <Select value={size} onChange={(e) => setSize(e.target.value as typeof size)} className="w-auto">
            {LABEL_SIZES.map((s) => <option key={s} value={s}>{t(`bc.size.${s}`)}</option>)}
          </Select>
          <label className="flex items-center gap-2 text-sm text-fg-2"><input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} className="size-4 accent-[var(--color-gold-500)]" />{t("bc.showPrice")}</label>
          <Button variant="gold" className="ms-auto" disabled={!printable.length} onClick={print}><Printer className="size-4" />{t("bc.print")}</Button>
        </div>
      </div>
    </div>
  );
}
