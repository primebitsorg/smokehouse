## What it is

Clean-room smoke tests for npm packages before publish: the runner installs the provided
packed tarballs into a fresh consumer workspace, then runs the manifest's tasks once per
Node.js version. No test framework API is provided: tests are ordinary shell commands,
node/tsx programs, fixture projects or HTML pages that use the installed package as a user would.

## Product decisions

- Package is **private** (`"private": true`); nothing is published to npm. Only the Docker
  image is published, under the `primebits` namespace (`primebits/smokehouse`).
- Base image is `mcr.microsoft.com/playwright:v1.52.0-noble` (already pulled; update later),
  running Playwright `playwright@1.52.0` to match its Chromium.
- TypeScript only. The runtime image contains compiled `dist/` + production `node_modules`
  only — never `.ts` sources; build happens in a multi-stage Docker build.
- `tsconfig.json` lives at the package root (typecheck, `noEmit`); `tsconfig.build.json`
  extends it and emits `dist/`. `vitest.config.ts` is package-local.
- npm only for now; pnpm is in `ROADMAP.md`.
- Caching uses compose **named** volumes: `smoke-fnm → /opt/fnm` (FNM_DIR, Node runtimes),
  `smoke-npm → /root/.npm` (npm `_cacache`), `smoke-cache → /root/.cache` (XDG cache).
  Per-run workspaces are never cached — removed after each run.

## Runner mechanics

- Node version manager: **fnm**; `FNM_DIR=/opt/fnm`; every step is spawned as
  `fnm exec --using=<version> -- <cmd>`; `fnm install <version>` once per unique version,
  deduped, before runs start. `FNM_LOGLEVEL=error`.
- Manifest is `smoke.yml` at the mount root (`$SMOKE_SRC/smoke.yml`, default `/src`), parsed
  with `yaml`, validated/normalized with `zod` (`src/config.ts`). `expandRuns()` produces the
  `(task × node version)` matrix in declaration order; task `node:` overrides the global list.
  `timeoutMs` defaults to 120000; `node` defaults to `22`.
- Paths: `/src` is the read-only mount (`$SMOKE_SRC`); `/out` is writable (`$SMOKE_OUT`);
  run workspace is `/tmp/smokehouse/<task>@node<version>` (slugified); per run it is `rm -rf`'d
  and recreated; `--keep` retains it. `/src/smoke` is copied to `<workspace>/smoke`.
- Every run has the same lifecycle: fresh dir → switch Node → install artifacts → copy
  `smoke/` → run `setup` lines in the workspace → run the task.
- Artifacts (`packages:`): identity (`name`, `version`) is read from the tarball's
  `package/package.json` via `tar -xOzf`. Local installs (default) become `file:` deps plus
  `overrides` in the workspace `package.json`, installed with one `npm install`
  (`--no-audit --no-fund`). `install: global` = `npm install -g` with a per-run prefix
  (`<workspace>/global`, passed as `npm_config_prefix`); those bins are on PATH but the package
  is not importable. PATH for a run starts with `<workspace>/node_modules/.bin` and
  `<workspace>/global/bin`; env also gets `SMOKE_SRC`, `SMOKE_WORK`, `SMOKE_OUT`.
- Tasks: `command` (`bash -c` lines in the workspace), `project` (copy fixture dir → inject
  artifacts into its `package.json` deps/overrides → `npm install` → `scripts` as
  `npm run <name>` → `run` lines), `page` (copy fixture (package.json optional; if present inject
  - `npm install`) → optional `build` command → serve `serve:` (default `.`) on 127.0.0.1 with
    `/node_modules/` mapped to the fixture or workspace `node_modules` → open `entry:`
    (default `index.html`) in headless Chromium → wait for `smoke.done()`).
- Page contract: `smoke.done()` passes; `smoke.fail(msg)` fails; a `pageerror`, `console.error`,
  failed request (favicon excluded) or timeout fails; console mirrored to the log; on failure a
  screenshot is written to `/out/<task>-node<version>.png`. The `smoke` object is injected via
  Playwright `exposeFunction('__smokeReport')` + `addInitScript`.
- CLI: `--config`, `--src`, `--out`, `--runs`, `--keep`, `--task <name>`, `--help`; env
  `SMOKE_SRC`, `SMOKE_OUT`, `SMOKE_RUNS`, `FNM_DIR`. Exit 0 only if every run passed; one failed
  run never stops the remaining runs.

## Architecture / testability

- All external effects are injected through interfaces (`RunnerDeps`):
  `WorkspaceFs` (fs), `CommandRunner` (spawn), `NodeVersionManager`, `PageDriver`, `Logger`,
  `now`. Real implementations: `createNodeFs` (`src/fs.ts`), `SpawnCommandRunner`
  (`src/command.ts`), `FnmNodeVersionManager` (`src/nodevm.ts`), `PlaywrightPageDriver`
  (`src/browser.ts`).
- Modules: `config.ts` (schema+normalize+expand), `artifacts.ts` (tgz identity),
  `nodevm.ts` (fnm), `fs.ts` (fs adapter + `copyDir`), `http.ts` (static server +
  `resolveRequestPath`), `browser.ts` (PageDriver), `log.ts`, `runner.ts` (matrix + run
  lifecycle), `cli.ts` (args + real wiring).
- Unit tests live beside sources as `src/*.test.ts` (vitest; shared fakes in
  `src/__tests__/fakes.ts`). Rules:
  - **Never touch the real filesystem** in unit tests — use `memfs` via `createMemfsFs`;
  - **Never spawn real commands** — fake `CommandRunner` / `NodeVersionManager` recording calls
    and returning scripted `{ exitCode, stdout, stderr }`;
  - browser interactions are faked through `PageDriver`;
  - e2e is only the compose stack (`make e2e`).
- `examples/` uses the published `transly@2.0.0` tarball (and `nanoid@6.0.2` for the page
  fixture); `make deps` downloads them into `examples/artifacts/` which is gitignored.
  `compose.yml` builds `./src/Dockerfile` with context = package root and mounts
  `./examples:/src:ro`, `./out:/out`, plus the three cache volumes.
