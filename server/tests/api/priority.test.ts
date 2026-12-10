import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import request from "supertest";
import { EntryPriority, EntryStatus, PrismaClient } from "@prisma/client";
import { Express } from "express";
import { createApp } from "../../src/app";
import { newPrisma, queueByName, resetAndSeed, userByEmail } from "../helpers";
import { sessionCookie, snapshotEntries } from "../authHelpers";

// F-12b contract: docs/sprints/sprint-3/f-12-counters-priority.md (TEST-F12-07, 08, 09, 10, api part).
// Seed: B = Finance Desk (operator1, one counter, empty); C = Student Affairs (operator2).
let prisma: PrismaClient;
let app: Express;
let op1: string;
beforeAll(async () => {
  prisma = newPrisma();
  app = createApp(prisma);
});
beforeEach(async () => {
  await resetAndSeed(prisma);
  op1 = await sessionCookie(prisma, "operator1@example.test");
});
afterAll(async () => {
  await prisma.$disconnect();
});

type Spec = { number: number; customer: string; priority?: EntryPriority; status?: EntryStatus };
async function inB(...specs: Spec[]) {
  const b = await queueByName(prisma, "Finance Desk");
  const rows = [];
  for (const s of specs) {
    const customer = await userByEmail(prisma, s.customer);
    rows.push(
      await prisma.queueEntry.create({
        data: { queueId: b.id, customerId: customer.id, number: s.number, status: s.status ?? "WAITING", priority: s.priority ?? "NORMAL" },
      }),
    );
  }
  await prisma.queue.update({ where: { id: b.id }, data: { lastNumber: Math.max(...specs.map((s) => s.number)) } });
  return { b, rows };
}
const post = (path: string, cookie: string) => request(app).post(path).set("Cookie", cookie);
const mark = (entryId: number, cookie: string, body: object = { priority: "PRIORITY" }) => post(`/api/entries/${entryId}/priority`, cookie).send(body);
// One full service at the only counter of B, so the counter is free for the next call.
async function serveNext(queueId: number) {
  const called = await post(`/api/queues/${queueId}/call-next`, op1);
  expect(called.status).toBe(200);
  expect((await post(`/api/entries/${called.body.entry.id}/start`, op1)).status).toBe(200);
  expect((await post(`/api/entries/${called.body.entry.id}/complete`, op1)).status).toBe(200);
  return called.body.entry.number as number;
}

describe("TEST-F12-07 / AC-F12-07: marking priority", () => {
  test("an assigned operator marks and unmarks a waiting entry; the operator list shows it", async () => {
    const { b, rows } = await inB({ number: 1, customer: "customer1@example.test" });
    const operator = await userByEmail(prisma, "operator1@example.test");

    const on = await mark(rows[0].id, op1);
    expect(on.status).toBe(200);
    expect(on.body.entry).toMatchObject({ id: rows[0].id, status: "WAITING", priority: "PRIORITY" });
    expect(await prisma.queueEntry.findUniqueOrThrow({ where: { id: rows[0].id } })).toMatchObject({ priority: "PRIORITY", priorityMarkedById: operator.id });
    const again = await mark(rows[0].id, op1); // idempotent
    expect(again.status).toBe(200);
    expect(again.body.entry.priority).toBe("PRIORITY");

    const list = await request(app).get(`/api/queues/${b.id}/entries`).set("Cookie", op1);
    expect(list.body.entries[0]).toMatchObject({ number: 1, priority: "PRIORITY" });

    const off = await mark(rows[0].id, op1, { priority: "NORMAL" });
    expect(off.status).toBe(200);
    expect(off.body.entry.priority).toBe("NORMAL");
  });

  test("customer 403 FORBIDDEN_ROLE, other operator 403 FORBIDDEN_QUEUE, no session 401; nothing changes", async () => {
    const { rows } = await inB({ number: 1, customer: "customer1@example.test" });
    const customer = await sessionCookie(prisma, "customer1@example.test");
    const op2 = await sessionCookie(prisma, "operator2@example.test");
    const before = await snapshotEntries(prisma);

    const asCustomer = await mark(rows[0].id, customer);
    expect([asCustomer.status, asCustomer.body.error.code]).toEqual([403, "FORBIDDEN_ROLE"]);
    const asOther = await mark(rows[0].id, op2);
    expect([asOther.status, asOther.body.error.code]).toEqual([403, "FORBIDDEN_QUEUE"]);
    const anonymous = await request(app).post(`/api/entries/${rows[0].id}/priority`).send({ priority: "PRIORITY" });
    expect([anonymous.status, anonymous.body.error.code]).toEqual([401, "UNAUTHENTICATED"]);

    expect(await snapshotEntries(prisma)).toEqual(before);
    expect((await prisma.queueEntry.findUniqueOrThrow({ where: { id: rows[0].id } })).priority).toBe("NORMAL");
  });

  test("a called entry is 409 INVALID_TRANSITION", async () => {
    const { rows } = await inB({ number: 1, customer: "customer1@example.test", status: "CALLED" });
    const res = await mark(rows[0].id, op1);
    expect([res.status, res.body.error.code]).toEqual([409, "INVALID_TRANSITION"]);
    expect((await prisma.queueEntry.findUniqueOrThrow({ where: { id: rows[0].id } })).priority).toBe("NORMAL");
  });

  test("the body must be exactly { priority: NORMAL | PRIORITY }", async () => {
    const { rows } = await inB({ number: 1, customer: "customer1@example.test" });
    for (const body of [{}, { priority: "HIGH" }, { priority: true }, { priority: "PRIORITY", extra: 1 }, { priority: null }]) {
      const res = await mark(rows[0].id, op1, body);
      expect([res.status, res.body.error.code]).toEqual([400, "VALIDATION_ERROR"]);
    }
    expect((await prisma.queueEntry.findUniqueOrThrow({ where: { id: rows[0].id } })).priority).toBe("NORMAL");
  });
});

describe("TEST-F12-08 / AC-F12-08 (api): call next takes priority first", () => {
  test("waiting #7 normal, #8 and #9 priority: served in the order #8, #9, #7", async () => {
    const { b } = await inB(
      { number: 7, customer: "customer1@example.test" },
      { number: 8, customer: "customer2@example.test", priority: "PRIORITY" },
      { number: 9, customer: "customer4@example.test", priority: "PRIORITY" },
    );
    expect([await serveNext(b.id), await serveNext(b.id), await serveNext(b.id)]).toEqual([8, 9, 7]);
  });
});

describe("TEST-F12-09 / AC-F12-09 (api): fairness after 3 priority calls", () => {
  test("after three priority services the waiting normal entry is called before the next priority one", async () => {
    const { b } = await inB(
      { number: 1, customer: "customer1@example.test", priority: "PRIORITY" },
      { number: 2, customer: "customer2@example.test", priority: "PRIORITY" },
      { number: 3, customer: "customer4@example.test", priority: "PRIORITY" },
    );
    expect([await serveNext(b.id), await serveNext(b.id), await serveNext(b.id)]).toEqual([1, 2, 3]);
    // Priority #4 has a lower number than normal #5, so only the fairness rule can call #5 first.
    await inB({ number: 4, customer: "customer1@example.test", priority: "PRIORITY" }, { number: 5, customer: "customer3@example.test" });
    expect(await serveNext(b.id)).toBe(5);
    expect(await serveNext(b.id)).toBe(4);
  });
});

describe("TEST-F12-10 / AC-F12-10: peopleAhead follows R-F12-4", () => {
  test("a normal ticket counts every waiting priority ticket; a priority ticket counts only lower priority numbers", async () => {
    const { rows } = await inB(
      { number: 1, customer: "customer1@example.test" },
      { number: 2, customer: "customer2@example.test", priority: "PRIORITY" },
      { number: 3, customer: "customer3@example.test" },
      { number: 4, customer: "customer4@example.test", priority: "PRIORITY" },
    );
    const expected = [2, 0, 3, 1]; // #1 N: two priority; #2 P: none; #3 N: two priority + #1; #4 P: #2
    const emails = ["customer1", "customer2", "customer3", "customer4"];
    for (let i = 0; i < rows.length; i++) {
      const cookie = await sessionCookie(prisma, `${emails[i]}@example.test`);
      const res = await request(app).get(`/api/me/entries/${rows[i].id}`).set("Cookie", cookie);
      expect(res.status).toBe(200);
      expect(res.body.entry).toMatchObject({ peopleAhead: expected[i], priority: i % 2 === 1 ? "PRIORITY" : "NORMAL" });
    }
  });
});
