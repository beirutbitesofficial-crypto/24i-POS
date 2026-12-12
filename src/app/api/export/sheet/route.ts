import { NextResponse, type NextRequest } from "next/server";
import { AuthError, requireOrgUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { audit } from "@/server/audit";
import { buildCatalogSheet } from "@/server/services/catalog-sheet";

/** Fill-in Excel sheet: ?scope=missing (default) lists only items missing something; ?scope=all lists every active item. */
export async function GET(req: NextRequest) {
  try {
    const user = await requireOrgUser("catalog.manage");
    const scope = req.nextUrl.searchParams.get("scope") === "all" ? "all" : "missing";
    // ?brand=<id> limits to one brand; ?brand=__none to items without a brand
    const b = req.nextUrl.searchParams.get("brand");
    const brandId = b === null || b === "" ? undefined : b === "__none" ? null : b;
    const { buffer, rows } = await buildCatalogSheet(user.organizationId, scope, can(user.role, "catalog.costs"), brandId);
    await audit({ organizationId: user.organizationId, userId: user.id, action: "export.sheet", details: { scope, rows, brand: b ?? null } });
    const name = `24i-${scope === "all" ? "items" : "missing"}-${new Date().toISOString().slice(0, 10)}.xlsx`;
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof AuthError) return NextResponse.json({ error: e.message }, { status: e.status });
    console.error(e);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}
