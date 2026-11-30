import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  timeout: 120_000,
  reporter: 'list',
  use: { headless: true, acceptDownloads: true },
  projects: [
    {
      name: 'chromium',
      // No GPU on test machines: software GL (SwiftShader), as BUILD.md Phase 2's gate says.
      use: { browserName: 'chromium', launchOptions: { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } },
    },
    // Safari's engine, for the smoke test on the built app only (BUILD.md Phase 5b item 12, D-053). Run on GitHub's
    // machines by its own CI job (`--project webkit`); never installed in cloud sessions.
    { name: 'webkit', use: { browserName: 'webkit' }, grep: /smoke:.*built app/ },
  ],
  webServer: [
    // The harness page for parity, the app itself (dev server) and the built app (what deploys).
    { command: 'vite --config vite.config.ts', port: 5179, reuseExistingServer: true },
    { command: 'pnpm --dir ../packages/web exec vite --port 5180 --strictPort', port: 5180, reuseExistingServer: true },
    { command: 'pnpm --dir ../packages/web exec vite build && pnpm --dir ../packages/web exec vite preview --port 5181 --strictPort', port: 5181, reuseExistingServer: true, timeout: 180_000 },
    // The hosted DigiLight (Phase 8) in the Worker's own runtime, with a key for tests only (api.spec.ts).
    { command: 'pnpm --dir ../packages/api exec wrangler dev -c wrangler.jsonc --port 8790 --var DIGILIGHT_API_KEY:e2e-key-for-wrangler-dev-only-0123456789 --show-interactive-dev-session=false', port: 8790, reuseExistingServer: true, timeout: 120_000, env: { WRANGLER_SEND_METRICS: 'false' } },
  ],
});
