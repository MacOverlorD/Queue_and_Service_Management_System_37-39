import request from "supertest";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { createApp } from "../../src/app";
import { newPrisma, resetAndSeed } from "../helpers";

const prisma = newPrisma();
const PASSWORD = process.env.SEED_PASSWORD ?? "DemoPass123!";
const KNOWN = "customer1@example.test";

beforeAll(async () => {
  await resetAndSeed(prisma);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.$disconnect();
});

function appWithLimit() {
  vi.stubEnv("LOGIN_MAX_ATTEMPTS", "3");
  return createApp(prisma);
}

const login = (app: ReturnType<typeof createApp>, email: string, password: string, ip = "203.0.113.1") =>
  request(app).post("/api/auth/login").set("X-Forwarded-For", ip).send({ email, password });

async function failTimes(app: ReturnType<typeof createApp>, email: string, n: number) {
  for (let i = 0; i < n; i += 1) expect((await login(app, email, "wrong-password")).status).toBe(401);
}

describe("H-03 login rate limit", () => {
  test("TEST-H03-01: the attempt after the limit gets 429 with Retry-After", async () => {
    const app = appWithLimit();
    await failTimes(app, KNOWN, 3);
    const res = await login(app, KNOWN, PASSWORD);
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe("TOO_MANY_ATTEMPTS");
    expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
  });

  test("TEST-H03-02: success resets the counter and other emails are not blocked", async () => {
    const app = appWithLimit();
    await failTimes(app, KNOWN, 2);
    expect((await login(app, KNOWN, PASSWORD)).status).toBe(200);
    await failTimes(app, KNOWN, 3);
    expect((await login(app, "customer2@example.test", PASSWORD)).status).toBe(200);
  });

  test("TEST-H03-03: same 429 reply for a known and an unknown email", async () => {
    const app = appWithLimit();
    await failTimes(app, KNOWN, 3);
    await failTimes(app, "nobody@example.test", 3);
    const known = await login(app, KNOWN, "wrong-password");
    const unknown = await login(app, "nobody@example.test", "wrong-password");
    expect(unknown.status).toBe(known.status);
    expect(unknown.body).toEqual(known.body);
  });

  test("TEST-H03-04: the key uses the client IP behind the proxy", async () => {
    const app = appWithLimit();
    await failTimes(app, KNOWN, 3);
    expect((await login(app, KNOWN, PASSWORD, "203.0.113.2")).status).toBe(200);
    expect((await login(app, KNOWN, PASSWORD, "203.0.113.1")).status).toBe(429);
  });
});
