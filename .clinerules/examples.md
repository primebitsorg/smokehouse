---
paths:
  - examples/**
---

# Examples (`examples/`)

An example exists to demonstrate **real use of the code** the way a consumer uses it: it is
executed against the stub tarball from `examples/smokehouse.yml` (patched into the fresh workspace
as `dependencies` + `overrides`), and it is an ordinary standalone project: `npm install` plus
the example's own scripts must work in its directory without smokehouse.

## Non-negotiable: real execution, no simulation

- **Servers**: start a real server process (own `start` script, e.g. `node server.mjs`) and
  hit it from a **separate** client script over real HTTP with `fetch`. Orchestrate with the
  standard npm tool `start-server-and-test` as the example's `test` script, e.g.
  `"test": "start-server-and-test start http://127.0.0.1:<port>/health test:fetch"`
  (the ready URL must be a route the server actually answers). Never import the app into the
  test process, and never manage processes with shell glue (`&`, `trap`, `sleep`, polling
  loops) in npm scripts, manifest `run:` lines or test code.
- **Browser/UI**: real app source (e.g. TSX) -> real production build -> Playwright Test
  driving the **built** output in a real browser. Start the preview server with Playwright's
  `webServer` (e.g. `npm run preview` / `vite preview`) and install the browser via the
  `pretest:e2e` npm hook (`playwright install chromium --only-shell`), as in `smoke/page`.
  Vitest unit tests are additive: render the real component into a real DOM (jsdom with
  Testing Library), and scope Vitest `include` so it does not collect Playwright `*.spec.ts`
  files. Never use a string/server render or mocks as a stand-in for the browser run.
- **Stub package**: the example must import and execute the task's `packages:` tarball at
  runtime; it must be genuinely used, not optional and not reimplemented.

## Runner constraints that shape examples

- Steps run sequentially (`scripts`, then `run`); each command's process group is killed when
  the command exits, so the example's npm script owns any server lifecycle — nothing survives
  into the next step.
- Fresh workspace per run: copied example + patched `package.json` + `npm install`; lockfiles
  are not authoritative.
- Runs are sequential in one container, so fixed loopback ports are fine; bind `127.0.0.1`
  explicitly in server and client.
- Declare browser output in `artifacts:` (`test-results`, `playwright-report`); raise
  `timeoutMs` for tasks with a heavy install or a browser download.

## Container environments

Container environment fixtures (Containerfiles built by a `container` backend's
`environment.containerfile`) live under `examples/environments/<name>/` next to the
build context they use, and manifests reference them by `--src`-relative paths. They are not
task examples; the nested example uses the locally built worker image
(`src/Dockerfile.worker`) instead.

## Adding or changing an example

1. Create `examples/smoke/<name>/` with `package.json` (`"private": true`, `"type": "module"`),
   real source and real tests.
2. Add the task in `examples/smokehouse.yml`: `dir: smoke/<name>`, `packages:` stub tarball, ordered
   `scripts:`, `artifacts:`, `timeoutMs` when needed. Keep directory, task name and comments
   aligned with what the example demonstrates.
3. Reuse existing tarballs where possible; a new tarball also needs a `Makefile` target so
   `make deps` downloads it. Verify new dependency versions against the npm registry; pin
   `@playwright/test` to the exact version the other examples use, caret for the rest.
4. Verify with targeted runs (`docker compose run --rm --build smoke --task <name>`) and then
   `make e2e`. The user runs commands; follow `general.md`.
