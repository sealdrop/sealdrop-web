import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const isCI = Boolean(process.env["CI"]);
const configDir = typeof __dirname !== "undefined" ? __dirname : dirname(fileURLToPath(import.meta.url));
const usePreview = isCI && existsSync(resolve(configDir, "dist/index.html"));

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  expect: {
    timeout: isCI ? 15_000 : 5_000,
  },
  reporter: isCI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: "http://127.0.0.1:4177",
    serviceWorkers: "block",
    trace: "on-first-retry",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile-chrome", use: { ...devices["Pixel 5"] } },
  ],
  webServer: {
    command: usePreview
      ? "pnpm exec vite preview --host 127.0.0.1 --port 4177 --strictPort"
      : "pnpm exec vite --host 127.0.0.1 --port 4177 --strictPort",
    url: "http://127.0.0.1:4177",
    reuseExistingServer: false,
    env: {
      VITE_API_URL: "",
      VITE_TURNSTILE_SITE_KEY: "",
    },
  },
});
