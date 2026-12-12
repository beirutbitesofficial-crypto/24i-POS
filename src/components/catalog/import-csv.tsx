"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, CircleX, FileSpreadsheet, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n/client";
import { applyCatalogSheet, previewCatalogSheet } from "@/server/actions/catalog";
import type { SheetPlan } from "@/server/services/catalog-sheet";

/**
 * Excel round-trip: download the fill-in sheet (missing items or all), fill it offline,
 * upload it, review exactly what will change, then confirm.
 */
export function ImportCsvButton() {
  const { t, te } = useI18n();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [plan, setPlan] = useState<SheetPlan | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const reset = () => { setFile(null); setPlan(null); if (input.current) input.current.value = ""; };

  async function preview(f: File) {
    setFile(f);
    setPlan(null);
    setBusy(true);
    const fd = new FormData();
    fd.set("file", f);
    const r = await previewCatalogSheet(fd);
    setBusy(false);
    if (!r.ok) { reset(); return toast.error(te(r.error)); }
    setPlan(r.data);
  }

  async function apply() {
    if (!file) return;
    setBusy(true);
    const fd = new FormData();
    fd.set("file", file);
    const r = await applyCatalogSheet(fd);
    setBusy(false);
    if (!r.ok) return toast.error(te(r.error));
    toast.success(t("sheet.applied", r.data));
    reset();
    setOpen(false);
    router.refresh();
  }

  const errors = plan?.issues.filter((i) => i.level === "error") ?? [];
  const warns = plan?.issues.filter((i) => i.level === "warn") ?? [];
  const n = (k: "price" | "cost" | "barcodes" | "count" | "brand") => plan?.changes.filter((c) => c[k]).length ?? 0;

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}><FileSpreadsheet className="size-4" />{t("sheet.button")}</Button>
      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) reset(); }} size="xl" title={t("sheet.title")} description={t("sheet.hint")}
        footer={<>
          <Button variant="ghost" onClick={() => { setOpen(false); reset(); }}>{t("common.cancel")}</Button>
          <Button loading={busy && !!plan} disabled={!plan || !plan.changes.length || busy} onClick={apply}>
            {t("sheet.apply", { count: plan?.changes.length ?? 0 })}
          </Button>
        </>}
      >
        <div className="space-y-5">
          <section>
            <h3 className="mb-2 text-sm font-semibold">1. {t("sheet.step1")}</h3>
            <div className="flex flex-wrap gap-2">
              <Button asChild><a href="/api/export/sheet?scope=missing"><FileSpreadsheet className="size-4" />{t("sheet.dlMissing")}</a></Button>
              <Button asChild variant="outline"><a href="/api/export/sheet?scope=all"><FileSpreadsheet className="size-4" />{t("sheet.dlAll")}</a></Button>
            </div>
            <p className="mt-2 text-xs text-muted">{t("sheet.step1Hint")}</p>
          </section>

          <section>
            <h3 className="mb-2 text-sm font-semibold">2. {t("sheet.step2")}</h3>
            <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-dashed border-ivory-400 bg-ivory-100 p-5 text-sm hover:bg-ivory-200">
              <Upload className="size-5 text-muted" />
              <span>{file ? file.name : t("sheet.choose")}</span>
              <input ref={input} type="file" className="sr-only"
                accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void preview(f); }} />
            </label>
            {busy && !plan && <p className="mt-2 text-sm text-muted">{t("sheet.reading")}</p>}
          </section>

          {plan && (
            <section className="space-y-3">
              <h3 className="text-sm font-semibold">3. {t("sheet.step3")}</h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {([["price", "sheet.nPrices"], ["cost", "sheet.nCosts"], ["barcodes", "sheet.nBarcodes"], ["count", "sheet.nCounts"], ["brand", "sheet.nBrands"]] as const).map(([k, label]) => (
                  <div key={k} className="rounded-lg border border-ivory-300 bg-white p-3">
                    <div className="text-xl font-semibold tabular-nums">{n(k)}</div>
                    <div className="text-xs text-muted">{t(label)}</div>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted">{t("sheet.rowsRead", { rows: plan.rows, changes: plan.changes.length })}</p>

              {errors.length > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm">
                  <div className="mb-1 flex items-center gap-1.5 font-medium text-red-800"><CircleX className="size-4" />{t("sheet.errors", { count: errors.length })}</div>
                  <ul className="max-h-40 space-y-0.5 overflow-y-auto text-red-900">
                    {errors.map((i, k) => <li key={k}><span className="tabular-nums text-red-700">{t("sheet.row")} {i.line} · {i.sku}</span> — {i.message}</li>)}
                  </ul>
                </div>
              )}
              {warns.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
                  <div className="mb-1 flex items-center gap-1.5 font-medium text-amber-800"><AlertTriangle className="size-4" />{t("sheet.warnings", { count: warns.length })}</div>
                  <ul className="max-h-32 space-y-0.5 overflow-y-auto text-amber-900">
                    {warns.map((i, k) => <li key={k}><span className="tabular-nums">{t("sheet.row")} {i.line} · {i.sku}</span> — {i.message}</li>)}
                  </ul>
                </div>
              )}

              {plan.changes.length > 0 ? (
                <div className="max-h-80 overflow-auto rounded-lg border border-ivory-300 bg-white">
                  <table className="w-full text-sm">
                    <thead className="sticky top-0 bg-ivory-100 text-xs text-muted">
                      <tr>
                        <th className="p-2 text-start">SKU</th><th className="p-2 text-start">{t("sheet.item")}</th>
                        <th className="p-2 text-start">{t("sheet.colPrice")}</th><th className="p-2 text-start">{t("sheet.colCost")}</th>
                        <th className="p-2 text-start">{t("sheet.colBarcode")}</th><th className="p-2 text-start">{t("sheet.colCount")}</th><th className="p-2 text-start">{t("sheet.colBrand")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plan.changes.map((c) => (
                        <tr key={c.line} className="border-t border-ivory-200">
                          <td className="p-2 tabular-nums text-muted" dir="ltr">{c.sku}</td>
                          <td className="p-2">{c.name}</td>
                          <td className="p-2 tabular-nums" dir="ltr">{c.price ? <Delta from={c.price.from} to={c.price.to} /> : ""}</td>
                          <td className="p-2 tabular-nums" dir="ltr">{c.cost ? <Delta from={c.cost.from} to={c.cost.to} /> : ""}</td>
                          <td className="p-2 tabular-nums" dir="ltr">{c.barcodes?.join(" ") ?? ""}</td>
                          <td className="p-2 tabular-nums" dir="ltr">{c.count ? <Delta from={c.count.from} to={c.count.to} /> : ""}</td>
                          <td className="p-2">{c.brand ? `${c.brand.from ?? "—"} ← ${c.brand.to ?? "—"}` : ""}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="rounded-lg bg-ivory-100 p-3 text-sm text-muted">{t("sheet.nothing")}</p>
              )}
            </section>
          )}
        </div>
      </Dialog>
    </>
  );
}

function Delta({ from, to }: { from: string | null; to: string }) {
  const f = from === null ? "—" : String(Number(from));
  return <span><span className="text-muted line-through">{f}</span> → <b>{String(Number(to))}</b></span>;
}
