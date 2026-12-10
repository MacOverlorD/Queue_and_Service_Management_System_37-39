import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import request from "supertest";
import { PrismaClient } from "@prisma/client";
import { Express } from "express";
import { createApp } from "../../src/app";
import { counterByName, newPrisma, queueByName, resetAndSeed, userByEmail } from "../helpers";
import { sessionCookie, snapshotEntries } from "../authHelpers";

// F-12a contract: docs/sprints/sprint-3/f-12-counters-priority.md (TEST-F12-01, 02, 03, 05, 06).
// Seed: A = Registrar Desk (operator1; one counter, SERVING #4 at Counter 1), B = Finance Desk (operator1; one counter, empty),
// C = Student Affairs (operator2, closed; Counter 1 has CALLED #1, Counter 2 is free).
let prisma: PrismaClient;
let app: Express;
let op1: string;
let op2: string;
beforeAll(async () => {
  prisma = newPrisma();
  app = createApp(prisma);
});
beforeEach(async () => {
  await resetAndSeed(prisma);
  op1 = await sessionCookie(prisma, "operator1@example.test");
  op2 = await sessionCookie(prisma, "operator2@example.test");
});
afterAll(async () => {
  await prisma.$disconnect();
});

const post = (path: string, cookie: string) => request(app).post(path).set("Cookie", cookie);
const callNext = (queueId: number, cookie: string, body?: object) => post(`/api/queues/${queueId}/call-next`, cookie).send(body);

// F-12 tests open C first (F-10), then put waiting entries into it.
async function openCWith(...customers: string[]) {
  const c = await queueByName(prisma, "Student Affairs");
  await prisma.queue.update({ where: { id: c.id }, data: { isOpen: true } });
  const rows = [];
  for (const email of customers) rows.push(await addWaiting(c.id, email));
  return { c, rows };
}
async function addWaiting(queueId: number, email: string) {
  const customer = await userByEmail(prisma, email);
  const queue = await prisma.queue.update({ where: { id: queueId }, data: { lastNumber: { increment: 1 } } });
  return prisma.queueEntry.create({ data: { queueId, customerId: customer.id, number: queue.lastNumber, status: "WAITING" } });
}

describe("TEST-F12-01 / AC-F12-01: two counters hold two customers at once", () => {
  test("call next to Counter 2 while Counter 1 is busy; each entry records its counter", async () => {
    const { c, rows } = await openCWith("customer1@example.test", "customer2@example.test");
    const counter1 = await counterByName(prisma, "Student Affairs", "Counter 1");
    const counter2 = await counterByName(prisma, "Student Affairs", "Counter 2");

    const res = await callNext(c.id, op2, { counterId: counter2.id });
    expect(res.status).toBe(200);
    expect(res.body.entry).toMatchObject({ id: rows[0].id, number: 2, status: "CALLED", counter: { id: counter2.id, name: "Counter 2" } });

    const seeded = await prisma.queueEntry.findFirstOrThrow({ where: { queueId: c.id, number: 1 } });
    expect(seeded).toMatchObject({ status: "CALLED", counterId: counter1.id });
    expect((await prisma.queueEntry.findUniqueOrThrow({ where: { id: rows[0].id } })).counterId).toBe(counter2.id);
    expect(await prisma.queueEntry.count({ where: { queueId: c.id, status: "CALLED" } })).toBe(2);
  });

  test("operator reads show each counter's current entry and the entry's counter name", async () => {
    const { c, rows } = await openCWith("customer1@example.test");
    const counter2 = await counterByName(prisma, "Student Affairs", "Counter 2");
    await callNext(c.id, op2, { counterId: counter2.id });

    const queues = await request(app).get("/api/operator/queues").set("Cookie", op2);
    expect(queues.status).toBe(200);
    expect(queues.body.queues[0].counters).toEqual([
      { id: expect.any(Number), name: "Counter 1", current: { entryId: expect.any(Number), number: 1, status: "CALLED" } },
      { id: counter2.id, name: "Counter 2", current: { entryId: rows[0].id, number: 2, status: "CALLED" } },
    ]);

    const entries = await request(app).get(`/api/queues/${c.id}/entries`).set("Cookie", op2);
    expect(entries.status).toBe(200);
    const byNumber = (n: number) => entries.body.entries.find((e: { number: number }) => e.number === n);
    expect(byNumber(1).counterName).toBe("Counter 1");
    expect(byNumber(2).counterName).toBe("Counter 2");
  });
});

describe("TEST-F12-02 / AC-F12-02: a busy counter refuses; the other counter still works", () => {
  test("409 COUNTER_BUSY on Counter 1 changes nothing; Counter 2 then gets 200", async () => {
    const { c } = await openCWith("customer1@example.test");
    const counter1 = await counterByName(prisma, "Student Affairs", "Counter 1");
    const counter2 = await counterByName(prisma, "Student Affairs", "Counter 2");
    const before = await snapshotEntries(prisma);

    const busy = await callNext(c.id, op2, { counterId: counter1.id });
    expect(busy.status).toBe(409);
    expect(busy.body.error.code).toBe("COUNTER_BUSY");
    expect(await snapshotEntries(prisma)).toEqual(before);

    const free = await callNext(c.id, op2, { counterId: counter2.id });
    expect(free.status).toBe(200);
  });
});

describe("TEST-F12-03 / AC-F12-03: simultaneous calls", () => {
  test("two counters at once call the two lowest entries, 10 rounds; one counter twice gives one 200 and one 409", async () => {
    const { c } = await openCWith();
    const counter1 = await counterByName(prisma, "Student Affairs", "Counter 1");
    const counter2 = await counterByName(prisma, "Student Affairs", "Counter 2");
    const finishAll = () => prisma.queueEntry.updateMany({ where: { queueId: c.id, status: { in: ["WAITING", "CALLED", "SERVING"] } }, data: { status: "COMPLETED" } });
    await finishAll(); // free Counter 1 (the seeded CALLED #1)

    for (let round = 0; round < 10; round++) {
      const waiting = [];
      for (const email of ["customer1@example.test", "customer2@example.test", "customer4@example.test"]) waiting.push(await addWaiting(c.id, email));
      const results = await Promise.all([callNext(c.id, op2, { counterId: counter1.id }), callNext(c.id, op2, { counterId: counter2.id })]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      const called = results.map((r) => r.body.entry.number).sort((a, b) => a - b);
      expect(called).toEqual([waiting[0].number, waiting[1].number]);
      expect(results.map((r) => r.body.entry.counter.id).sort()).toEqual([counter1.id, counter2.id].sort());
      await finishAll();
    }

    for (const email of ["customer1@example.test", "customer2@example.test"]) await addWaiting(c.id, email);
    const same = await Promise.all([callNext(c.id, op2, { counterId: counter1.id }), callNext(c.id, op2, { counterId: counter1.id })]);
    expect(same.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(same.find((r) => r.status === 409)!.body.error.code).toBe("COUNTER_BUSY");
    expect(await prisma.queueEntry.count({ where: { queueId: c.id, status: "CALLED" } })).toBe(1);
  });
});

describe("TEST-F12-05 / AC-F12-05: choosing the counter", () => {
  test("a counter of another queue is 400 VALIDATION_ERROR; a bad value too; nothing changes", async () => {
    const b = await queueByName(prisma, "Finance Desk");
    await addWaiting(b.id, "customer1@example.test");
    const otherQueueCounter = await counterByName(prisma, "Registrar Desk", "Counter 1");
    const before = await snapshotEntries(prisma);
    for (const counterId of [otherQueueCounter.id, 999999, "x", null]) {
      const res = await callNext(b.id, op1, { counterId });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }
    expect(await snapshotEntries(prisma)).toEqual(before);
  });

  test("no counterId with two counters is 400 COUNTER_REQUIRED", async () => {
    const { c } = await openCWith("customer1@example.test");
    const before = await snapshotEntries(prisma);
    const res = await callNext(c.id, op2);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("COUNTER_REQUIRED");
    expect(await snapshotEntries(prisma)).toEqual(before);
  });

  test("no counterId on a one-counter queue uses that counter (Sprint 1/2 clients keep working)", async () => {
    const b = await queueByName(prisma, "Finance Desk");
    const counter = await counterByName(prisma, "Finance Desk", "Counter 1");
    await addWaiting(b.id, "customer1@example.test");
    const res = await callNext(b.id, op1);
    expect(res.status).toBe(200);
    expect(res.body.entry.counter).toEqual({ id: counter.id, name: "Counter 1" });
  });
});

describe("TEST-F12-06 / AC-F12-06: the public display lists each busy counter", () => {
  test("nowServing has one item per busy counter, ordered by name, and no customer data", async () => {
    const { c } = await openCWith("customer1@example.test");
    const counter2 = await counterByName(prisma, "Student Affairs", "Counter 2");
    await callNext(c.id, op2, { counterId: counter2.id });

    const res = await request(app).get(`/api/queues/${c.id}/display`);
    expect(res.status).toBe(200);
    expect(res.body.nowServing).toEqual([
      { counterName: "Counter 1", number: 1, status: "CALLED" },
      { counterName: "Counter 2", number: 2, status: "CALLED" },
    ]);
    // Sprint 1/2 fields stay: the first busy counter by name.
    expect(res.body).toMatchObject({ currentNumber: 1, currentStatus: "CALLED", waitingCount: 0 });
    expect(JSON.stringify(res.body)).not.toMatch(/Customer|@example/);
  });

  test("a queue with no busy counter has an empty nowServing", async () => {
    const b = await queueByName(prisma, "Finance Desk");
    const res = await request(app).get(`/api/queues/${b.id}/display`);
    expect(res.body.nowServing).toEqual([]);
  });
});
