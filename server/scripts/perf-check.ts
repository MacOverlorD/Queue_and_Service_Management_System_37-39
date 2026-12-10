// H-06 (NFR-10): p95 latency with 200 active entries. Fails when any p95 is 500 ms or more.
//
// Local (full check):  DATABASE_URL=<a *test* database> npx tsx scripts/perf-check.ts
//   Creates its own queue and synthetic users, measures all four operations, then removes them.
// Deployed (read only): PERF_BASE_URL=https://... [PERF_EMAIL=... PERF_PASSWORD=...] npx tsx scripts/perf-check.ts
//   Measures display, and list entries when an operator account is given. Writes nothing.
// No credentials are printed.
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { PrismaClient } from "@prisma/client";
import { createApp } from "../src/app";

const CALLS = 100;
const ACTIVE = 200;
const LIMIT_MS = 500;
const TAG = `perf-${Date.now()}`;

type Result = { name: string; ms: number[] };

async function timed(result: Result, url: string, init: RequestInit = {}): Promise<Response> {
  const start = performance.now();
  const res = await fetch(url, init);
  const body = await res.arrayBuffer();
  result.ms.push(performance.now() - start);
  if (!res.ok) throw new Error(`${result.name}: HTTP ${res.status} ${Buffer.from(body).toString()}`);
  return new Response(body, { status: res.status });
}

function report(results: Result[]): boolean {
  let ok = true;
  console.log("operation      n    p50 ms   p95 ms   max ms");
  for (const { name, ms } of results) {
    const sorted = [...ms].sort((a, b) => a - b);
    const at = (p: number) => sorted[Math.ceil(p * sorted.length) - 1];
    if (at(0.95) >= LIMIT_MS) ok = false;
    const cell = (n: number) => n.toFixed(1).padStart(8);
    console.log(`${name.padEnd(12)}${String(ms.length).padStart(4)}${cell(at(0.5))} ${cell(at(0.95))} ${cell(sorted[sorted.length - 1])}`);
  }
  console.log(ok ? `PASS: every p95 is under ${LIMIT_MS} ms` : `FAIL: a p95 is ${LIMIT_MS} ms or more`);
  return ok;
}

async function deployed(base: string): Promise<boolean> {
  const display: Result = { name: "display", ms: [] };
  for (let i = 0; i < CALLS; i += 1) await timed(display, `${base}/api/queues/1/display`);
  const results = [display];
  const { PERF_EMAIL: email, PERF_PASSWORD: password } = process.env;
  if (email && password) {
    const login = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (!login.ok) throw new Error(`login failed: HTTP ${login.status}`);
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const queues = await (await fetch(`${base}/api/operator/queues`, { headers: { cookie } })).json();
    const list: Result = { name: "list", ms: [] };
    for (let i = 0; i < CALLS; i += 1) {
      await timed(list, `${base}/api/queues/${queues.queues[0].id}/entries`, { headers: { cookie } });
    }
    results.push(list);
    await fetch(`${base}/api/auth/logout`, { method: "POST", headers: { cookie } });
  }
  console.log(`target: ${base} (read only; join and call-next are not measured here)`);
  return report(results);
}

async function local(): Promise<boolean> {
  const url = process.env.DATABASE_URL ?? "";
  if (!/\/[^/?]*test[^/?]*(\?|$)/.test(url)) {
    throw new Error("refused: DATABASE_URL must point to a database whose name contains 'test'");
  }
  const prisma = new PrismaClient({ datasourceUrl: url });
  const server = createApp(prisma).listen(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const userIds: number[] = [];
  let queueId: number | undefined;

  // Synthetic users get a session row directly; their password hash can never match.
  const user = async (role: "CUSTOMER" | "OPERATOR", i: number) => {
    const row = await prisma.user.create({
      data: { name: `Perf ${i}`, email: `${TAG}-${role}-${i}@example.test`, passwordHash: "!", role },
    });
    userIds.push(row.id);
    const sid = randomBytes(32).toString("base64url");
    await prisma.session.create({ data: { id: sid, userId: row.id, expiresAt: new Date(Date.now() + 3_600_000) } });
    return { id: row.id, cookie: `sid=${sid}` };
  };

  try {
    const queue = await prisma.queue.create({ data: { name: TAG, serviceName: "Performance check", counters: { create: { name: "Counter 1" } } } });
    queueId = queue.id;
    const operator = await user("OPERATOR", 0);
    await prisma.operatorQueue.create({ data: { userId: operator.id, queueId: queue.id } });
    for (let i = 1; i <= ACTIVE; i += 1) {
      const c = await user("CUSTOMER", i);
      await prisma.queueEntry.create({ data: { queueId: queue.id, customerId: c.id, number: i } });
    }
    await prisma.queue.update({ where: { id: queue.id }, data: { lastNumber: ACTIVE } });

    const join: Result = { name: "join", ms: [] };
    const callNext: Result = { name: "call-next", ms: [] };
    const list: Result = { name: "list", ms: [] };
    const display: Result = { name: "display", ms: [] };
    const op = { headers: { cookie: operator.cookie } };

    // join and call-next alternate, so the queue stays at about 200 active entries.
    for (let i = 1; i <= CALLS; i += 1) {
      const c = await user("CUSTOMER", ACTIVE + i);
      await timed(join, `${base}/api/queues/${queue.id}/entries`, { method: "POST", headers: { cookie: c.cookie } });
      const called = await (await timed(callNext, `${base}/api/queues/${queue.id}/call-next`, { ...op, method: "POST" })).json();
      for (const step of ["start", "complete"]) {
        await fetch(`${base}/api/entries/${called.entry.id}/${step}`, { ...op, method: "POST" });
      }
      await timed(list, `${base}/api/queues/${queue.id}/entries`, op);
      await timed(display, `${base}/api/queues/${queue.id}/display`);
    }
    console.log(`target: local app and test database, ${ACTIVE} active entries`);
    return report([join, callNext, list, display]);
  } finally {
    server.close();
    if (queueId !== undefined) await prisma.queue.delete({ where: { id: queueId } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }
}

(process.env.PERF_BASE_URL ? deployed(process.env.PERF_BASE_URL) : local())
  .then((ok) => process.exit(ok ? 0 : 1))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
