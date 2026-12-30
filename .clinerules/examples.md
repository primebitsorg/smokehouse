---
paths:
  - examples/**
---

# Examples (`examples/`)

An example exists to demonstrate **real use of the code** the way a consumer uses it: it is
executed against the stub tarball from its manifest (patched into the fresh workspace as
`dependencies` + `overrides`), and it is an ordinary standalone project: `npm install` plus
the example's own scripts must work in its directory without smokehouse.

## Hard rules for this repository's examples

- **Container-only execution.** Every example and self-test runs smokehouse inside Docker:
  host-backend manifests in the compose `smoke` service (the CLI container), container-backend
  manifests in `nested` (the CLI container with rootless Podman inside). Never run smokehouse
  or example/self-test commands on the host; host-side steps are limited to container
  lifecycle (`deps`, `pack`, `build`, `ci-images`, `save`/`load`). Never mount the Docker
  socket into a smokehouse container. The prerelease end-user smoke (`end-user` job in
  `release-image.yml`) is not an example/self-test: it runs the packed CLI on the CI runner by
  design (see `general.md`).
- **One feature per manifest.** Never create an "everything" manifest. Each self-test manifest
  covers one feature (or one tightly related group) and lives in a directory that groups
  manifests by meaning: `examples/e2e/cli/`, `examples/e2e/features/`,
  `examples/e2e/container-backend/`. Run one config with `make e2e-config CONFIG=<path>` or
  `make e2e-container-config CONFIG=<path>`.
- **Layout.** The user-facing showcase lives in `examples/smoke.config.yml` with standalone
  projects under `examples/smoke/<name>/`. Runner self-tests live under `examples/e2e/` with
  their fixtures beside the manifest that uses them. At least one showcase example calls the
  real `anylang` translation API (`smoke/modules`); matrix/concurrency configs use offline
  stubs (`nanoid`).
- **Config-format fixtures.** Feature manifests stay YAML (the runner executes them); self-tests
  for config discovery/formats put fixture configs beside the manifest under
  `examples/e2e/features/fixtures/config-*/` and invoke the installed `smokehouse` binary inside
  a task (nested CLI) so `--config`/discovery runs without a local `smokehouse` install.
  Invalid-config self-tests emulate the editor instead of running smokehouse's own validation
  against them: a bad YAML is validated only against the installed package's generated JSON
  Schema ([Ajv](https://ajv.js.org/), draft-07) and a bad TS config is typechecked with
  [TypeScript](https://www.typescriptlang.org/) against the installed package's declarations.
  Expectations pin the concrete schema/type diagnostics (offending property, paths, values),
  never generic "it failed" markers.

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
  `webServer` (e.g. `npm run preview` / `vite preview`) and install the browser in the
  example's own test script (`playwright install chromium --only-shell && playwright test`),
  as in `smoke/react`; pre/post lifecycle hooks differ between package managers, so do not
  rely on `pretest`. Vitest unit tests are additive: render the real component into a real DOM
  (jsdom with Testing Library), and scope Vitest `include` so it does not collect Playwright
  `*.spec.ts` files. Never use a string/server render or mocks as a stand-in for the browser
  run.
- **Stub package**: the example must import and execute the task's `packages:` tarball at
  runtime; it must be genuinely used, not optional and not reimplemented.
- **Manifests stay declarative.** A self-test manifest is a specification, not a shell script:
  declare what a run installs and asserts with manifest fields (`packages:`, `dir:`, `expect:`).
  To make the package under test available (CLI on `PATH`, importable, type-resolvable), put
  its tarball in `packages:` — top-level or a task override — so the runner installs it into
  the fresh workspace. Never discover container/host layout in `run:` commands (`readlink`,
  `dirname`, `ln -s`, path/env probing). Put non-trivial setup in the fixture project/scripts
  and keep `expect:` self-documenting (also documented in README `Examples`).
- **Self-tests declare expectations, not shell pass/fail markers.** A step's command prints the
  observed state it asserts (actual values, with an explicit sentinel such as `<unset>` for
  missing variables) and its `expect:` states the expected output. Never assert with
  `test … && echo <marker>` or `|| echo <marker>`: the shell exit status is not the spec, hides
  actual values on failure, and makes `expect` a tautology. Negative tests declare the expected
  status and stream in `expect:` (`exitCode: 1` plus `contains: …` with `stream: stderr`) instead
  of `sh -c '… 2>&1; echo exit:$?'` glue, and bare checks use `expect: { exitCode: 0 }` instead
  of `&& echo <marker>`. Manifests must read like specifications.
- **Nested smokehouse output is compact by default.** A self-test that asserts the *printed step
  output* of a nested `smokehouse` invocation passes `--verbose` (or `--log verbose`) to that
  invocation (the guttered `    │ <line>` form for every line); assertions on the compact shape
  (step echoes, the bounded `    │ <first line>` preview, `    ✓ <matchers>` checks, `PASS`/`FAIL`
  lines, failure block fields, `Summary: … in <time>`, `Failed:` index) run without the flag.
  Fixtures may set `log:` globally, per task or per step; `--quiet`/`--verbose`/`--log` on the
  nested invocation override the fixture's levels (`examples/e2e/features/log-levels.yml`).

## Runner constraints that shape examples

- Steps run sequentially (`scripts`, then `run`); each command's process group is killed when
  the command exits, so the example's npm script owns any server lifecycle — nothing survives
  into the next step.
- Fresh workspace per run: copied example + patched `package.json` + `npm install`; lockfiles
  are not authoritative.
- Runs are sequential in one container, so fixed loopback ports are fine; bind `127.0.0.1`
  explicitly in server and client. Concurrent container runs have their own network
  namespaces, so fixed ports never collide across runs.
- Declare browser output in `artifacts:` (`test-results`, `playwright-report`); raise
  `timeoutMs` for tasks with a heavy install or a browser download.

## Container environments

Containerfiles built by a `container` backend's `environment.containerfile` live beside the
manifest that uses them (`examples/e2e/container-backend/fixtures/containerfile/`) and extend
the locally built worker image (`FROM localhost/smokehouse-worker:local`). Container-backend
manifests cover both an image by name (`image.yml`) and a Containerfile with build args and
context (`containerfile.yml`).

## Adding or changing an example

1. Showcase project: create `examples/smoke/<name>/` with `package.json` (`"private": true`,
   `"type": "module"`), real source and real tests, and add the task in
   `examples/smoke.config.yml` (`dir: smoke/<name>`, `packages:` stub tarball, ordered
   `scripts:`, `artifacts:`, `timeoutMs` when needed). Keep directory, task name and comments
   aligned with what the example demonstrates.
2. Runner self-test: add one manifest per feature in the matching `examples/e2e/<group>/`
   directory with any fixture beside it.
3. Reuse existing tarballs where possible; a new tarball also needs a `Makefile` target so
   `make deps` downloads it. Verify new dependency versions against the npm registry; pin
   `@playwright/test` to the exact version the other examples use, caret for the rest.
4. Verify with the single-config target (`make e2e-config CONFIG=...` or
   `make e2e-container-config CONFIG=...`), then `make e2e`, `make e2e-features` or
   `make e2e-container-backend`. The user runs commands; follow `general.md`.
