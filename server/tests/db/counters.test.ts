import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { PrismaClient } from "@prisma/client";
import { counterByName, newPrisma, queueByName, resetAndSeed, userByEmail } from "../helpers";

let prisma: PrismaClient;
beforeAll(async () => {
  prisma = newPrisma();
  await resetAndSeed(prisma);
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("TEST-F12-04 / AC-F12-04: one active entry per counter, enforced by the database (G-02)", () => {
  test("a second CALLED/SERVING entry on the same counter is rejected and nothing changes", async () => {
    // Arrange: seeded Student Affairs #1 is CALLED at Counter 1; a second customer waits in the same queue.
    const c = await queueByName(prisma, "Student Affairs");
    const counter1 = await counterByName(prisma, "Student Affairs", "Counter 1");
    const counter2 = await counterByName(prisma, "Student Affairs", "Counter 2");
    const waiting = await prisma.queueEntry.create({
      data: { queueId: c.id, customerId: (await userByEmail(prisma, "customer1@example.test")).id, number: 2, status: "WAITING" },
    });

    // Act + Assert: written directly (no API), PostgreSQL refuses the second active entry at Counter 1.
    await expect(prisma.queueEntry.update({ where: { id: waiting.id }, data: { status: "SERVING", counterId: counter1.id } })).rejects.toMatchObject({ code: "P2002" });
    expect(await prisma.queueEntry.findUniqueOrThrow({ where: { id: waiting.id } })).toMatchObject({ status: "WAITING", counterId: null });

    // The other counter of the same queue accepts it (the old per-queue rule is gone).
    const ok = await prisma.queueEntry.update({ where: { id: waiting.id }, data: { status: "CALLED", counterId: counter2.id } });
    expect(ok.status).toBe("CALLED");

    // A final entry keeps its counter and does not block the next call there.
    await prisma.queueEntry.updateMany({ where: { counterId: counter1.id }, data: { status: "COMPLETED" } });
    const next = await prisma.queueEntry.create({
      data: { queueId: c.id, customerId: (await userByEmail(prisma, "customer2@example.test")).id, number: 3, status: "CALLED", counterId: counter1.id },
    });
    expect(next.counterId).toBe(counter1.id);
  });
});
