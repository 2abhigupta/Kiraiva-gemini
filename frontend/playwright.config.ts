import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './tests',
  workers: 1,
  use: {
    ...devices['Pixel 7'],
    defaultBrowserType: 'chromium',
    baseURL: process.env.KIRAIVA_TEST_URL || 'http://127.0.0.1:8135',
    ...(process.env.KIRAIVA_CHROME ? { channel: 'chrome' } : {}),
  },
  reporter: 'list',
})
