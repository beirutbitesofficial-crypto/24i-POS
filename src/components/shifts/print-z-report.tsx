"use client";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n/client";

/** Prints the shift's thermal-width Z report through a hidden iframe, like a sale receipt. */
export function PrintZReport({ shiftId }: { shiftId: string }) {
  const { t } = useI18n();
  const print = () => {
    const frame = document.createElement("iframe");
    Object.assign(frame.style, { position: "fixed", width: "0", height: "0", border: "0", right: "0", bottom: "0" });
    frame.src = `/z-report/${shiftId}?autoprint=1`;
    document.body.appendChild(frame);
    setTimeout(() => frame.remove(), 60_000);
  };
  return <Button variant="outline" className="no-print" onClick={print}><Printer className="size-4" />{t("common.print")}</Button>;
}
