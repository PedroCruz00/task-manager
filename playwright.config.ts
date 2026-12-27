import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

/** Prueba la imagen Docker de verdad, no un servidor de desarrollo. */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL, trace: "retain-on-failure", locale: "es" },
  projects: [{ name: "chromium", use: devices["Desktop Chrome"] }],
  webServer: {
    command: "docker compose up --build",
    url: `${baseURL}/health`,
    reuseExistingServer: true,
    timeout: 240_000,
    env: { CREATE_BOARD_PER_MINUTE: "1000" },
  },
});
