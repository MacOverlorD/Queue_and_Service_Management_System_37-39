import { execSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PrismaClient } from "@prisma/client";

// TEST-F12-11 / AC-F12-11 (migration part): build a database as it was at v0.2.0-rc1 (every migration before F-12a),
// fill it with entries in every status, apply the F-12a migration, and check that nothing was lost or changed.
const F12_MIGRATION = "20261210150000_f12a_counters";
const SCRATCH_DB = "queue_f12_migration_scratch";
const serverDir = resolve(__dirname, "../..");
const baseUrl = new URL(process.env.DATABASE_URL!);
const urlFor = (db: string) => {
  const u = new URL(baseUrl.toString());
  u.pathname = `/${db}`;
  return u.toString();
};

let admin: PrismaClient;
let scratch: PrismaClient;
let tmp: string;

function deploy(migrations: string[]) {
  const dir = mkdtempSync(join(tmpdir(), "f12-mig-"));
  mkdirSync(join(dir, "migrations"));
  cpSync(join(serverDir, "prisma/schema.prisma"), join(dir, "schema.prisma"));
  cpSync(join(serverDir, "prisma/migrations/migration_lock.toml"), join(dir, "migrations/migration_lock.toml"));
  for (const m of migrations) cpSync(join(serverDir, "prisma/migrations", m), join(dir, "migrations", m), { recursive: true });
  execSync(`npx prisma migrate deploy --schema "${join(dir, "schema.prisma")}"`, {
    cwd: serverDir,
    env: { ...process.env, DATABASE_URL: urlFor(SCRATCH_DB) },
    stdio: "pipe",
  });
  rmSync(dir, { recursive: true, force: true });
}

beforeAll(async () => {
  admin = new PrismaClient({ datasourceUrl: urlFor("postgres") });
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${SCRATCH_DB}`);
  await admin.$executeRawUnsafe(`CREATE DATABASE ${SCRATCH_DB}`);
  scratch = new PrismaClient({ datasourceUrl: urlFor(SCRATCH_DB) });
}, 120_000);
afterAll(async () => {
  await scratch?.$disconnect();
  await admin?.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${SCRATCH_DB}`);
  await admin?.$disconnect();
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

describe("TEST-F12-11 / AC-F12-11: the F-12a migration keeps existing data", () => {
  test("every queue gets Counter 1; CALLED/SERVING entries are at it; numbers and statuses do not change", async () => {
    const all = readdirSync(join(serverDir, "prisma/migrations")).filter((m) => /^\d/.test(m)).sort();
    expect(all).toContain(F12_MIGRATION);
    deploy(all.filter((m) => m !== F12_MIGRATION)); // the database as at v0.2.0-rc1

    await scratch.$executeRawUnsafe(`INSERT INTO "User" (name, email, "passwordHash", role) VALUES
      ('Op', 'op@example.test', 'x', 'OPERATOR'), ('C1', 'c1@example.test', 'x', 'CUSTOMER'), ('C2', 'c2@example.test', 'x', 'CUSTOMER'),
      ('C3', 'c3@example.test', 'x', 'CUSTOMER'), ('C4', 'c4@example.test', 'x', 'CUSTOMER'), ('C5', 'c5@example.test', 'x', 'CUSTOMER'),
      ('C6', 'c6@example.test', 'x', 'CUSTOMER')`);
    await scratch.$executeRawUnsafe(`INSERT INTO "Queue" (name, "serviceName", "lastNumber") VALUES ('Q1', 'S', 6), ('Q2', 'S', 1)`);
    await scratch.$executeRawUnsafe(`INSERT INTO "QueueEntry" ("queueId", "customerId", number, status)
      SELECT q.id, u.id, v.n, v.s::"EntryStatus" FROM (VALUES
        ('Q1', 'c1@example.test', 1, 'COMPLETED'), ('Q1', 'c2@example.test', 2, 'CANCELLED'), ('Q1', 'c3@example.test', 3, 'NO_SHOW'),
        ('Q1', 'c4@example.test', 4, 'SERVING'), ('Q1', 'c5@example.test', 5, 'WAITING'), ('Q1', 'c6@example.test', 6, 'WAITING'),
        ('Q2', 'c1@example.test', 1, 'CALLED')) AS v(q, email, n, s)
      JOIN "Queue" q ON q.name = v.q JOIN "User" u ON u.email = v.email`);
    const before = await scratch.$queryRawUnsafe<{ id: number; number: number; status: string }[]>(
      `SELECT id, number, status::text FROM "QueueEntry" ORDER BY "queueId", number`,
    );

    deploy(all); // apply F-12a on top

    const after = await scratch.$queryRawUnsafe<{ id: number; number: number; status: string; counterName: string | null }[]>(
      `SELECT e.id, e.number, e.status::text, c.name AS "counterName" FROM "QueueEntry" e LEFT JOIN "Counter" c ON c.id = e."counterId" ORDER BY e."queueId", e.number`,
    );
    expect(after.map(({ id, number, status }) => ({ id, number, status }))).toEqual(before);
    expect(after.map((e) => e.counterName)).toEqual([null, null, null, "Counter 1", null, null, "Counter 1"]);
    const counters = await scratch.$queryRawUnsafe<{ queue: string; name: string }[]>(
      `SELECT q.name AS queue, c.name FROM "Counter" c JOIN "Queue" q ON q.id = c."queueId" ORDER BY q.name`,
    );
    expect(counters).toEqual([{ queue: "Q1", name: "Counter 1" }, { queue: "Q2", name: "Counter 1" }]);
    // The D-13 index from the first migration survives (checked: F-12a drops nothing).
    const indexes = await scratch.$queryRawUnsafe<{ indexname: string }[]>(`SELECT indexname FROM pg_indexes WHERE tablename = 'QueueEntry'`);
    expect(indexes.map((i) => i.indexname)).toEqual(
      expect.arrayContaining(["QueueEntry_one_active_per_customer_queue", "QueueEntry_one_active_per_counter"]),
    );
  }, 180_000);
});
