"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, CameraOff } from "lucide-react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";

/**
 * Scan a barcode with the phone / tablet / laptop camera — for shops with no USB scanner.
 * The decoder (ZXing, pure JS) is loaded only when the dialog opens. Camera access needs HTTPS (or localhost).
 */
export function CameraScanner({ open, onClose, onCode }: { open: boolean; onClose: () => void; onCode: (code: string) => void }) {
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const cb = useRef(onCode);
  cb.current = onCode;

  useEffect(() => {
    if (!open) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    setError(null);
    setReady(false);
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setError(t("scan.noCamera")); return; }
      try {
        const [{ BrowserMultiFormatReader }, { DecodeHintType, BarcodeFormat }] = await Promise.all([import("@zxing/browser"), import("@zxing/library")]);
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.ITF,
        ]);
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 120 });
        if (cancelled || !video.current) return;
        const controls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
          video.current,
          (result, _err, ctl) => {
            if (!result) return;
            ctl.stop();
            navigator.vibrate?.(60);
            cb.current(result.getText());
          },
        );
        if (cancelled) { controls.stop(); return; }
        stop = () => controls.stop();
        setReady(true);
      } catch (e) {
        const name = (e as { name?: string })?.name;
        setError(name === "NotAllowedError" ? t("scan.denied") : name === "NotFoundError" ? t("scan.noCamera") : t("scan.failed"));
      }
    })();
    return () => { cancelled = true; stop?.(); };
  }, [open, t]);

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()} size="sm" title={t("scan.title")} description={t("scan.hint")}>
      <div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-black">
        <video ref={video} muted playsInline className={cn("size-full object-cover", !ready && "opacity-0")} />
        {ready && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <div className="relative h-1/3 w-4/5 rounded-lg border-2 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]">
              <div className="scan-line absolute inset-x-2 h-0.5 rounded bg-gold-400 shadow-[0_0_12px_var(--color-gold-400)]" />
            </div>
          </div>
        )}
        {!ready && !error && <div className="absolute inset-0 grid place-items-center text-sm text-white/80"><Camera className="size-8 animate-pulse" /></div>}
        {error && (
          <div className="absolute inset-0 grid place-items-center p-6 text-center text-sm text-white">
            <div><CameraOff className="mx-auto mb-3 size-8 text-white/70" />{error}</div>
          </div>
        )}
      </div>
      <Button variant="ghost" className="mt-3 w-full" onClick={onClose}>{t("common.cancel")}</Button>
    </Dialog>
  );
}

/** Small camera button that opens the scanner. */
export function CameraScanButton({ onCode, className, label }: { onCode: (code: string) => void; className?: string; label?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title={t("scan.button")} aria-label={t("scan.button")}
        className={cn("inline-flex items-center justify-center gap-1.5 rounded-lg border border-gold-300 bg-gold-50 text-gold-700 transition hover:border-gold-500 active:scale-95", label ? "h-9 px-3 text-sm font-medium" : "size-10", className)}>
        <Camera className="size-5" />{label && t("scan.button")}
      </button>
      <CameraScanner open={open} onClose={() => setOpen(false)} onCode={(c) => { setOpen(false); onCode(c); }} />
    </>
  );
}
