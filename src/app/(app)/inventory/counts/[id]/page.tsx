import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, FileSpreadsheet } from "lucide-react";
import { db } from "@/lib/db";
import { requirePageOrgUser } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";
import { ln } from "@/lib/i18n";
import { Badge, PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { CountSheet } from "@/components/inventory/count-sheet";

export default async function CountPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requirePageOrgUser("inventory.manage");
  const { t, locale } = await getI18n();
  const { id } = await params;
  const count = await db.stockCount.findFirst({
    where: { id, organizationId: user.organizationId },
    include: { items: { include: { variant: { include: { product: { include: { category: true } }, brand: true, variety: true, unit: true, packageUnit: true } } } } },
  });
  if (!count) notFound();
  const coll = new Intl.Collator(locale);
  const items = count.items
    .map((i) => {
      const v = i.variant;
      const size = v.packageSize ? `${Number(v.packageSize)} ${v.packageUnit?.code ?? ""}`.trim() : "";
      return {
        variantId: i.variantId, sku: v.sku,
        name: ln(locale, v.product),
        sub: [v.variety && ln(locale, v.variety), locale === "ar" ? v.labelAr || v.labelEn : v.labelEn || v.labelAr, size].filter(Boolean).join(" · "),
        brand: v.brand ? ln(locale, v.brand) : null,
        category: ln(locale, v.product.category), catOrder: v.product.category.sortOrder,
        unitCode: v.unit.code, decimals: v.unit.allowsDecimal,
        expected: i.expectedQty.toString(), current: v.stockQty.toString(), counted: i.countedQty?.toString() ?? null,
      };
    })
    .sort((a, b) => a.catOrder - b.catOrder || coll.compare(a.category, b.category) || (a.brand ? 0 : 1) - (b.brand ? 0 : 1)
      || coll.compare(a.brand ?? "", b.brand ?? "") || coll.compare(a.name, b.name) || coll.compare(a.sub, b.sub));
  return (
    <>
      <Link prefetch={false} href="/inventory/counts" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-fg"><ArrowLeft className="size-4 rtl:rotate-180" />{t("inv.counts")}</Link>
      <PageHeader eyebrow={t("inv.counts")} title={count.createdAt.toLocaleString(locale === "ar" ? "ar-LB" : "en-GB")}
        actions={<div className="flex items-center gap-2">
          <Button asChild variant="outline" size="sm"><a href={`/api/export/count/${count.id}`}><FileSpreadsheet className="size-4" />{t("inv.countExcel")}</a></Button>
          <Badge tone={count.status === "OPEN" ? "gold" : count.status === "POSTED" ? "success" : "neutral"}>{t(`inv.countStatus.${count.status}` as "inv.countStatus.OPEN")}</Badge>
        </div>} />
      <CountSheet countId={count.id} open={count.status === "OPEN"} notes={count.notes ?? ""} items={items.map(({ catOrder: _c, ...i }) => i)} />
    </>
  );
}
