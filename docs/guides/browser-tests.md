# Browser tests (Playwright)

Smokehouse does not drive browsers itself: your example does. The images ship the Chromium system
libraries but **no browser binaries**, and every example installs the browser build matching its
own [Playwright](https://playwright.dev/) version in its test script:

```json
{
  "scripts": {
    "build": "vite build",
    "preview": "vite preview",
    "test:e2e": "playwright install chromium --only-shell && playwright test"
  },
  "devDependencies": { "@playwright/test": "1.66.1" }
}
```

- Chaining `playwright install` into the script keeps it working across npm, [pnpm](https://pnpm.io/)
  and Yarn (pre/post lifecycle hooks differ between package managers, so do not rely on `pretest`).
- Anyone running the example standalone (`npm install && npm test`) gets the matching browser with
  no extra configuration. `--only-shell` downloads only the headless shell (smaller and faster);
  drop it for headed runs. If the image lacks a system library for a newer browser build, use
  `playwright install --with-deps chromium`.
- `playwright install` is a no-op when the browser is already present, and browsers live in
  `/var/cache/smokehouse/browsers` (`PLAYWRIGHT_BROWSERS_PATH`) — mount that volume
  ([Docker guide → Cache volumes](docker.md#cache-volumes)) so downloads happen once.

## Real build, real browser

Test the production output, not a string render or a mock. Start the preview server with
Playwright's `webServer` and point the test at the built page:

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  use: { baseURL: 'http://127.0.0.1:4173', screenshot: 'only-on-failure', trace: 'retain-on-failure' },
  webServer: {
    command: 'npm run preview',
    url: 'http://127.0.0.1:4173/',
    reuseExistingServer: false,
  },
});
```

Bind `127.0.0.1` explicitly; fixed ports are safe because steps run sequentially and concurrent
container-backend runs have isolated networks.

Vitest unit tests are additive: render the real component into a real DOM (jsdom with Testing
Library) and scope Vitest `include` so it does not collect Playwright `*.spec.ts` files.

## Manifest task

```yaml
tasks:
  - name: react
    dir: smoke/react
    packages:
      - artifacts/nanoid-6.0.2.tgz
    scripts:
      - typecheck
      - test
      - build
      - test:e2e
    artifacts:
      - test-results
      - playwright-report
    timeoutMs: 300000
```

- `timeoutMs` caps each command (`npm install`, each script, each `run` line); raise it for a
  heavy install or a browser download.
- Declare browser output in `artifacts:` so reports and traces are collected to `$SMOKE_OUT/<run>/`
  on success and failure.
- A failed Playwright step prints a failure block with the assertion excerpt; the full transcript
  is in `smokehouse.log` ([CLI reference → Output](../reference/cli.md#output-and-log-levels)).

Full project: [examples/smoke/react](https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/react).
