import { db } from "@/lib/db";
import { requirePageOrgUser } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";
import { ln } from "@/lib/i18n";
import { D } from "@/lib/money";
import { variantLabel } from "@/server/queries";
import { PageHeader } from "@/components/ui/card";
import { LabelsPicker, type LabelRow } from "@/components/labels/labels-picker";

export const metadata = { title: "Barcode labels" };

export default async function LabelsPage({ searchParams }: { searchParams: Promise<{ brand?: string }> }) {
  const user = await requirePageOrgUser("catalog.manage");
  const { t, locale } = await getI18n();
  const orgId = user.organizationId;
  const sp = await searchParams;
  const [brands, variants] = await Promise.all([
    db.brand.findMany({ where: { organizationId: orgId, active: true } }),
    db.productVariant.findMany({
      where: { organizationId: orgId, active: true },
      include: { product: true, brand: true, variety: true, unit: true, packageUnit: true, barcodes: { orderBy: { createdAt: "asc" } } },
      orderBy: [{ brand: { nameAr: "asc" } }, { product: { nameAr: "asc" } }, { sortOrder: "asc" }, { sku: "asc" }],
    }),
  ]);
  const coll = new Intl.Collator(locale);
  const brandOpts = brands.map((b) => ({ id: b.id, name: ln(locale, b) })).sort((a, b) => coll.compare(a.name, b.name));
  const rows: LabelRow[] = variants.map((v) => ({
    id: v.id, name: ln(locale, v.product), sub: variantLabel(locale, v), brandId: v.brandId, sku: v.sku,
    barcode: v.barcodes[0]?.code ?? null, price: v.price ? D(v.price).toString() : null, perKg: v.sellMode === "WEIGHT", unit: v.unit.code,
    search: [v.product.nameAr, v.product.nameEn, v.brand?.nameAr, v.brand?.nameEn, v.sku, ...v.barcodes.map((b) => b.code)].filter(Boolean).join(" ").toLowerCase(),
  }));
  return (
    <>
      <PageHeader eyebrow={t("nav.products")} title={t("bc.title")} description={t("bc.description")} />
      <LabelsPicker rows={rows} brands={brandOpts} initialBrand={sp.brand ?? null} />
    </>
  );
}
