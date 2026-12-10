import request from "supertest";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { createApp } from "../../src/app";
import { newPrisma, resetAndSeed } from "../helpers";

// G-09: the Secure cookie flag of production (system SDS section 7) had no test.
const prisma = newPrisma();

beforeAll(async () => {
  await resetAndSeed(prisma);
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await prisma.$disconnect();
});

describe("TEST-F02-07: session cookie flags", () => {
  test.each([
    ["production", true],
    ["development", false],
  ])("NODE_ENV=%s", async (env, secure) => {
    vi.stubEnv("NODE_ENV", env);
    const res = await request(createApp(prisma))
      .post("/api/auth/login")
      .send({ email: "customer1@example.test", password: process.env.SEED_PASSWORD ?? "DemoPass123!" });
    expect(res.status).toBe(200);
    const cookie = String(res.headers["set-cookie"]);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie.includes("; Secure")).toBe(secure);
  });
});
