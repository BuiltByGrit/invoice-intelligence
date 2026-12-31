import { defineConfig, devices } from '@playwright/test';

const PORT = 8799;
const executablePath = process.env.CHROMIUM_PATH || undefined;

/** Runs the production build in the real Workers runtime with a local D1 database and a stand-in AI server. */
export default defineConfig({
  testDir: 'e2e',
  outputDir: 'test-results',
  retries: 0,
  timeout: 20_000,
  use: { baseURL: `http://localhost:${PORT}`, launchOptions: { executablePath } },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1366, height: 850 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: `tsx e2e/server.ts ${PORT}`,
    url: `http://localhost:${PORT}/api/session`,
    reuseExistingServer: false,
    timeout: 60_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
  },
});
