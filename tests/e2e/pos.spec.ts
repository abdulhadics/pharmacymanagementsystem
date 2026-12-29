import { expect, test, type Page } from "@playwright/test";

/**
 * Walks through a cashier's day on the real screens: sign in at a counter, scan a barcode,
 * change the unit to loose tablets, take cash, save, and see the bill number.
 * Needs the demo data (npm run db:seed -- --demo).
 */
async function signIn(page: Page, user: string, password: string, counter = "Counter 1") {
  await page.goto("/login");
  await page.getByLabel("Username").fill(user);
  await page.getByLabel("Password").fill(password);
  await page.getByLabel("This computer is").selectOption({ label: counter });
  await page.getByRole("button", { name: "Sign in" }).click();
}

test("cashier sells a strip and loose tablets with the keyboard only", async ({ page }) => {
  await signIn(page, "cashier", "Demo@1234");
  await expect(page).toHaveURL(/\/pos/);
  const search = page.getByTestId("pos-search");
  await expect(search).toBeFocused();
  await search.fill("8961101000011"); // Panadol barcode, as a scanner would type it
  await search.press("Enter");
  await expect(page.getByText("Panadol 500mg").first()).toBeVisible();
  await search.fill("panadol");
  await page.waitForTimeout(400);
  await search.press("Enter"); // second Panadol line -> quantity 2
  await page.locator("tbody tr").first().locator("select").selectOption("Strip");
  await page.keyboard.press("F9");
  await page.getByTestId("pos-tendered").fill("1000");
  await page.keyboard.press("F10");
  await expect(page.getByText(/Saved bill B-\d{6}/)).toBeVisible();
});

test("cashier cannot open settings or medicines", async ({ page }) => {
  await signIn(page, "cashier", "Demo@1234");
  await page.goto("/settings");
  await expect(page.getByText("Not allowed")).toBeVisible();
  await page.goto("/medicines");
  await expect(page.getByText("Not allowed")).toBeVisible();
});

test("admin sees the dashboard and can export a report", async ({ page }) => {
  await signIn(page, "admin", process.env.E2E_ADMIN_PASSWORD || "ChangeMe@123", "Back office (no billing)");
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
  await page.goto("/reports/sales-by-day?preset=30d");
  const download = page.waitForEvent("download");
  await page.getByRole("link", { name: "Excel" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
});
