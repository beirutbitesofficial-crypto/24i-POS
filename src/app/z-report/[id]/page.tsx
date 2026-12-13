import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { requirePageOrgUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { getI18n } from "@/lib/i18n/server";
import { D, formatLbp, formatUsd } from "@/lib/money";
import { shiftReport } from "@/server/services/shift-report";
import { getSettings } from "@/server/context";
import { AutoPrint } from "@/app/receipt/[id]/auto-print";

export const metadata = { title: "Z report" };

/** Shift Z report laid out for the thermal receipt printer: solid black, large type, paper width. */
export default async function ZReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ autoprint?: string }> }) {
  const user = await requirePageOrgUser("pos.sell");
  const { t, locale } = await getI18n();
  const { id } = await params;
  const sp = await searchParams;
  const shift = await db.cashShift.findFirst({
    where: { id, organizationId: user.organizationId, ...(can(user.role, "shifts.manage") ? {} : { userId: user.id }) },
    include: { user: { select: { name: true } } },
  });
  if (!shift) notFound();
  const s = await getSettings(user.organizationId);
  const r = await shiftReport(shift.id);
  const b = r.expected.breakdown;
  const dt = (d: Date) => d.toLocaleString(locale === "ar" ? "ar-LB" : "en-GB", { dateStyle: "short", timeStyle: "short" });
  const L = (v: { toString(): string }) => formatLbp(v, locale);
  const expUsd = shift.expectedUsd ?? r.expected.usd;
  const expLbp = shift.expectedLbp ?? r.expected.lbp;
  const vu = shift.countedUsd !== null ? D(shift.countedUsd).minus(D(expUsd)) : null;
  const vl = shift.countedLbp !== null ? D(shift.countedLbp).minus(D(expLbp)) : null;
  const rows: [string, string, string][] = [
    [t("shift.opening"), formatUsd(b.openingUsd), L(b.openingLbp)],
    [t("shift.cashSales"), formatUsd(b.salesUsd), L(b.salesLbp)],
    [t("shift.changeGiven"), `−${formatUsd(b.changeUsd)}`, `−${L(b.changeLbp)}`],
    [t("shift.cashIn"), formatUsd(b.inUsd), L(b.inLbp)],
    [t("shift.cashOut"), `−${formatUsd(b.outUsd)}`, `−${L(b.outLbp)}`],
    [t("shift.refundsPaid"), `−${formatUsd(b.refundsUsd)}`, `−${L(b.refundsLbp)}`],
  ];
  const width = s.paperWidthMm === 58 ? "48mm" : "72mm";
  const Line = () => <div className="my-2 border-t-2 border-dashed border-black" />;
  const Row = ({ k, v, bold }: { k: string; v: React.ReactNode; bold?: boolean }) => (
    <div className={`flex justify-between gap-2 ${bold ? "font-extrabold" : ""}`}><span>{k}</span><span className="num text-end">{v}</span></div>
  );
  return (
    <>
      <style>{`
        @page { size: ${s.paperWidthMm}mm auto; margin: 0; }
        html, body { background: #fff !important; }
        .zr { width: ${width}; margin: 0 auto; padding: 4mm 0 8mm; font-size: 13px; line-height: 1.4; font-weight: 600; color: #000; }
        .zr * { color: #000 !important; opacity: 1 !important; }
        @media screen { body { background: #eee !important; } .zr { background: #fff; padding: 6mm 4mm; margin: 16px auto; box-shadow: 0 2px 12px rgba(0,0,0,.15); } }
      `}</style>
      <div className="zr font-sans">
        <div className="text-center text-[16px] font-extrabold">{s.storeName}</div>
        <div className="mt-1 text-center text-[15px] font-extrabold">{t("shift.zReport")} <span className="num">#{shift.number}</span></div>
        <Line />
        <Row k={t("sales.cashier")} v={shift.user.name} />
        <Row k={t("shift.opened")} v={dt(shift.openedAt)} />
        <Row k={t("shift.closedAt")} v={shift.closedAt ? dt(shift.closedAt) : t("common.open")} />
        <Line />
        {rows.map(([k, u, l]) => (
          <div key={k} className="mb-1">
            <div>{k}</div>
            <div className="num flex justify-between"><span>{u}</span><span>{l}</span></div>
          </div>
        ))}
        <Line />
        <div className="font-extrabold">{t("shift.expected")}</div>
        <div className="num flex justify-between text-[15px] font-extrabold"><span>{formatUsd(expUsd)}</span><span>{L(expLbp)}</span></div>
        {shift.closedAt && <>
          <div className="mt-1">{t("shift.counted")}</div>
          <div className="num flex justify-between"><span>{formatUsd(shift.countedUsd ?? 0)}</span><span>{L(shift.countedLbp ?? 0)}</span></div>
          <div className="mt-1 font-extrabold">{t("shift.variance")}</div>
          <div className="num flex justify-between font-extrabold"><span>{vu ? formatUsd(vu) : "—"}</span><span>{vl ? L(vl) : "—"}</span></div>
        </>}
        <Line />
        <Row k={t("shift.salesCount")} v={r.salesCount} />
        <Row k={t("rep.netSales")} v={formatUsd(r.salesTotal)} bold />
        <Row k={t("rep.discounts")} v={formatUsd(r.discounts)} />
        {r.nonCash.map((n) => <Row key={n.method + n.currency} k={`${n.method === "CARD" ? t("pos.card") : t("pos.transfer")} ${n.currency}`} v={n.currency === "USD" ? formatUsd(n.amount) : L(n.amount)} />)}
        <Row k={`${t("rep.refunds")} (${r.refundsCount})`} v={formatUsd(r.refundsTotal)} />
        {r.moves.length > 0 && <>
          <Line />
          {r.moves.map((m) => <Row key={m.id} k={`${m.direction === "IN" ? t("shift.cashIn") : t("shift.cashOut")} · ${m.reason}`} v={m.currency === "USD" ? formatUsd(m.amount) : L(m.amount)} />)}
        </>}
        {shift.closingNote && <><Line /><div>{shift.closingNote}</div></>}
        <div className="mt-3 text-center text-[10px]" dir="ltr">24i POS</div>
      </div>
      <AutoPrint enabled={sp.autoprint === "1"} />
    </>
  );
}
