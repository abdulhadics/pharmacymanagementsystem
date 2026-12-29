import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests drive a real browser against a running app.
 *   1. npm run build && npm start          (with demo data: npm run db:seed -- --demo)
 *   2. npx playwright install chromium     (once)
 *   3. npm run test:e2e
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  use: { baseURL: process.env.E2E_BASE_URL || "http://localhost:3000", trace: "retain-on-failure" },
  workers: 1,
});
