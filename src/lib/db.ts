import { Prisma, PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * Keep each app process's connection pool small. Hosts like Hostinger may run several
 * Node processes (and briefly two generations during a redeploy); with Supabase's pooler
 * the total must stay under the plan's client limit. Override with DB_POOL_SIZE if needed.
 */
function datasourceUrl(): string | undefined {
  const raw = process.env.DATABASE_URL;
  if (!raw) return undefined;
  try {
    const u = new URL(raw);
    // The transaction pooler (6543) accepts ~200 clients, so pages can run their queries in
    // parallel (8); the session pooler/direct (5432) only ~15, so stay at 3 there.
    const txPooler = u.port === "6543";
    if (!u.searchParams.has("connection_limit")) u.searchParams.set("connection_limit", process.env.DB_POOL_SIZE ?? (txPooler ? "8" : "3"));
    if (!u.searchParams.has("pool_timeout")) u.searchParams.set("pool_timeout", "30");
    // Supabase transaction pooler (port 6543) needs pgbouncer mode (no prepared statements)
    if (txPooler && !u.searchParams.has("pgbouncer")) u.searchParams.set("pgbouncer", "true");
    return u.toString();
  } catch {
    return raw;
  }
}

function create() {
  const client = new PrismaClient({
    datasourceUrl: datasourceUrl(),
    log: process.env.DEBUG_QUERIES === "1"
      ? [{ emit: "event", level: "query" }, "warn", "error"]
      : process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
  if (process.env.DEBUG_QUERIES === "1") {
    // Diagnostic: one line per SQL round-trip (used to count queries per page)
    (client as unknown as { $on: (e: "query", cb: (ev: { duration: number; query: string }) => void) => void })
      .$on("query", (e) => console.log(`[q] t=${Date.now() % 100000} ${e.duration}ms ${e.query.slice(0, 2000).replace(/\s+/g, " ")}`));
  }
  return client;
}

export const db = globalForPrisma.prisma ?? create();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;

export type Tx = Parameters<Parameters<typeof db.$transaction>[0]>[0];

/**
 * Schema holding the app tables (from DATABASE_URL ?schema=…, default "public").
 * Prisma model queries qualify tables automatically; raw SQL must do it explicitly,
 * because poolers in transaction mode don't keep a per-connection search_path.
 */
export const DB_SCHEMA = (() => {
  try {
    const v = new URL(process.env.DATABASE_URL ?? "").searchParams.get("schema");
    return v && /^[A-Za-z_][A-Za-z0-9_]*$/.test(v) ? v : "public";
  } catch {
    return "public";
  }
})();

/** Schema-qualified table name for raw SQL: tbl("Sale") → "pos"."Sale" */
export const tbl = (name: string) => Prisma.raw(`"${DB_SCHEMA}"."${name}"`);
