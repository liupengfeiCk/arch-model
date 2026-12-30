import { defineConfig } from '@playwright/test'
import { existsSync } from 'node:fs'
const chrome =
  process.env.ARCH_MODEL_CHROME ??
  [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ].find((path) => existsSync(path))
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90000,
  workers: 1,
  expect: { timeout: 15000 },
  use: {
    viewport: { width: 1440, height: 900 },
    launchOptions: { executablePath: chrome },
    screenshot: 'only-on-failure',
  },
})
