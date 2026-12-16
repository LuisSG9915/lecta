import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 45_000,
  reporter: "list",
  use: {
    baseURL: "http://localhost:5188",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "webkit-iphone",
      use: { ...devices["iPhone 13"], browserName: "webkit" },
      grep: process.env.CI ? /@smoke/ : /\[webkit\]|@smoke/,
    },
  ],
  webServer: {
    command: process.env.CI
      ? "pnpm exec vite preview --port 5188"
      : "pnpm run build && pnpm exec vite preview --port 5188",
    url: "http://localhost:5188",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    env: {
      // Sin sesión remota: el binding de IA exigiría CLOUDFLARE_API_TOKEN y el
      // servidor no arrancaría en CI. Las pruebas no llaman a la IA real.
      CLOUDFLARE_VITE_FORCE_LOCAL: "true",
      CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:
        "postgresql://mock:mock@localhost:5432/mock",
      // Segundo binding (catálogo con caché): sin su cadena local
      // `vite preview` no arranca.
      CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE_CACHED:
        "postgresql://mock:mock@localhost:5432/mock",
    },
  },
});
