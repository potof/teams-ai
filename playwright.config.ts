import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
const local =
  process.env.ASSIST_CHROMIUM ||
  (!process.env.CI && existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)
export default defineConfig({
  testDir: './tests',
  workers: 1,
  retries: 0,
  timeout: 45_000,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:1436',
    viewport: { width: 1400, height: 900 },
    browserName: 'chromium',
    locale: 'ja-JP',
    timezoneId: 'Asia/Tokyo',
    launchOptions: { executablePath: local },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node tools/lab.mjs',
    url: 'http://127.0.0.1:1436',
    reuseExistingServer: false,
    timeout: 60_000,
  },
})
