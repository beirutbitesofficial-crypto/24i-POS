import { barcodeModules, barRects } from "@/lib/barcode";

/** Crisp vector barcode (EAN-13 for 13-digit codes, Code 128 for anything else). Server- and client-safe. */
export function BarcodeSvg({ code, className, quiet = 9 }: { code: string; className?: string; quiet?: number }) {
  let modules: string;
  try { modules = barcodeModules(code).modules; } catch { return <span className={className}>{code}</span>; }
  const width = modules.length + quiet * 2;
  return (
    <svg viewBox={`0 0 ${width} 50`} preserveAspectRatio="none" className={className} shapeRendering="crispEdges" role="img" aria-label={code}>
      <rect width={width} height="50" fill="#fff" />
      {barRects(modules).map((r) => <rect key={r.x} x={r.x + quiet} y="0" width={r.w} height="50" fill="#000" />)}
    </svg>
  );
}
