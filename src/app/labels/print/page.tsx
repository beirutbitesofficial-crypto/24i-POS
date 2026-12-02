import { db } from "@/lib/db";
import { requirePageOrgUser } from "@/lib/auth";
import { getI18n } from "@/lib/i18n/server";
import { ln } from "@/lib/i18n";
import { D, formatLbp, formatUsd, usdToLbp, type RoundingMode } from "@/lib/money";
import { variantLabel } from "@/server/queries";
import { BarcodeSvg } from "@/components/labels/barcode-svg";
import { AutoPrint } from "@/app/receipt/[id]/auto-print";

export const metadata = { title: "Labels" };

const SIZES: Record<string, { w: number; h: number | null }> = {
  "40x30": { w: 40, h: 30 }, "50x30": { w: 50, h: 30 }, "58x40": { w: 58, h: 40 }, receipt80: { w: 72, h: null },
};

export default async function LabelsPrintPage({ searchParams }: { searchParams: Promise<{ size?: string; price?: string; i?: string }> }) {
  const user = await requirePageOrgUser("catalog.manage");
  const { locale, dir } = await getI18n();
  const sp = await searchParams;
  const size = SIZES[sp.size ?? ""] ?? SIZES["40x30"];
  const showPrice = sp.price !== "0";
  const wanted = (sp.i ?? "").split(",").map((p) => p.split(".")).filter(([id, n]) => id && Number(n) > 0)
    .map(([id, n]) => ({ id, n: Math.min(500, Math.floor(Number(n))) })).slice(0, 300);

  const [settings, variants] = await Promise.all([
    db.storeSettings.findUniqueOrThrow({ where: { organizationId: user.organizationId } }),
    db.productVariant.findMany({
      where: { organizationId: user.organizationId, id: { in: wanted.map((w) => w.id) } },
      include: { product: true, brand: true, variety: true, unit: true, packageUnit: true, barcodes: { orderBy: { createdAt: "asc" }, take: 1 } },
    }),
  ]);
  const labels = wanted.flatMap(({ id, n }) => {
    const v = variants.find((x) => x.id === id);
    if (!v || !v.barcodes[0]) return [];
    const price = v.price ? D(v.price) : null;
    const item = {
      name: ln(locale, v.product), sub: variantLabel(locale, v), code: v.barcodes[0].code,
      usd: price ? `${formatUsd(price)}${v.sellMode === "WEIGHT" ? `/${v.unit.code}` : ""}` : null,
      lbp: price && settings.receiptShowLbp ? formatLbp(usdToLbp(price, settings.exchangeRate, settings.lbpRounding, settings.lbpRoundingMode as RoundingMode), locale) : null,
    };
    return Array.from({ length: n }, () => item);
  });
  const store = locale === "ar" ? settings.storeNameAr || settings.storeName : settings.storeName;
  const big = size.w >= 50;

  return (
    <div dir={dir}>
      <style>{`
        @page { size: ${size.h ? `${size.w}mm ${size.h}mm` : "80mm auto"}; margin: 0; }
        html, body { background: #fff !important; color: #000 !important; margin: 0; }
        .lbl { width: ${size.w}mm; ${size.h ? `height: ${size.h}mm;` : "padding: 3mm 0 4mm; border-bottom: 1px dashed #000;"}
               box-sizing: border-box; padding-inline: 1.5mm; padding-block: ${size.h ? "1.2mm" : "3mm"}; display: flex; flex-direction: column;
               overflow: hidden; page-break-after: always; break-after: page; color: #000; font-family: inherit; margin: 0 auto; }
        .lbl * { color: #000 !important; }
        @media screen { body { background: #e5e7eb !important; padding: 16px; } .sheet { display: flex; flex-wrap: wrap; gap: 8px; justify-content: center; }
          .lbl { background: #fff; box-shadow: 0 1px 4px rgba(0,0,0,.2); margin: 0; page-break-after: auto; } }
      `}</style>
      <div className="sheet">
        {labels.map((l, i) => (
          <div key={i} className="lbl">
            <div style={{ fontSize: big ? 7.5 : 6.5, lineHeight: 1.1, opacity: 0.8 }} className="truncate">{store}</div>
            <div style={{ fontSize: big ? 11 : 9.5, fontWeight: 700, lineHeight: 1.15 }} className="line-clamp-1">{l.name}</div>
            {l.sub && <div style={{ fontSize: big ? 8 : 7, lineHeight: 1.15 }} className="truncate">{l.sub}</div>}
            <div className="mt-auto" dir="ltr">
              <BarcodeSvg code={l.code} className="block w-full" quiet={6} />
              <div className="num flex items-baseline justify-between" style={{ fontSize: big ? 8 : 7, letterSpacing: "0.08em", lineHeight: 1.2 }}>
                <span>{l.code}</span>
                {showPrice && l.usd && <span style={{ fontSize: big ? 11 : 9.5, fontWeight: 800, letterSpacing: 0 }}>{l.usd}</span>}
              </div>
              {showPrice && l.lbp && <div className="num text-end" style={{ fontSize: big ? 7.5 : 6.5, lineHeight: 1.1 }}>{l.lbp}</div>}
            </div>
          </div>
        ))}
      </div>
      <style>{`.lbl svg { height: ${size.h ? (size.h >= 40 ? 13 : 8.5) : 12}mm; }`}</style>
      <AutoPrint enabled={labels.length > 0} />
    </div>
  );
}
