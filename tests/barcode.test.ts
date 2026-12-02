import { describe, expect, it } from "vitest";
import { ean13CheckDigit, isValidEan13, storeEan13, ean13Modules, code128Modules } from "../src/lib/barcode";

describe("barcodes", () => {
  it("computes EAN-13 check digits of real products", () => {
    expect(ean13CheckDigit("400638133393")).toBe(1); // 4006381333931
    expect(ean13CheckDigit("590123412345")).toBe(7); // 5901234123457
    expect(isValidEan13("5901234123457")).toBe(true);
    expect(isValidEan13("5901234123458")).toBe(false);
  });
  it("builds in-store codes in the 200 range", () => {
    const c = storeEan13(1);
    expect(c).toMatch(/^200000000001\d$/);
    expect(isValidEan13(c)).toBe(true);
  });
  it("encodes EAN-13 to 95 modules with guards", () => {
    const m = ean13Modules("5901234123457");
    expect(m).toHaveLength(95);
    expect(m.startsWith("101")).toBe(true);
    expect(m.slice(45, 50)).toBe("01010");
    expect(m.endsWith("101")).toBe(true);
  });
  it("encodes Code 128-B with start, checksum and stop", () => {
    const m = code128Modules("AB-12");
    expect(m.startsWith("11010010000")).toBe(true);
    expect(m.endsWith("1100011101011")).toBe(true);
    expect(m.length).toBe(11 * 7 + 13);
  });
});
