"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, Save, CheckCheck, XCircle, Search, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { ConfirmButton } from "@/components/ui/confirm";
import { useI18n } from "@/lib/i18n/client";
import { useAction } from "@/hooks/use-action";
import { startCount, saveCount, postCount, cancelCount } from "@/server/actions/inventory";
import { D } from "@/lib/money";
import { cn } from "@/lib/utils";

export function NewCountButton({ categories }: { categories: { id: string; name: string }[] }) {
  const { t } = useI18n();
  const router = useRouter();
  const [cat, setCat] = useState("");
  const a = useAction(startCount, { refresh: false });
  return (
    <div className="flex gap-2">
      <Select value={cat} onChange={(e) => setCat(e.target.value)} className="w-48">
        <option value="">{t("common.all")}</option>
        {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select>
      <Button loading={a.pending} onClick={async () => { const r = await a.run({ categoryId: cat || null }); if (r) router.push(`/inventory/counts/${r.id}`); }}>
        <Plus className="size-4" />{t("inv.newCount")}
      </Button>
    </div>
  );
}

type Item = {
  variantId: string; sku: string; name: string; sub: string; brand: string | null; category: string;
  unitCode: string; decimals: boolean; expected: string; current: string; counted: string | null;
};

/** "2.826-0.318-0.266" or "16 - 3" → "2.242" / "13". Plain numbers pass through; anything else → null. */
export function evalQty(raw: string): string | null {
  const s = raw.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[,،]/g, ".").replace(/\s+/g, "");
  if (s === "") return "";
  if (!/^\d*\.?\d+([+-]\d*\.?\d+)*$/.test(s)) return null;
  const parts = s.match(/[+-]?\d*\.?\d+/g) ?? [];
  const total = parts.reduce((acc, p) => acc.plus(D(p)), D(0));
  if (total.lt(0)) return null;
  return total.toDecimalPlaces(3).toString();
}

const NO_BRAND = "__none";

export function CountSheet({ countId, items, open, notes: initialNotes }: { countId: string; items: Item[]; open: boolean; notes: string }) {
  const { t, te } = useI18n();
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(items.map((i) => [i.variantId, i.counted ?? ""])));
  const [notes, setNotes] = useState(initialNotes);
  const [q, setQ] = useState("");
  const [brand, setBrand] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "todo" | "done">("all");
  const [state, setState] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const post = useAction(postCount, { success: t("inv.countPosted") });
  const cancel = useAction(cancelCount);
  const save = useAction(saveCount, { success: t("common.saved"), refresh: false });

  const payload = () => ({
    countId, notes,
    items: items.map((i) => {
      const v = evalQty(values[i.variantId] ?? "");
      return { variantId: i.variantId, countedQty: v ? v : null };
    }),
  });

  // Autosave a few seconds after the last change (saving never changes stock)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!open) return;
    setState("dirty");
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      setState("saving");
      try { const r = await saveCount(payload()); setState(r.ok ? "saved" : "error"); } catch { setState("error"); }
    }, 2500);
    return () => { if (timer.current) clearTimeout(timer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, notes]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (state === "dirty" || state === "saving") { e.preventDefault(); } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [state]);

  const brands = useMemo(() => {
    const m = new Map<string, { id: string; name: string; n: number; done: number }>();
    for (const i of items) {
      const id = i.brand ?? NO_BRAND;
      const e = m.get(id) ?? { id, name: i.brand ?? t("pos.noBrand"), n: 0, done: 0 };
      e.n++; if ((values[i.variantId] ?? "") !== "") e.done++;
      m.set(id, e);
    }
    return [...m.values()].sort((a, b) => (a.id === NO_BRAND ? 1 : 0) - (b.id === NO_BRAND ? 1 : 0) || a.name.localeCompare(b.name));
  }, [items, values, t]);

  const shown = useMemo(() => {
    const tokens = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((i) => {
      if (brand && (i.brand ?? NO_BRAND) !== brand) return false;
      const has = (values[i.variantId] ?? "") !== "";
      if (filter === "todo" && has) return false;
      if (filter === "done" && !has) return false;
      const hay = `${i.name} ${i.sub} ${i.brand ?? ""} ${i.sku}`.toLowerCase();
      return tokens.every((tk) => hay.includes(tk));
    });
  }, [items, values, q, brand, filter]);

  // Group rows under brand headers, like the notebook
  const groups = useMemo(() => {
    const g: { key: string; title: string; rows: Item[] }[] = [];
    for (const i of shown) {
      const key = `${i.category}|${i.brand ?? NO_BRAND}`;
      const last = g[g.length - 1];
      if (last && last.key === key) last.rows.push(i);
      else g.push({ key, title: `${i.brand ?? t("pos.noBrand")} · ${i.category}`, rows: [i] });
    }
    return g;
  }, [shown, t]);

  const doneCount = items.filter((i) => (values[i.variantId] ?? "") !== "").length;
  const invalid = items.filter((i) => {
    const v = evalQty(values[i.variantId] ?? "");
    return v === null || (v !== "" && !i.decimals && !D(v).isInteger());
  });

  return (
    <>
      <div className="mb-3 rounded-xl border border-gold-200 bg-gold-50 p-3 text-sm text-fg-2">{t("inv.countHelp")}</div>

      <div className="sticky top-0 z-10 -mx-1 mb-3 space-y-2 bg-ivory-100/95 px-1 py-2 backdrop-blur">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 size-4 -translate-y-1/2 text-muted start-3" />
            <Input className="ps-9" placeholder={t("common.search")} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Select value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="w-40">
            <option value="all">{t("common.all")}</option>
            <option value="todo">{t("inv.notCounted")}</option>
            <option value="done">{t("inv.countedOnly")}</option>
          </Select>
          <span className="num text-sm text-muted">{t("inv.progress", { done: doneCount, total: items.length })}</span>
          {open && (
            <span className={cn("me-auto flex items-center gap-1 text-xs", state === "error" ? "text-danger" : "text-muted")}>
              {state === "saved" && <><CheckCircle2 className="size-3.5 text-success" />{t("common.saved")}</>}
              {state === "dirty" && t("inv.unsaved")}
              {state === "saving" && t("inv.saving")}
              {state === "error" && te("SERVER_ERROR")}
            </span>
          )}
          {open && (
            <div className="flex gap-2">
              <Button variant="outline" loading={save.pending} onClick={async () => { if (await save.run(payload())) setState("saved"); }}><Save className="size-4" />{t("common.save")}</Button>
              <ConfirmButton variant="gold" size="md" title={t("inv.postCount")} description={t("inv.postWarn", { count: doneCount })} confirmLabel={t("inv.postCount")}
                onConfirm={async () => { if (invalid.length) { toast.error(t("inv.invalidQty")); return; } if (await save.run(payload())) await post.run({ countId }); }}>
                <CheckCheck className="size-4" />{t("inv.postCount")}
              </ConfirmButton>
              <ConfirmButton size="md" title={t("inv.cancelCount")} onConfirm={() => cancel.run({ countId })}><XCircle className="size-4" />{t("inv.cancelCount")}</ConfirmButton>
            </div>
          )}
        </div>
        {brands.length > 1 && (
          <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-thin">
            {[{ id: null as string | null, name: t("pos.allBrands"), n: items.length, done: doneCount }, ...brands].map((b) => (
              <button key={b.id ?? "all"} onClick={() => setBrand(b.id)}
                className={cn("flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium transition",
                  brand === b.id ? "border-ink-700 bg-ink-800 text-white" : "border-ivory-300 bg-ivory-50 text-fg hover:bg-ivory-200")}>
                {b.name}<span className={cn("num text-xs", brand === b.id ? "text-gold-300" : "text-muted")}>{b.done}/{b.n}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {invalid.length > 0 && (
        <div className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900">
          {t("inv.invalidQty")}: {invalid.slice(0, 8).map((i) => `${i.name} ${i.sub}`.trim()).join("، ")}
        </div>
      )}

      <div className="space-y-4">
        {groups.length === 0 && <Card className="p-6 text-center text-sm text-muted">{t("common.none")}</Card>}
        {groups.map((g) => (
          <Card key={g.key} className="overflow-hidden">
            <div className="border-b border-ivory-200 bg-ivory-100 px-4 py-2 text-sm font-semibold">{g.title}</div>
            <ul className="divide-y divide-ivory-200">
              {g.rows.map((i) => {
                const raw = values[i.variantId] ?? "";
                const v = evalQty(raw);
                const bad = v === null || (v !== "" && !i.decimals && !D(v).isInteger());
                const diff = v ? D(v).minus(D(i.current)) : null;
                const expr = v && raw.replace(/\s+/g, "") !== v && /[+-]/.test(raw.slice(1));
                return (
                  <li key={i.variantId} className={cn("flex items-center gap-3 px-4 py-2.5", raw !== "" && !bad && "bg-success-soft/40")}>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{i.name}{i.sub && <span className="text-muted"> · {i.sub}</span>}</div>
                      <div className="num text-xs text-muted">{t("inv.onHand")}: {D(i.current).toString()} {i.unitCode} · {i.sku}</div>
                    </div>
                    <div className="w-36 shrink-0">
                      {open ? (
                        <Input dir="ltr" inputMode="decimal" aria-invalid={bad} className="h-10 text-center text-base" placeholder={i.decimals ? "0.000" : "0"}
                          value={raw} onChange={(e) => setValues((s) => ({ ...s, [i.variantId]: e.target.value.replace(/[^\d.,+\- ٠-٩]/g, "") }))}
                          onBlur={() => { const r = evalQty(raw); if (r !== null && r !== raw && !/[+-]/.test(raw.slice(1))) setValues((s) => ({ ...s, [i.variantId]: r })); }} />
                      ) : <div className="num text-center">{i.counted ?? "—"}</div>}
                      {expr && <div className="num mt-0.5 text-center text-xs text-muted">= {v}</div>}
                    </div>
                    <div className={cn("num w-16 shrink-0 text-end text-sm font-semibold", diff?.gt(0) && "text-success", diff?.lt(0) && "text-danger")}>
                      {diff ? (diff.gt(0) ? "+" : "") + diff.toString() : "—"}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Card>
        ))}
      </div>

      <Card className="mt-4 p-4">
        <div className="mb-1 text-sm font-semibold">{t("inv.countNotes")}</div>
        <p className="mb-2 text-xs text-muted">{t("inv.countNotesHint")}</p>
        {open
          ? <Textarea rows={10} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("inv.countNotesPh")} />
          : <pre className="whitespace-pre-wrap text-sm">{notes || "—"}</pre>}
      </Card>
    </>
  );
}
