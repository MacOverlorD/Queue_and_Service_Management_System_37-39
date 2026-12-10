import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createApp } from "../../src/app";
import { newPrisma } from "../helpers";

const CSP = "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'";
const dist = mkdtempSync(join(tmpdir(), "client-dist-h-"));
writeFileSync(join(dist, "index.html"), "<!doctype html><html><body>QMS</body></html>");
const prisma = newPrisma();

afterEach(() => vi.unstubAllEnvs());

describe("TEST-H01-01: security headers on every reply", () => {
  test.each(["/api/health", "/", "/api/nope"])("GET %s", async (path) => {
    const res = await request(createApp(prisma, dist)).get(path);
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("DENY");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });
});

describe("TEST-H01-02: CSP on HTML, HSTS only in production", () => {
  test.each([
    ["production", "max-age=15552000; includeSubDomains"],
    ["development", undefined],
  ])("NODE_ENV=%s", async (env, hsts) => {
    vi.stubEnv("NODE_ENV", env);
    const res = await request(createApp(prisma, dist)).get("/");
    expect(res.headers["content-security-policy"]).toBe(CSP);
    expect(res.headers["strict-transport-security"]).toBe(hsts);
  });
});

const getFrom = (origin: string) =>
  request(createApp(prisma, dist)).get("/api/health").set("Origin", origin);

describe("TEST-H02-01: no cross-origin access in production without CLIENT_ORIGIN", () => {
  test.each(["https://attacker.example", "http://localhost:5173"])("origin %s", async (origin) => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CLIENT_ORIGIN", undefined);
    const res = await getFrom(origin);
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    expect(res.headers["access-control-allow-credentials"]).toBeUndefined();
  });
});

describe("TEST-H02-02: only the configured origin is allowed", () => {
  test("production with CLIENT_ORIGIN set", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("CLIENT_ORIGIN", "https://app.example.test");
    const ok = await getFrom("https://app.example.test");
    expect(ok.headers["access-control-allow-origin"]).toBe("https://app.example.test");
    expect(ok.headers["access-control-allow-credentials"]).toBe("true");
    const other = await getFrom("https://attacker.example");
    expect(other.headers["access-control-allow-origin"]).not.toBe("https://attacker.example");
  });

  test("development defaults to the Vite origin", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("CLIENT_ORIGIN", undefined);
    const res = await getFrom("http://localhost:5173");
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
  });
});

describe("health reports the deployed version", () => {
  test("APP_VERSION is returned", async () => {
    vi.stubEnv("APP_VERSION", "abc123");
    const res = await request(createApp(prisma, dist)).get("/api/health");
    expect(res.body).toEqual({ status: "ok", db: "up", version: "abc123" });
  });
});
