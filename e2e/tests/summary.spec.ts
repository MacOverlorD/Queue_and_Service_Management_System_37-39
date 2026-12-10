import { Browser, expect, Page, test } from "@playwright/test";
import { resetDb } from "../reset-db";

// F-13 UI (#66): TEST-F13-09 covers AC-F13-08. Seed: operator1 has Finance Desk (open, empty).
const PASSWORD = "DemoPass123!";

test.beforeAll(() => resetDb());
test.afterAll(() => resetDb());

async function login(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(/\/(queues|operator)(\?.*)?$/);
  return page;
}

test("TEST-F13-09 / AC-F13-08: the console shows the day's summary and updates it after a completion", async ({ browser }) => {
  const operator = await login(browser, "operator1@example.test");
  await operator.getByLabel("Queue", { exact: true }).selectOption({ label: "Finance Desk" });
  const summary = operator.getByRole("region", { name: "Daily summary" });
  await expect(summary).toContainText("Served0");
  await expect(summary).toContainText("Average wait–");

  const customer = await login(browser, "customer3@example.test");
  await customer.getByRole("listitem").filter({ hasText: "Finance Desk" }).getByRole("button", { name: "Join" }).click();
  await customer.waitForURL(/\/my-ticket$/);

  await operator.getByRole("button", { name: "Call next" }).click();
  await operator.getByRole("button", { name: "Start" }).click();
  await operator.getByRole("button", { name: "Complete" }).click();
  await expect(summary).toContainText("Served1");
  await expect(summary).toContainText("Called1");
  await expect(summary).toContainText(/Average wait\d+ s|Average wait\d+ min/);

  await summary.getByLabel("Date").fill("2026-01-01");
  await expect(summary).toContainText("Served0");
});
