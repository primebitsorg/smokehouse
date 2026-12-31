# Testing and examples

Three layers: unit tests (Vitest), runner self-tests (`examples/e2e/`), and the user-facing
showcase (`examples/smoke/`). Everything under `examples/` executes smokehouse inside Docker; only
container lifecycle runs on the host.

## Unit tests

- Live beside their module inside its entity directory; `vitest.config.ts` includes
  `src/**/*.test.ts`; shared fakes/harnesses are in `src/__tests__/{fakes,runner,containerbackend,tarball}.ts`.
- Split by concern into meaningfully named files (`<module>.<concern>.test.ts`, e.g.
  `runner.nodeMatrix.test.ts`, `config.backends.test.ts`), one focused `describe` per file; split
  files past ~500–600 lines. Never create an "everything" test file.
- Keep each test self-contained; put setup in `src/__tests__/` only when multiple test files need
  the same harness.
- **Never touch the real filesystem** — use `memfs` via `createMemfsFs`.
- **Never spawn real commands** — fake `CommandRunner`, `NodeVersionManager`, backends and
  `ContainerRuntime`, recording calls and returning scripted results. No real Podman/Docker, reaper
  process or network in unit tests.
- General test rules (one behavior per test, hermetic fakes, `onTestFinished` cleanup, timeouts as
  failure caps) are in `.clinerules/general.md`.

## E2E stack (Docker only)

`compose.yml` builds the CLI image (`src/Dockerfile`) for `smoke`, `unprivileged` and `nested`, and
the build-only `worker` image (`src/Dockerfile.worker`, `localhost/smokehouse-worker:local`). The
source mount is `./examples:/mnt/smokehouse/src:ro`, output is `./out`. Shell orchestration for
config loops is `scripts/run-configs.sh`; the Makefile stays a thin menu.

| Layer | Service | Command |
| --- | --- | --- |
| Showcase (`examples/smoke.config.yml`) | `smoke` | `make e2e` |
| One host feature manifest | `smoke` | `make e2e-config CONFIG=e2e/features/<name>.yml` |
| All host feature manifests | `smoke` | `make e2e-features` |
| CLI self-test (`examples/e2e/cli/cli.yml`) | `unprivileged` (uid 2000) | `make cli-test` |
| Container backend manifests | `nested` (rootless Podman) | `make e2e-container-backend` / `e2e-container-config` |

- **Never run examples or self-tests on the host.** Host-side steps are container lifecycle only
  (`deps`, `pack`, `build`, `ci-images`, `save`/`load`). Never mount the Docker socket into a
  smokehouse container.
- The `unprivileged` service runs as uid/gid 2000 with dedicated cache volumes so
  permission-dependent assertions (`examples/e2e/cli/cli.yml` checks cwd discovery,
  `.smokehouse/out`, unwritable-path errors) fail if they depend on root.
- `make e2e-container-backend` builds the worker image, loads it into nested Podman (`docker save …
  | podman load`) and runs the manifests; cgroups are disabled there, so `limits:` is unsupported.
- `make e2e`/`e2e-features`/`e2e-config` depend on `make pack`: the packed smokehouse tarball
  (`examples/artifacts/smokehouse.tgz`) is installed through `packages:` by self-tests that exercise
  the CLI or the public API.
- Self-test manifests are YAML one-feature specifications (`examples/e2e/cli/`,
  `examples/e2e/features/`, `examples/e2e/container-backend/`); fixtures sit beside the manifest
  that uses them. Config-format fixtures under `examples/e2e/features/fixtures/config-*/` are
  validated in a nested CLI task against the installed package's JSON Schema (Ajv, draft-07) or
  typechecked against its declarations (TypeScript), pinning concrete diagnostics.
- Compose cache volumes are env-overridable (`SMOKE_*_CACHE`) so CI can cache them via
  `actions/cache`.

### Config loop wrapper

`scripts/run-configs.sh` is the config-loop wrapper behind the `make e2e*` targets: it validates
every config path first, builds the compose images once with `docker compose build --quiet`
(skipped with `SKIP_IMAGE_BUILD=1`), runs each config with
`docker compose --progress quiet run --rm -T <service> --config …` (no `--build`), prints a
`▶ examples/<rel>` marker, tees each config's combined output to
`out/logs/<mode>/<rel>.log` (host-owned, removed by `make clean`), never fails fast, and ends with
`Configs: N passed, M failed (of K) in <loop wall time>` plus the failing configs with their
summary line and log path (exit `1`; exit code and `^Summary: N passed, M failed` are both
consulted; each config's own `Summary:` carries its run-phase duration).

## Examples rules

These rules apply to everything under `examples/` and are the canonical version of
`.clinerules/examples.md`.

An example exists to demonstrate **real use of the code** the way a consumer uses it: it is executed
against the stub tarball from its manifest (patched into the fresh workspace as `dependencies` +
`overrides`), and it is an ordinary standalone project: `npm install` plus the example's own
scripts must work in its directory without smokehouse.

- **Layout.** The user-facing showcase lives in `examples/smoke.config.yml` with standalone projects
  under `examples/smoke/<name>/`. Runner self-tests live under `examples/e2e/<group>/` with their
  fixtures beside the manifest that uses them. At least one showcase example calls a real external
  API (`smoke/modules`); matrix/concurrency configs use offline stubs (`nanoid`).
- **One feature per manifest.** Never create an "everything" manifest; each self-test manifest
  covers one feature or tightly related group.
- **Manifests stay declarative.** Declare what a run installs and asserts with manifest fields
  (`packages:`, `dir:`, `expect:`). To make the package under test available (CLI on `PATH`,
  importable, type-resolvable), put its tarball in `packages:` (top-level or a task override) so the
  runner installs it into the fresh workspace. Never discover container/host layout in `run:`
  commands (`readlink`, `dirname`, `ln -s`, path/env probing). Put non-trivial setup in the fixture
  project/scripts and keep `expect:` self-documenting.

### Real execution, no simulation

- **Servers:** start a real server process (own `start` script, e.g. `node server.mjs`) and hit it
  from a **separate** client script over real HTTP with `fetch`. Orchestrate with
  [start-server-and-test](https://github.com/bahmutov/start-server-and-test) as the example's `test`
  script; the ready URL must be a route the server actually answers. Never import the app into the
  test process, and never manage processes with shell glue (`&`, `trap`, `sleep`, polling loops) in
  npm scripts, manifest `run:` lines or test code.
- **Browser/UI:** real app source (e.g. TSX) → real production build → [Playwright](https://playwright.dev/)
  Test driving the **built** output in a real browser. Start the preview server with Playwright's
  `webServer` (`npm run preview` / `vite preview`) and install the browser in the example's own test
  script (`playwright install chromium --only-shell && playwright test`); pre/post lifecycle hooks
  differ between package managers, so do not rely on `pretest`. Vitest unit tests are additive:
  render the real component into a real DOM (jsdom with Testing Library) and scope Vitest `include`
  so it does not collect Playwright `*.spec.ts` files. Never use a string/server render or mocks as
  a stand-in for the browser run.
- **Stub package:** the example must import and execute the task's `packages:` tarball at runtime;
  it must be genuinely used, not optional and not reimplemented.
- **Self-tests declare expectations, not shell pass/fail markers.** A step's command prints the
  observed state it asserts (actual values, with an explicit sentinel such as `<unset>` for missing
  variables) and its `expect:` states the expected output. Never assert with `test … && echo
  <marker>` or `|| echo <marker>`. Negative tests declare the expected status and stream in
  `expect:` (`exitCode: 1` plus `contains: …` with `stream: stderr`) instead of `sh -c '… 2>&1; echo
  exit:$?'` glue; bare checks use `expect: { exitCode: 0 }`. Manifests must read like specifications.
- **Nested smokehouse output is compact by default.** A self-test that asserts the *printed step
  output* of a nested `smokehouse` invocation passes `--verbose` (or `--log verbose`) to that
  invocation (the guttered `    │ <line>` form for every line); assertions on the compact shape
  (step echoes, bounded preview, `✓` checks, `PASS`/`FAIL`, failure block fields, `Summary:`, `Failed:`)
  run without the flag. Fixtures may set `log:` globally, per task or per step; CLI flags override
  them (`examples/e2e/features/log-levels.yml`).

### Runner constraints that shape examples

- Steps run sequentially (`scripts`, then `run`); each command's process group is killed when the
  command exits, so the example's npm script owns any server lifecycle — nothing survives into the
  next step.
- Fresh workspace per run: copied example + patched `package.json` + `npm install`; lockfiles are
  not authoritative.
- Runs are sequential in one container, so fixed loopback ports are fine; bind `127.0.0.1`
  explicitly in server and client. Concurrent container runs have their own network namespaces, so
  fixed ports never collide across runs.
- Declare browser output in `artifacts:` (`test-results`, `playwright-report`); raise `timeoutMs`
  for tasks with a heavy install or a browser download.

### Container environments

Containerfiles built by a `container` backend's `environment.containerfile` live beside the
manifest that uses them (`examples/e2e/container-backend/fixtures/containerfile/`) and extend the
locally built worker image (`FROM localhost/smokehouse-worker:local`). Container-backend manifests
cover both an image by name (`image.yml`) and a Containerfile with build args and context
(`containerfile.yml`).

## Adding or changing an example

1. Showcase project: create `examples/smoke/<name>/` with `package.json` (`"private": true`,
   `"type": "module"`), real source and real tests, and add the task in
   `examples/smoke.config.yml` (`dir: smoke/<name>`, `packages:` stub tarball, ordered `scripts:`,
   `artifacts:`, `timeoutMs` when needed). Keep directory, task name and comments aligned with what
   the example demonstrates.
2. Runner self-test: add one manifest per feature in the matching `examples/e2e/<group>/` directory
   with any fixture beside it.
3. Reuse existing tarballs where possible; a new tarball also needs a `Makefile` target so
   `make deps` downloads it. Verify new dependency versions against the npm registry; pin
   `@playwright/test` to the exact version the other examples use, caret for the rest.
4. Verify with the single-config target (`make e2e-config CONFIG=...` or
   `make e2e-container-config CONFIG=...`), then `make e2e`, `make e2e-features` or
   `make e2e-container-backend`.


