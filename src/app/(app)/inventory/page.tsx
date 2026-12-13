import Link from "next/link";
import { Boxes, Download, AlertTriangle, PackagePlus } from "lucide-react";
import type { Prisma } from "@prisma/client";
import { db, tbl } from "@/lib/db";
import { requirePageOrgUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { getI18n } from "@/lib/i18n/server";
import { ln } from "@/lib/i18n";
import { D, Decimal, formatUsd } from "@/lib/money";
import { variantLabel } from "@/server/queries";
import { Badge, Card, EmptyState, PageHeader, StatCard } from "@/components/ui/card";
import { Table, THead, TH, TR, TD } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { SearchBox } from "@/components/ui/search-box";
import { cn } from "@/lib/utils";
import { QuickStockButtons } from "@/components/inventory/quick-stock";

export const metadata = { title: "Inventory" };

export default async function InventoryPage({ searchParams }: { searchParams: Promise<{ q?: string; brand?: string; status?: string }> }) {
  const user = await requirePageOrgUser("inventory.view");
  const { t, locale } = await getI18n();
  const sp = await searchParams;
  const orgId = user.organizationId;
  const canCost = can(user.role, "catalog.costs");
  const canManage = can(user.role, "inventory.manage");
  const where: Prisma.ProductVariantWhereInput = { organizationId: orgId, active: true, trackStock: true };
  if (sp.brand) where.brandId = sp.brand === "none" ? null : sp.brand;
  if (sp.q) where.OR = [
    { product: { nameEn: { contains: sp.q, mode: "insensitive" } } }, { product: { nameAr: { contains: sp.q } } },
    { sku: { contains: sp.q, mode: "insensitive" } }, { barcodes: { some: { code: sp.q } } },
  ];
  const [brandRows, variants, lotValue] = await Promise.all([
    db.productVariant.groupBy({ by: ["brandId"], where: { organizationId: orgId, active: true, trackStock: true }, _count: true }),
    db.productVariant.findMany({
      where, include: { product: { include: { category: true } }, brand: true, variety: true, unit: true, packageUnit: true },
      orderBy: [{ brand: { nameAr: "asc" } }, { product: { nameAr: "asc" } }, { sortOrder: "asc" }, { sku: "asc" }],
    }),
    canCost
      ? db.$queryRaw<{ v: string | null }[]>`SELECT SUM("quantityLeft" * "unitCost")::text AS v FROM ${tbl("InventoryLot")} WHERE "organizationId" = ${orgId} AND "quantityLeft" > 0`
      : Promise.resolve([{ v: null }]),
  ]);
  const brandList = await db.brand.findMany({ where: { organizationId: orgId, id: { in: brandRows.map((b) => b.brandId).filter((x): x is string => !!x) } } });
  const coll = new Intl.Collator(locale);
  const brands = brandList.map((b) => ({ id: b.id, name: ln(locale, b), n: brandRows.find((r) => r.brandId === b.id)?._count ?? 0 })).sort((a, b) => coll.compare(a.name, b.name));
  const noBrandCount = brandRows.find((r) => r.brandId === null)?._count ?? 0;
  const status = (v: (typeof variants)[number]) => {
    if (!v.trackStock) return "ok";
    const q = D(v.stockQty);
    if (q.lte(0)) return "out";
    if (v.minStock !== null && q.lte(D(v.minStock))) return "low";
    return "ok";
  };
  const rows = variants.filter((v) => !sp.status || (sp.status === "low" ? status(v) !== "ok" : status(v) === sp.status));
  const lowCount = variants.filter((v) => status(v) === "low").length;
  const outCount = variants.filter((v) => status(v) === "out").length;
  const href = (patch: Record<string, string | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ q: sp.q, brand: sp.brand, status: sp.status, ...patch })) if (v) u.set(k, v);
    return `/inventory?${u}`;
  };
  const chip = "rounded-full border px-3 py-1.5 text-sm whitespace-nowrap transition";

  return (
    <>
      <PageHeader eyebrow={t("nav.inventory")} title={t("nav.stock")} description={canManage ? t("qs.hint") : undefined}
        actions={<>
          {canManage && <Button asChild variant="gold"><Link prefetch={false} href="/inventory/receive"><PackagePlus className="size-4" />{t("nav.receive")}</Link></Button>}
          <Button asChild variant="outline"><a href="/api/export/stock"><Download className="size-4" />{t("common.exportCsv")}</a></Button>
        </>} />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        {canCost && <StatCard tone="dark" label={t("inv.value")} value={formatUsd(lotValue[0]?.v ?? 0)} />}
        <StatCard label={t("inv.low")} value={lowCount} icon={<AlertTriangle className="size-4" />} />
        <StatCard label={t("inv.out")} value={outCount} icon={<Boxes className="size-4" />} />
      </div>
      <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
        <SearchBox placeholder={t("cat.searchProducts")} className="lg:w-80" />
        <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-thin">
          <Link prefetch={false} href={href({ brand: undefined })} className={cn(chip, !sp.brand ? "border-ink-900 bg-ink-900 text-white" : "border-ivory-300 bg-ivory-50")}>{t("common.all")}</Link>
          {brands.map((b) => (
            <Link prefetch={false} key={b.id} href={href({ brand: b.id })} className={cn(chip, sp.brand === b.id ? "border-ink-900 bg-ink-900 text-white" : "border-ivory-300 bg-ivory-50")}>{b.name} <span className="num text-xs opacity-60">{b.n}</span></Link>
          ))}
          {noBrandCount > 0 && (
            <Link prefetch={false} href={href({ brand: "none" })} className={cn(chip, sp.brand === "none" ? "border-ink-900 bg-ink-900 text-white" : "border-ivory-300 bg-ivory-50")}>{t("rep.noBrand")} <span className="num text-xs opacity-60">{noBrandCount}</span></Link>
          )}
          <Link prefetch={false} href={href({ status: sp.status === "low" ? undefined : "low" })} className={cn(chip, sp.status === "low" ? "border-danger bg-danger text-white" : "border-danger/30 bg-danger-soft text-danger")}>{t("inv.low")} / {t("inv.out")}</Link>
        </div>
      </div>
      <Card>
        {rows.length === 0 ? <EmptyState icon={<Boxes className="size-6" />} title={t("common.none")} /> : (
          <Table>
            <THead>
              <tr>
                <TH>{t("cat.product")}</TH><TH>{t("cat.sku")}</TH><TH className="text-end">{t("inv.onHand")}</TH><TH className="text-end">{t("cat.minStock")}</TH>
                {canCost && <TH className="text-end">{t("common.cost")}</TH>}{canCost && <TH className="text-end">{t("inv.value")}</TH>}<TH>{t("common.status")}</TH>{canManage && <TH className="text-end">{t("qs.update")}</TH>}
              </tr>
            </THead>
            <tbody>
              {rows.map((v) => {
                const st = status(v);
                const value = canCost && v.cost ? Decimal.max(0, D(v.stockQty)).mul(D(v.cost)) : null;
                return (
                  <TR key={v.id}>
                    <TD>
                      <Link prefetch={false} href={`/inventory/movements?variant=${v.id}`} className="hover:text-gold-700">
                        <div className="font-medium">{ln(locale, v.product)}</div>
                        <div className="text-xs text-muted">{[v.brand ? ln(locale, v.brand) : null, variantLabel(locale, v)].filter(Boolean).join(" · ") || ln(locale, v.product.category)}</div>
                      </Link>
                    </TD>
                    <TD className="num text-xs text-muted">{v.sku}</TD>
                    <TD className={cn("num text-end font-semibold", st === "out" && "text-danger", st === "low" && "text-warn")}>{D(v.stockQty).toString()} <span className="text-xs font-normal text-muted">{v.unit.code}</span></TD>
                    <TD className="num text-end text-muted">{v.minStock ? D(v.minStock).toString() : "—"}</TD>
                    {canCost && <TD className="num text-end text-muted">{v.cost ? formatUsd(v.cost) : "—"}</TD>}
                    {canCost && <TD className="num text-end">{value ? formatUsd(value) : "—"}</TD>}
                    <TD><Badge tone={st === "ok" ? "success" : st === "low" ? "warn" : "danger"}>{t(`inv.${st}`)}</Badge></TD>
                    {canManage && (
                      <TD>
                        <QuickStockButtons canCost={canCost} item={{
                          id: v.id, name: ln(locale, v.product), sub: variantLabel(locale, v) || "", stock: D(v.stockQty).toString(),
                          unit: v.unit.code, decimals: v.unit.allowsDecimal, cost: v.cost ? D(v.cost).toString() : null,
                        }} />
                      </TD>
                    )}
                  </TR>
                );
              })}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
