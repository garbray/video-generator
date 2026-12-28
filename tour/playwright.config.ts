import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  // Software WebGL uses every core; parallel pages only starve each other.
  workers: 1,
  timeout: 60_000,
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1280, height: 800 },
    baseURL: 'http://localhost:5183',
    launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  webServer: { command: 'pnpm vite --port 5183 --strictPort --bypass-lock', url: 'http://localhost:5183', reuseExistingServer: true },
})
