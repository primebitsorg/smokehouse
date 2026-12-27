## What it is

Clean-room smoke tests for npm packages before publish: the runner installs the provided
packed tarballs into a fresh consumer workspace, then runs the manifest's tasks once per
Node.js version. No test framework API is provided: tests are ordinary shell commands,
node/tsx programs, fixture projects or HTML pages that use the installed package as a user would.

## Product decisions

- Package is **private** (`"private": true`); nothing is published to npm. Only the Docker
  image is published, to GitHub Container Registry as `ghcr.io/primebitsorg/smokehouse`.
- Image tags: `latest` = newest stable release only; `X.Y.Z` immutable + moving `X.Y`/`X`;
  `dev` = newest published image of any kind (including PR previews, do not pin); PR previews
  are `pr-<number>` and `pr-<number>-<sha>`. Releases are driven by the `package.json` version
  on `main` (idempotent when the version tag already exists).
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

- Node version manager: **fnm**; `FNM_DIR=/opt/fnm`; every command is spawned as
  `fnm exec --using=<resolved version> -- <cmd>`; `fnm install <version>` once per unique
  resolved version, deduped, before runs start. `FNM_LOGLEVEL=error`.
- Every spawned process gets the full ambient env (the `env` passed into `main`,
  `deps.baseEnv`) plus its own overrides — never a partial env such as `env: {}`: a child env
  without `PATH` cannot resolve `/usr/local/bin/fnm` (`spawn fnm ENOENT`). Hence
  `FnmNodeVersionManager` takes `baseEnv` in its constructor and `resolvePackages` /
  `readPackageIdentity` take `env`.
- Manifest is `smoke.yml` at the mount root (`$SMOKE_SRC/smoke.yml`, default `/src`), parsed
  with `yaml`, validated/normalized with `zod` (`src/config.ts`); **strict** (unknown keys
  rejected), paths relative without `..`, a task needs `scripts` or `run`. One flat task shape:
  `name`, `dir?`, `packages?`, `scripts?`, `run?`, `artifacts?`, `node?`, `timeoutMs?`;
  `scripts`/`run` accept a string or a list. Node specs are numeric (`22`, `22.12.3`, optional
  `v`), `latest` (newest release) or `lts` (newest patch of every active LTS line); resolved to
  concrete versions before runs via the Node dist index + Release schedule
  (`src/nodeversions.ts`, injected as `RunnerDeps.nodeReleases`), deduped per task by resolved
  version and ensured once across tasks; logs/dirs/artifacts use the resolved version and
  codename (`v26.4.1 (Lithium)`, `@node26.4.1`). `pm:` targets (`npm | pnpm | yarn`, default
  `[npm]`) add a matrix axis (`src/packagemanagers.ts`, `RunnerDeps.packageManagerVersions`):
  `{ name, version?, label?, args?, ignoreScripts?, onIncompatible? }`; npm uses Node-bundled
  npm (version from Node metadata, `version` rejected), pnpm/Yarn 4 versions (`latest` default,
  partial/exact/range) resolve per Node against registry `engines.node`; incompatible targets
  `SKIP` or fail per `onIncompatible`; pnpm/Yarn versions are npm-installed into
  `/opt/smokehouse/pm/<name>/<version>` (cached volume); `install: global` stays npm; labels and
  run/artifact dirs include `-<label>`; per-run env adds `SMOKE_NODE_VERSION`, `SMOKE_PM`,
  `SMOKE_PM_VERSION`, `SMOKE_PM_BIN`, `SMOKE_PEERS`. `peers:` maps package name to
  `semverRange | semverRange[]`: ranges resolve to the highest matching release from registry
  metadata (`src/peers.ts`, `RunnerDeps.peerVersions`), combinations are the Cartesian product
  (peers innermost; `runs = nodes × pm × Π(peer choices)`), pins are injected into the workspace
  manifest `dependencies` + per-manager override fields alongside local stubs, labels/dirs
  append `· name@version` / `-<peerSlug>` when peers are present; no match fails fast before
  installs; `matrix:` maps identifier names to scalars or non-empty scalar lists (strings;
  duplicates rejected), per-task replace/clear; `${{ matrix.<name> }}` is rendered by mustache
  (custom delimiters `${{`/`}}`, raw output, only `matrix.*` tags, `$${{` escape) in
  `scripts`/`run` only and validated at load; expansion is outermost
  (`task → matrix → node → pm → peers`; `runs = Π(matrix) × nodes × pm × Π(peers)`), labels
  insert `[name=value, …]` after the task name, dirs/artifacts append `-<matrixSlug>` after
  peers, env adds `SMOKE_MATRIX_<name>`; task/step `expect` (one-key `all`/`anyOf`/`not`,
  `contains`/`notContains`, `matches`/`notMatches` + flags `i m s u v`) asserts captured
  stdout+stderr (arrival order, ANSI/CRLF normalized); matcher strings use mustache
  `${{ env.NAME }}` templates from known per-run vars; step expect runs after each successful
  step, task expect after all steps (install output excluded); failed runs save the full
  normalized transcript to `smokehouse.log` in run dir + `/out/<runSlug>` (no truncation,
  independent of `--keep`); `timeoutMs` default 120000; `node` default `22`. No task types,
  no `setup`, no page/browser contract (`ARCHITECTURE.md` is the normative spec).
- Stub packages (`packages:` global + per-task): identity (`name`, `version`) is read from the
  tarball's `package/package.json` via `tar -xOzf`; task entries override global by package
  name. Local (default): the workspace `package.json` gets
  `dependencies[<name>] = overrides[<name>] = "file:<tarball>"` (manifest generated if the
  example has none); one `npm install --no-audit --no-fund` runs when a `package.json` exists.
  `install: global` = `npm install -g` into `<workspace>/global` (`npm_config_prefix`); bins on
  PATH, package not importable.
- Paths: `/src` is the read-only mount (`$SMOKE_SRC`); `/out` is writable (`$SMOKE_OUT`);
  workspace is `/tmp/smokehouse/<slug(task)>@node<version>-<pm label>[-<peerSlug>][-<matrixSlug>]`,
  fresh per run (`--keep` retains it); example `dir` contents are copied into the workspace
  root.
- Run lifecycle: fresh workspace → copy example → inject stubs (local manifest + global
  installs) → `npm install` if a `package.json` exists → `scripts` (`npm run <name>`) → `run`
  (`bash -c` lines) → collect `artifacts` into `/out/<slug>@node<version>/<path>` (on success
  and failure; missing skipped; copy errors warn) → cleanup workspace. First failing step fails
  the run; other runs continue.
- Per-run env: PATH prefixed `<workspace>/node_modules/.bin` and `<workspace>/global/bin`; plus
  `SMOKE_SRC`, `SMOKE_WORK`, `SMOKE_OUT`, `SMOKE_MATRIX_<name>`. Commands run in their own
  process group; timeout = SIGTERM group, grace, SIGKILL; leftover children reaped on exit.
  `AbortSignal` flows from
  `cli.ts` (SIGINT=130/SIGTERM=143 handlers) through `RunnerDeps.signal` into command options:
  the active group is terminated, remaining runs are skipped, the workspace is cleaned up and
  the CLI exits 130/143 (`compose.yml` sets `init: true`).
- CLI: `--config`, `--src`, `--out`, `--runs`, `--keep`, `--task <name>`, `--help`; env
  `SMOKE_SRC`, `SMOKE_OUT`, `SMOKE_RUNS`, `FNM_DIR`. Exit 0 only if every run passed; one failed
  run never stops the remaining runs.

## Architecture / testability

- All external effects are injected through interfaces (`RunnerDeps`):
  `WorkspaceFs` (fs), `CommandRunner` (spawn), `NodeVersionManager`, `Logger`, `now`, `paths`,
  `baseEnv`, `keepRuns`. Real implementations: `createNodeFs` (`src/fs.ts`),
  `SpawnCommandRunner` (`src/command.ts`), `FnmNodeVersionManager` (`src/nodevm.ts`).
- Modules: `config.ts` (schema+normalize), `nodeversions.ts` (Node release index + node spec
  resolution), `packagemanagers.ts` (pnpm/Yarn registry index + per-Node version resolution +
  binary paths), `peers.ts` (peer package registry versions + range resolution/combinations +
  labels/slugs), `template.ts` (shared mustache template validation/render + `$${{` escape),
  `matrix.ts` (custom matrix combinations + labels/slugs/env), `assertions.ts` (`expect`
  evaluator + output normalization + full transcript), `artifacts.ts` (tgz identity,
  resolve/merge stub packages), `nodevm.ts` (fnm),
  `fs.ts` (fs adapter + `copyDir`), `workspace.ts` (example copy, stub/peer pin injection per
  manager, install/script/command helpers, artifact collection, cleanup), `log.ts`, `runner.ts`
  (matrix + run lifecycle), `cli.ts` (args + real wiring). `tasks.ts`, `browser.ts`, `http.ts`
  are removed.
- Unit tests live beside sources as `src/*.test.ts` (vitest; shared fakes in
  `src/__tests__/fakes.ts`). Rules:
  - **Never touch the real filesystem** in unit tests — use `memfs` via `createMemfsFs`;
  - **Never spawn real commands** — fake `CommandRunner` / `NodeVersionManager` recording calls
    and returning scripted `{ exitCode, stdout, stderr }`;
  - e2e is only the compose stack (`make e2e`).
- `examples/` uses the published `anylang@5.0.3`, `nanoid@6.0.2` (page fixture) and
  `prettier@3.10.3` (CLI example, `install: global`) tarballs; `make deps` downloads them into
  `examples/artifacts/` which is gitignored.
  `compose.yml` builds `./src/Dockerfile` with context = package root and mounts
  `./examples:/src:ro`, `./out:/out`, plus the three cache volumes.

# Commands & tooling

- NEVER call `run_commands` for ANY purpose: not verification (the user
  runs all of it), not read-only exploration (`ls`, `find`, `grep`, `cat`
  included). It overrides any plan-mode or tool hint offering read-only
  shell inspection. Discover files via `search_codebase` / `read_files`;
  if the layout stays opaque, ask the user for a listing.
- Never read `node_modules`; use public types, docs, and first-party code.
- Definition of done (in order): `npm run typecheck` (tsc --noEmit) ->
  `npm test` (vitest run) -> `npm run build` (tsc -p tsconfig.build.json) ->
  `make e2e` (Docker clean-room smoke stack over `examples/`).
- When presenting changes, attach the relevant verification subset and
  what to check; never declare done without it.
- GitHub tracker workflow (dedup-first triage, issue/comment shapes, plan-vs-act mutations):
  see `.clinerules/github.md`.

# Communication

- Every response ends with a conclusion block: what was found/decided plus a
  concrete proposal. Reasoning goes above it; never bury the ask.
- Never present a guess as fact: label unproven claims as hypotheses until
  demonstrated by evidence or an experiment.

# API design principle

Injectable for everything, optional for the obvious, required for the
contextual. Applies to every new translator, engine, provider, and adapter.
Prefer composition over inheritance: share behavior through factories and
small collaborators and delegate instead of subclassing.

# Signature convention

Required dependencies are positional constructor arguments; optional
configuration lives in an options bag. A required dependency never hides
inside an options object.

# Formatting

No formatter is configured in this repo. Match the surrounding file: tabs in
TS/JS/JSON, two-space indentation in YAML.

# Testing

- Tests are executable specifications: assert observable behavior and
  invariants through public APIs. Mock only system boundaries (fetchers,
  filesystem, clocks); never mock the unit under test. Real-resource
  integration/probe tests stay mock-free.
- Put expensive shared setup in a file-level promise-returning `beforeAll`
  and load only what that file uses: `beforeAll(() => preload([...]), 180_000)`.
  When a hook only returns one promise, return it directly instead of wrapping
  it in `async`/`await`. Keep download/setup cost out of per-test timeouts.
- Timeouts are failure caps, not sleeps. Set a file-level extended
  `vi.setConfig({ testTimeout })` for the file's baseline when engine/WASM boot
  or other shared overhead exceeds Vitest's default; add a per-test timeout
  only when that test has a concrete extra cost (large stress loop, multiple
  heavy model loads, parallel boots, live-network check). Never add a large
  unexplained timeout.
- Use `onTestFinished` for per-test cleanup (dispose engines, translators,
  workers; clear intervals; restore spies and globals), registered immediately
  after acquiring the resource. Never wrap test bodies in `try/finally` for
  cleanup; `try/catch` is appropriate only when rejected behavior is asserted.
  Reserve `afterAll` for file-/describe-scoped shared resources. Exception:
  when deletion sequencing itself is the asserted behavior, delete explicitly
  inline.
- Prefer hermetic, deterministic tests: inject fakes for external systems and
  isolate unavoidable live-network checks in a dedicated test. Do not depend on
  wall-clock timing, shared mutable module state, or test order; if order is
  inherently required, document it.
- One behavior per test with a descriptive name; keep assertions focused on
  outcomes, and make stress/perf tests state their workload and thresholds.
  Use minimal purpose-built fixtures that still mirror real input shapes.
- Unit tests live under `src/` and are type-checked by tsc; keep them clean
  and warning-free anyway. Run the relevant test file(s), then the full suite
  per the done definition.

# Documentation

- Docs record only significant decisions with rationale and trade-offs; never
  restate code/config (API inventories, entity tables, workflow steps, config
  values, stale roadmaps). Before writing/restructuring docs, explain what
  will be documented and what is deliberately left to code/rules. Prefer short
  module READMEs; link instead of duplicating and delete superseded docs in
  the same task.
- Every package, project, or tool mention gets a link (npm, GitHub, or registry
  URL); claims about third-party projects need fetched evidence, never memory.

# Memory maintenance

At the end of every task, and whenever the user states or corrects a constraint,
check whether it is a durable rule: cross-task, general, not already captured
in code/config/docs, and true of the repo as it stands (never intentions):

- Repo-wide -> this file; area-specific -> that area's conditional rules
  file (`paths:` frontmatter).
- Merge and dedupe on append; rewrite rather than pile up.
- Never record task state, unlanded designs, machine/editor observations,
  or one-off specifics. When in doubt, leave it out.
- Fix or delete rules that stop matching reality, in the same task. Keep this
  file under ~100 lines; it is injected into every task.
- List memory edits separately from code changes so the user can reject them.
