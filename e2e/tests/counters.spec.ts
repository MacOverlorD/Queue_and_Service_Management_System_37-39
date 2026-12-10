import { APIRequestContext, expect, test } from "@playwright/test";
import { resetDb } from "../reset-db";

// F-12a contract: docs/sprints/sprint-3/f-12-counters-priority.md (TEST-F12-06, page part).
const PASSWORD = "DemoPass123!";
const API = "http://localhost:3100";

test.beforeAll(() => resetDb());
test.afterAll(() => resetDb());

test("TEST-F12-06 / AC-F12-06: the display page shows one line per busy counter and no customer data", async ({ page, request }) => {
  // operator2 reopens C (closed in the seed), customer1 joins it, operator2 calls them to Counter 2.
  expect((await request.post(`${API}/api/auth/login`, { data: { email: "operator2@example.test", password: PASSWORD } })).ok()).toBeTruthy();
  const { queues } = await (await request.get(`${API}/api/operator/queues`)).json();
  const c = queues[0];
  expect((await request.patch(`${API}/api/queues/${c.id}`, { data: { isOpen: true } })).ok()).toBeTruthy();
  const counter2 = c.counters.find((x: { name: string }) => x.name === "Counter 2");
  await request.post(`${API}/api/auth/logout`);
  expect((await request.post(`${API}/api/auth/login`, { data: { email: "customer1@example.test", password: PASSWORD } })).ok()).toBeTruthy();
  expect((await request.post(`${API}/api/queues/${c.id}/entries`)).status()).toBe(201);
  await request.post(`${API}/api/auth/logout`);
  await request.post(`${API}/api/auth/login`, { data: { email: "operator2@example.test", password: PASSWORD } });
  expect((await request.post(`${API}/api/queues/${c.id}/call-next`, { data: { counterId: counter2.id } })).status()).toBe(200);

  await page.goto(`/display/${c.id}`);
  const lines = page.getByTestId("display-counter");
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0)).toHaveText("Counter 1: 1 Called");
  await expect(lines.nth(1)).toHaveText("Counter 2: 2 Called");
  await expect(page.locator("body")).not.toContainText("Customer");
});

async function loginApi(request: APIRequestContext, email: string) {
  await request.post(`${API}/api/auth/logout`);
  expect((await request.post(`${API}/api/auth/login`, { data: { email, password: PASSWORD } })).ok()).toBeTruthy();
}

test("TEST-F12-12a / AC-F12-12: the operator picks Counter 2 in the console and calls the next customer to it", async ({ page, request }) => {
  await resetDb();
  await loginApi(request, "operator2@example.test");
  const c = (await (await request.get(`${API}/api/operator/queues`)).json()).queues[0];
  await request.patch(`${API}/api/queues/${c.id}`, { data: { isOpen: true } });
  await loginApi(request, "customer1@example.test");
  expect((await request.post(`${API}/api/queues/${c.id}/entries`)).status()).toBe(201);

  await page.goto("/login");
  await page.getByLabel("Email").fill("operator2@example.test");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(/\/operator$/);

  const serving = page.getByRole("region", { name: "Now serving" });
  await expect(serving).toContainText("#1 Customer Three"); // Counter 1 holds the seeded CALLED #1
  await page.getByLabel("Counter").selectOption({ label: "Counter 2" });
  await expect(serving).toContainText("No one is being served");
  await page.getByRole("button", { name: "Call next" }).click();
  await expect(serving).toContainText("#2 Customer One");

  // Counter 2 is now busy: a second call to it is refused with the server's message; Counter 1 is unaffected.
  await page.getByRole("button", { name: "Call next" }).click();
  await expect(page.getByRole("alert")).toContainText("Finish the current customer at this counter first.");
  await page.getByLabel("Counter").selectOption({ label: "Counter 1" });
  await expect(serving).toContainText("#1 Customer Three");
});

// F-12b contract: TEST-F12-12 / AC-F12-12.
test("TEST-F12-12 / AC-F12-12: the operator chooses a counter, marks a waiting customer as priority, and that customer is called first", async ({ page, request }) => {
  await resetDb();
  await loginApi(request, "operator2@example.test");
  const c = (await (await request.get(`${API}/api/operator/queues`)).json()).queues[0];
  await request.patch(`${API}/api/queues/${c.id}`, { data: { isOpen: true } });
  for (const email of ["customer1@example.test", "customer2@example.test"]) {
    await loginApi(request, email);
    expect((await request.post(`${API}/api/queues/${c.id}/entries`)).status()).toBe(201);
  }

  await page.goto("/login");
  await page.getByLabel("Email").fill("operator2@example.test");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL(/\/operator$/);
  await page.getByLabel("Counter").selectOption({ label: "Counter 2" });

  const waiting = page.getByRole("list", { name: "Waiting list" });
  await waiting.getByRole("listitem").filter({ hasText: "Customer Two" }).getByRole("button", { name: "Mark priority" }).click();
  await expect(waiting.getByRole("listitem").filter({ hasText: "Customer Two" })).toContainText("Priority");

  await page.getByRole("button", { name: "Call next" }).click();
  const serving = page.getByRole("region", { name: "Now serving" });
  await expect(serving).toContainText("#3 Customer Two"); // customer2 is #3 (seeded #1, customer1 #2) and goes before #2
});

// Review of #89: with one busy counter the screen must still say which counter to go to.
test("TEST-F12-06b / AC-F12-06: with only one busy counter the display still names it", async ({ page, request }) => {
  await resetDb();
  await loginApi(request, "operator2@example.test");
  const c = (await (await request.get(`${API}/api/operator/queues`)).json()).queues[0];

  await page.goto(`/display/${c.id}`);
  const lines = page.getByTestId("display-counter");
  await expect(lines).toHaveCount(1);
  await expect(lines.nth(0)).toHaveText("Counter 1: 1 Called");
});
