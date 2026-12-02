import { db } from "@/lib/db";
import { requirePageOrgUser } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";
import { ln } from "@/lib/i18n";
import { D } from "@/lib/money";
import { variantLabel } from "@/server/queries";
import { PageHeader } from "@/components/ui/card";
import { LabelsPicker, type LabelRow } from "@/components/labels/labels-picker";

export const metadata = { title: "Barcode labels" };

export default async function LabelsPage() {
  const user = await requirePageOrgUser("catalog.manage");
  const { t, locale } = await getI18n();
  const orgId = user.organizationId;
  const [categories, variants] = await Promise.all([
    db.category.findMany({ where: { organizationId: orgId }, orderBy: { sortOrder: "asc" } }),
    db.productVariant.findMany({
      where: { organizationId: orgId, active: true },
      include: { product: true, brand: true, variety: true, unit: true, packageUnit: true, barcodes: { orderBy: { createdAt: "asc" } } },
      orderBy: [{ product: { category: { sortOrder: "asc" } } }, { product: { sortOrder: "asc" } }, { sortOrder: "asc" }, { sku: "asc" }],
    }),
  ]);
  const rows: LabelRow[] = variants.map((v) => ({
    id: v.id, name: ln(locale, v.product), sub: variantLabel(locale, v), categoryId: v.product.categoryId, sku: v.sku,
    barcode: v.barcodes[0]?.code ?? null, price: v.price ? D(v.price).toString() : null, perKg: v.sellMode === "WEIGHT", unit: v.unit.code,
    search: [v.product.nameAr, v.product.nameEn, v.brand?.nameAr, v.brand?.nameEn, v.sku, ...v.barcodes.map((b) => b.code)].filter(Boolean).join(" ").toLowerCase(),
  }));
  return (
    <>
      <PageHeader eyebrow={t("nav.products")} title={t("bc.title")} description={t("bc.description")} />
      <LabelsPicker rows={rows} categories={categories.map((c) => ({ id: c.id, name: ln(locale, c) }))} />
    </>
  );
}
