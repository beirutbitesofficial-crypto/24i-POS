"use client";
import { useState } from "react";
import { Minus, Plus, ClipboardCheck, ChevronDown } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumPad } from "@/components/pos/numpad";
import { useI18n } from "@/lib/i18n/client";
import { useAction } from "@/hooks/use-action";
import { quickStock } from "@/server/actions/inventory";
import { cn } from "@/lib/utils";

type Mode = "ADD" | "REMOVE" | "SET";
type Reason = "NEW_GOODS" | "CORRECTION" | "DAMAGED" | "EXPIRED" | "STORE_USE" | "COUNT";
const REASONS: Record<Mode, Reason[]> = {
  ADD: ["NEW_GOODS", "CORRECTION"],
  REMOVE: ["DAMAGED", "EXPIRED", "STORE_USE", "CORRECTION"],
  SET: ["COUNT"],
};

export type QuickStockItem = { id: string; name: string; sub: string; stock: string; unit: string; decimals: boolean; cost: string | null };

/** Three one-tap buttons on each stock row: + add, − remove, = set the counted quantity. */
export function QuickStockButtons({ item, canCost }: { item: QuickStockItem; canCost: boolean }) {
  const { t } = useI18n();
  const [mode, setMode] = useState<Mode | null>(null);
  const btn = "grid size-9 place-items-center rounded-lg border transition active:scale-95";
  return (
    <>
      <div className="flex justify-end gap-1.5">
        <button type="button" onClick={() => setMode("ADD")} title={t("qs.add")} aria-label={t("qs.add")}
          className={cn(btn, "border-success/30 bg-success-soft text-success hover:border-success")}><Plus className="size-4" /></button>
        <button type="button" onClick={() => setMode("REMOVE")} title={t("qs.remove")} aria-label={t("qs.remove")}
          className={cn(btn, "border-danger/30 bg-danger-soft text-danger hover:border-danger")}><Minus className="size-4" /></button>
        <button type="button" onClick={() => setMode("SET")} title={t("qs.set")} aria-label={t("qs.set")}
          className={cn(btn, "border-ivory-300 bg-ivory-50 text-fg-2 hover:border-gold-400 hover:text-gold-700")}><ClipboardCheck className="size-4" /></button>
      </div>
      {mode && <QuickStockDialog item={item} canCost={canCost} initialMode={mode} onClose={() => setMode(null)} />}
    </>
  );
}

function QuickStockDialog({ item, canCost, initialMode, onClose }: { item: QuickStockItem; canCost: boolean; initialMode: Mode; onClose: () => void }) {
  const { t } = useI18n();
  const [mode, setMode] = useState<Mode>(initialMode);
  const [qty, setQty] = useState("");
  const [reason, setReason] = useState<Reason>(REASONS[initialMode][0]);
  const [more, setMore] = useState(false);
  const [cost, setCost] = useState(item.cost ?? "");
  const [expiry, setExpiry] = useState("");
  const a = useAction(quickStock, { success: t("inv.adjustSaved") });

  const pick = (m: Mode) => { setMode(m); setReason(REASONS[m][0]); };
  const n = Number(qty || "0");
  const stock = Number(item.stock);
  const after = mode === "ADD" ? stock + n : mode === "REMOVE" ? stock - n : n;
  const valid = qty !== "" && !isNaN(n) && (mode === "SET" ? n >= 0 : n > 0) && (mode !== "REMOVE" || n <= stock);
  const fmt = (x: number) => `${Number(x.toFixed(3))} ${item.unit}`;

  const save = async () => {
    if (!valid || a.pending) return;
    const r = await a.run({
      variantId: item.id, mode, quantity: qty, reason,
      unitCost: mode === "ADD" && canCost && cost && cost !== item.cost ? cost : null,
      expiryDate: mode === "ADD" && expiry ? expiry : null,
    });
    if (r) onClose();
  };

  const modes: { k: Mode; label: string; icon: typeof Plus; on: string }[] = [
    { k: "ADD", label: t("qs.add"), icon: Plus, on: "border-success bg-success text-white" },
    { k: "REMOVE", label: t("qs.remove"), icon: Minus, on: "border-danger bg-danger text-white" },
    { k: "SET", label: t("qs.set"), icon: ClipboardCheck, on: "border-gold-500 bg-gold-500 text-white" },
  ];

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()} size="sm" title={item.name}
      description={<>{item.sub && <>{item.sub} · </>}{t("inv.onHand")}: <span className="num font-semibold text-fg">{fmt(stock)}</span></>}
      footer={<Button type="button" variant="gold" size="lg" className="w-full" loading={a.pending} disabled={!valid} onClick={save}>{t("common.save")}</Button>}>
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-1.5">
          {modes.map((m) => (
            <button key={m.k} type="button" onClick={() => pick(m.k)}
              className={cn("flex items-center justify-center gap-1.5 rounded-xl border py-2.5 text-sm font-semibold transition", mode === m.k ? m.on : "border-ivory-300 text-fg-2 hover:bg-ivory-200")}>
              <m.icon className="size-4" />{m.label}
            </button>
          ))}
        </div>

        <div>
          <div className="mb-1.5 text-sm text-muted">{mode === "SET" ? t("qs.howManyNow") : mode === "ADD" ? t("qs.howManyAdd") : t("qs.howManyRemove")}</div>
          <div className="flex items-center gap-2" dir="ltr">
            <input value={qty} autoFocus inputMode="decimal" placeholder="0"
              onChange={(e) => setQty(e.target.value.replace(item.decimals ? /[^\d.]/g : /[^\d]/g, ""))}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }}
              className="num h-14 min-w-0 flex-1 rounded-xl border border-ivory-300 bg-ivory-50 px-4 text-3xl font-semibold text-fg focus:border-gold-400 focus:outline-none" />
            <span className="text-lg font-medium text-muted">{item.unit}</span>
          </div>
          {qty !== "" && (
            <div className={cn("mt-2 text-sm", after < 0 ? "text-danger" : "text-muted")}>
              {t("qs.after")}: <span className="num font-semibold text-fg">{fmt(after)}</span>
              {mode === "SET" && after !== stock && <span className={cn("ms-2 font-semibold", after > stock ? "text-success" : "text-danger")}><span className="num">{after > stock ? "+" : "−"}{Number(Math.abs(after - stock).toFixed(3))}</span></span>}
            </div>
          )}
        </div>

        <NumPad value={qty} onChange={setQty} decimals={item.decimals} className="sm:hidden" />

        {REASONS[mode].length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {REASONS[mode].map((r) => (
              <button key={r} type="button" onClick={() => setReason(r)}
                className={cn("rounded-full border px-3 py-1.5 text-sm transition", reason === r ? "border-gold-500 bg-gold-50 font-medium text-gold-700" : "border-ivory-300 text-fg-2 hover:bg-ivory-200")}>
                {t(`qs.reason.${r}`)}
              </button>
            ))}
          </div>
        )}

        {mode === "ADD" && (
          <div>
            <button type="button" onClick={() => setMore((x) => !x)} className="flex items-center gap-1 text-sm text-muted hover:text-fg">
              <ChevronDown className={cn("size-4 transition", more && "rotate-180")} />{t("qs.moreDetails")}
            </button>
            {more && (
              <div className="mt-3 grid grid-cols-2 gap-3">
                {canCost && <label className="text-xs text-muted">{t("inv.unitCost")} ($)<Input dir="ltr" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value.replace(/[^\d.]/g, ""))} className="mt-1" /></label>}
                <label className="text-xs text-muted">{t("inv.expiry")}<Input type="date" dir="ltr" value={expiry} onChange={(e) => setExpiry(e.target.value)} className="mt-1" /></label>
              </div>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}
