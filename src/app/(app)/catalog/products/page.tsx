import Link from "next/link";
import { Download, List } from "lucide-react";
import { db } from "@/lib/db";
import { requirePageOrgUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { getI18n } from "@/lib/i18n/server";
import { ln } from "@/lib/i18n";
import { PageHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ImportCsvButton } from "@/components/catalog/import-csv";
import { BrandSheet, type SheetItem, type SheetOptions } from "@/components/catalog/brand-sheet";
import { ProductsListView } from "./list-view";

export const metadata = { title: "Products" };

type SP = { q?: string; category?: string; setup?: string; defaults?: string; view?: string };

/** Products = one sheet-like page: brand chips on top, every item of that brand below with editable cells. */
export default async function ProductsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  if (sp.view === "list") return <ProductsListView searchParams={Promise.resolve(sp)} />;

  const user = await requirePageOrgUser("catalog.manage");
  const { t, locale } = await getI18n();
  const canCost = can(user.role, "catalog.costs");
  const canStock = can(user.role, "inventory.manage");
  const [categories, brands, units, variants] = await Promise.all([
    db.category.findMany({ where: { organizationId: user.organizationId }, orderBy: { sortOrder: "asc" } }),
    db.brand.findMany({ where: { organizationId: user.organizationId, active: true } }),
    db.unit.findMany({ where: { organizationId: user.organizationId, active: true } }),
    db.productVariant.findMany({
      where: { organizationId: user.organizationId },
      include: { product: { include: { category: true } }, brand: true, unit: true, barcodes: { orderBy: { createdAt: "asc" }, take: 1 } },
    }),
  ]);

  const items: SheetItem[] = variants.map((v) => ({
    id: v.id,
    productId: v.productId,
    sku: v.sku,
    name: ln(locale, v.product),
    label: (locale === "ar" ? v.labelAr ?? v.labelEn : v.labelEn ?? v.labelAr) ?? "",
    category: ln(locale, v.product.category),
    brandId: v.brandId,
    brand: v.brand ? ln(locale, v.brand) : null,
    unit: ln(locale, v.unit),
    barcode: v.barcodes[0]?.code ?? "",
    price: v.price === null ? "" : v.price.toString(),
    cost: canCost && v.cost !== null ? v.cost.toString() : "",
    stock: v.stockQty.toString(),
    isDefault: v.priceIsDefault,
    nameAr: v.product.nameAr,
    labelAr: v.labelAr ?? "",
    categoryId: v.product.categoryId,
    unitId: v.unitId,
    active: v.active && v.product.active,
  }));
  const coll = new Intl.Collator(locale === "ar" ? "ar" : "en");
  const opt = (xs: { id: string; nameAr: string; nameEn: string }[]) =>
    xs.map((x) => ({ id: x.id, name: ln(locale, x) })).sort((a, b) => coll.compare(a.name, b.name));
  const options: SheetOptions = { brands: opt(brands), categories: categories.filter((c) => c.active).map((c) => ({ id: c.id, name: ln(locale, c) })), units: opt(units) };

  return (
    <>
      <PageHeader
        eyebrow={t("nav.catalog")} title={t("cat.products")}
        description={t("cat.sheetHint")}
        actions={
          <>
            <Button asChild variant="outline"><Link prefetch={false} href="/catalog/products?view=list"><List className="size-4" />{t("cat.listView")}</Link></Button>
            <Button asChild variant="outline"><a href="/api/export/sheet?scope=all"><Download className="size-4" />Excel</a></Button>
            <ImportCsvButton />
          </>
        }
      />
      <BrandSheet items={items} canCost={canCost} canStock={canStock} locale={locale} options={options} />
    </>
  );
}
