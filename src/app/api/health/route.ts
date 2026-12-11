import net from "node:net";
import dns from "node:dns/promises";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { BUILD } from "@/lib/build-info";

export const dynamic = "force-dynamic";

/** Time a bare TCP connect (one network round-trip) to host:port. No data is sent. */
function tcpMs(host: string, port: number): Promise<number | null> {
  return new Promise((resolve) => {
    const t = Date.now();
    const s = net.connect({ host, port });
    const done = (v: number | null) => { s.destroy(); resolve(v); };
    s.setTimeout(5000, () => done(null));
    s.once("connect", () => done(Date.now() - t));
    s.once("error", () => done(null));
  });
}

export async function GET(req: Request) {
  const started = Date.now();
  try {
    await db.$queryRaw`SELECT 1`;
    const raw = Date.now() - started;
    // Also exercise a normal model query with relations (same path as login)
    const t2 = Date.now();
    await db.organization.findFirst({ select: { id: true, settings: { select: { defaultLanguage: true } } } });
    const body: Record<string, unknown> = { ok: true, build: BUILD, dbMs: raw, modelMs: Date.now() - t2 };

    // ?diag=1 → where does the time go: network distance to the database vs. the database itself
    if (new URL(req.url).searchParams.get("diag") === "1") {
      const seq: number[] = [];
      for (let i = 0; i < 3; i++) { const t = Date.now(); await db.$queryRaw`SELECT 1`; seq.push(Date.now() - t); }
      let dbHost = "", dbPort = 5432;
      try { const u = new URL(process.env.DATABASE_URL ?? ""); dbHost = u.hostname; dbPort = Number(u.port || 5432); } catch { /* ignore */ }
      const td = Date.now();
      const dnsOk = dbHost ? await dns.lookup(dbHost).then(() => true, () => false) : false;
      body.diag = {
        selectSeqMs: seq,
        dnsMs: dnsOk ? Date.now() - td : null,
        tcpDbMs: dbHost ? [await tcpMs(dbHost, dbPort), await tcpMs(dbHost, dbPort)] : null,
        tcpCloudflareMs: await tcpMs("1.1.1.1", 443),
        tcpFrankfurtMs: await tcpMs("ec2.eu-central-1.amazonaws.com", 443),
        tcpVirginiaMs: await tcpMs("ec2.us-east-1.amazonaws.com", 443),
        tcpSingaporeMs: await tcpMs("ec2.ap-southeast-1.amazonaws.com", 443),
        pooler: dbPort === 6543 ? "transaction" : dbPort === 5432 ? "session/direct" : String(dbPort),
        poolSize: process.env.DB_POOL_SIZE ?? (dbPort === 6543 ? "8" : "3"),
      };
    }
    return NextResponse.json(body);
  } catch (e) {
    return NextResponse.json({ ok: false, build: BUILD, error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }, { status: 503 });
  }
}
