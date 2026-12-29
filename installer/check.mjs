/** Opens the installed app in a real browser and makes sure the shop could start work. Used by GitHub Actions. */
import { chromium } from "@playwright/test";
const [password, shots = "."] = process.argv.slice(2);
const base = "http://localhost:3000";
const opts = process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: "msedge" };
const browser = await chromium.launch(opts);
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
page.setDefaultTimeout(60_000);
page.on("dialog", (d) => d.accept());
const ok = (m) => console.log("OK  ", m);

await page.goto(`${base}/login`);
await page.getByLabel("Username").fill("admin");
await page.getByLabel("Password").fill(password);
await page.getByLabel("This computer is").selectOption({ label: "Counter 1" });
await page.getByRole("button", { name: "Sign in" }).click();
await page.waitForURL((u) => !u.pathname.startsWith("/login"));
ok("admin signs in with the password chosen in the installer");
await page.screenshot({ path: `${shots}/1-signed-in.png` });

const code = `T${Date.now()}`;
await page.goto(`${base}/settings/import`);
const csv = `Brand Name,Strength,Form,Barcode,Smallest Unit,Units per Strip,Units per Box,Strip Price,Box Price,Batch No,Expiry (MM/YYYY),Opening Qty (units),Cost per Unit\nCheck ${code},500mg,Tablet,${code},Tablet,10,100,50,500,B1,12/2030,100,3\n`;
await page.locator("input[type=file]").setInputFiles({ name: "m.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
await page.getByRole("button", { name: "Check file" }).click();
await page.getByRole("button", { name: /Import valid rows \(1\)/ }).click();
await page.getByText(/Done: 1 new medicines, 1 stock batches/).waitFor();
ok("medicine and stock import");

await page.goto(`${base}/pos`);
await page.getByTestId("pos-search").fill(code);
await page.getByTestId("pos-search").press("Enter");
await page.getByText(`Check ${code}`).first().waitFor();
await page.keyboard.press("F10");
await page.getByText(/Saved bill B-\d+/).waitFor();
ok("bill saved: " + (await page.getByText(/Saved bill B-\d+/).innerText()));
await page.screenshot({ path: `${shots}/2-bill.png` });

const pdf = await page.request.get(`${base}/api/reports/bills?format=pdf`);
if (pdf.status() !== 200 || !(await pdf.body()).subarray(0, 4).equals(Buffer.from("%PDF"))) throw new Error("PDF report failed");
const xlsx = await page.request.get(`${base}/api/reports/bills?format=xlsx`);
if (xlsx.status() !== 200) throw new Error("Excel report failed");
ok("PDF and Excel reports");

await page.goto(`${base}/settings/backup`);
await page.getByRole("button", { name: "Back up now" }).click();
const row = page.locator("tbody tr", { hasText: "manual" }).first();
await row.waitFor();
ok("backup made");
await row.locator("[name=confirm]").fill("RESTORE");
await row.getByRole("button", { name: "Restore" }).click();
await page.locator("tbody tr", { hasText: "pre restore" }).first().waitFor({ timeout: 90_000 }).catch(async () => {
  await page.goto(`${base}/settings/backup`);
  await page.locator("tbody tr", { hasText: "pre restore" }).first().waitFor();
});
await page.goto(`${base}/medicines?q=${code}`);
await page.getByText(`Check ${code}`).first().waitFor();
ok("backup restored, data still there");
await page.screenshot({ path: `${shots}/3-medicines.png` });
await browser.close();
