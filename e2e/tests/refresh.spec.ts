import { expect, test } from "@playwright/test";
import { resetDb } from "../reset-db";

// H-06 / G-10 (#68): TEST-H06-03 covers AC-H06-03 on a client built without VITE_REFRESH_MS.
const DEFAULT_CLIENT = "http://localhost:5274";

test.beforeAll(() => resetDb());

test("TEST-H06-03 / AC-H06-03: with the default setting the ticket page refreshes within 10 seconds", async ({ page }) => {
  await page.clock.install();
  let requests = 0;
  page.on("request", (r) => {
    if (r.url().includes("/api/me/entries")) requests += 1;
  });

  await page.goto(`${DEFAULT_CLIENT}/login`);
  await page.getByLabel("Email").fill("customer1@example.test");
  await page.getByLabel("Password").fill("DemoPass123!");
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(/\/queues$/);
  await page.goto(`${DEFAULT_CLIENT}/my-ticket`);
  await expect.poll(() => requests).toBeGreaterThan(0);
  await expect(page.getByText("#5", { exact: false }).first()).toBeVisible();

  const before = requests;
  await page.clock.fastForward(10_000);
  await expect.poll(() => requests).toBeGreaterThan(before);
});
