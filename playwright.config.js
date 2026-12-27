import { defineConfig, devices } from '@playwright/test';

const chromiumLaunch = {
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined
};
const mobileTests = /@cross-platform/;

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    serviceWorkers: 'block',
    headless: true
  },
  projects: [
    { name: 'desktop', use: { browserName: 'chromium', launchOptions: chromiumLaunch } },
    { name: 'iphone-browser', testMatch: '**/e2e.spec.js', grep: mobileTests, use: { ...devices['iPhone 13'] } },
    { name: 'iphone-home', testMatch: '**/e2e.spec.js', grep: mobileTests, metadata: { homeScreen: 'iphone' }, use: { ...devices['iPhone 13'] } },
    { name: 'android-browser', testMatch: '**/e2e.spec.js', grep: mobileTests, use: { ...devices['Pixel 7'], launchOptions: chromiumLaunch } },
    { name: 'android-home', testMatch: '**/e2e.spec.js', grep: mobileTests, metadata: { homeScreen: 'android' }, use: { ...devices['Pixel 7'], launchOptions: chromiumLaunch } }
  ],
  webServer: {
    command: 'python3 -m http.server 4173 --bind 127.0.0.1',
    url: 'http://127.0.0.1:4173/index.html',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000
  }
});
