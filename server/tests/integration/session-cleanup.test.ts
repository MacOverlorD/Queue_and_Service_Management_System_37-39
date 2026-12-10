import request from "supertest";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { createApp } from "../../src/app";
import { purgeExpiredSessions } from "../../src/auth/purge";
import { sessionCookie } from "../authHelpers";
import { newPrisma, resetAndSeed } from "../helpers";

const prisma = newPrisma();

beforeAll(async () => {
  await resetAndSeed(prisma);
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("H-04 session cleanup", () => {
  test("TEST-H04-01/02: expired sessions are purged, live ones kept, purged cookie gets 401", async () => {
    await prisma.session.deleteMany();
    const dead = await sessionCookie(prisma, "customer1@example.test", { expiresInMs: -1000 });
    await sessionCookie(prisma, "customer2@example.test", { expiresInMs: -1000 });
    const live = await sessionCookie(prisma, "customer1@example.test");

    expect(await purgeExpiredSessions(prisma, new Date())).toBe(2);
    expect(await prisma.session.count()).toBe(1);

    const app = createApp(prisma);
    expect((await request(app).get("/api/auth/me").set("Cookie", live)).status).toBe(200);
    const res = await request(app).get("/api/auth/me").set("Cookie", dead);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHENTICATED");
  });
});
