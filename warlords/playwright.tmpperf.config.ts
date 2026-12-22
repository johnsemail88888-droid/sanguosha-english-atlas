import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/e2e', testMatch: /tmp-perf\.spec\.ts$/, outputDir: 'test-results-perf', workers: 1, retries: 0, timeout: 18 * 60_000, reporter: [['list']],
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium', deviceScaleFactor: 1 } },
    { name: 'webkit', use: { ...devices['Desktop Safari'], deviceScaleFactor: 1 } },
  ],
});
