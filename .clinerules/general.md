## What it is

Clean-room smoke tests for npm packages before publish: the runner installs the provided
packed tarballs into a fresh consumer workspace, then runs the manifest's tasks once per
Node.js version. No test framework API is provided: tests are ordinary shell commands,
node/tsx programs, fixture projects or HTML pages that use the installed package as a user would.

## Product decisions

- The CLI package is published to npm as `smokehouse` (Apache-2.0; `bin: smokehouse ->
dist/cli.js`, `files: ["dist"]`). `npm run release` runs typecheck, unit tests, build,
  `make cli-test` (which packs the tarball) and then `npm publish` (`prepack` rebuilds
  `dist/` and the JSON Schema); it does not run `make e2e` — the CI release gate covers the
  full smoke suite (`release-image.yml` passes `smoke: true`). Two Docker
  images are published to GitHub Container Registry: the CLI `ghcr.io/primebitsorg/smokehouse`
  and the worker task environment `ghcr.io/primebitsorg/smokehouse-worker`.
- Image tags apply to both images: `latest` = newest stable release only; `X.Y.Z` immutable +
  moving `X.Y`/`X`; `dev` = newest published image of any kind (including PR previews, do not
  pin); PR previews are `pr-<number>` and `pr-<number>-<sha>`. Releases are driven by the
  `package.json` version on `main` (idempotent when the version tag already exists; each image
  is checked and published independently). Both GHCR packages must stay **public**: they
  were made public once in the organization package settings — the workflow cannot do it
  (`GITHUB_TOKEN` can publish, install, delete and restore packages of the workflow
  repository but has no package-admin rights on org packages; the org packages API answers
  404 for it, and no PAT secret is configured). A fresh-runner `verify` job does anonymous
  `docker pull` of `latest` + version for both images (the guard that packages stay public),
  and an `end-user` shell job on a
  runner without `fnm` that installs the packed CLI globally, then runs `smokehouse init` and
  `smokehouse` in a temp project (default paths, auto-selected container backend, public
  worker image, artifact dirs under `<project>/.smokehouse/out`); the GitHub release job
  depends on both.
- The npm package also ships a typed dual ESM/CJS programmatic API bundled with `tsdown`:
  `exports["."]` has `import` (`dist/index.js` + `dist/index.d.ts`) and `require`
  (`dist/index.cjs` + `dist/index.d.cts`) conditions, plus `main`/`module`/`types` fallbacks;
  `dist/` contains only bundled entries (`index.js`, `index.cjs`, `index.d.ts`, `index.d.cts`,
  `cli.js`, `reaper.js`), never per-source files. `src/facade.ts` owns `runSmokehouse(options)`
  and the real `RunnerDeps` wiring; `cli.ts` is a thin argv/signal/exit wrapper over it.
  `src/index.ts` is the curated public surface (facade, `loadConfig`, `ConfigError`,
  `formatSummary`, defaults, assertion/stub helpers, extension contracts); workspace/session/
  reaper/run-lifecycle/CLI internals are never re-exported and deep imports are blocked by
  `exports`. Extension contracts are experimental pre-1.0; imports stay side-effect-free.
  `src/reaper-entry.ts` is a dedicated bundle entry spawned by `launchReaper` (`reaper.js`), so
  the reaper check never runs when library/CLI bundles are imported. `tsdown` is a devDependency
  (build-time Node `^22.18 || ^24.11 || >=26`); `tsconfig.json` still drives `npm run typecheck`.
  `make cli-test` includes an `api` task that installs the packed tarball locally and checks
  `import` + `require` runtime runs, NodeNext ESM/CJS typings and a bundler-resolution typecheck.
- TypeScript only. The CLI image's runtime stage contains compiled `dist/` + production
  `node_modules` only — never `.ts` sources; build happens in a multi-stage Docker build which
  packs the package (`npm pack`) and installs that tarball (`bin: smokehouse`, `files: ["dist"]`),
  so the image exercises the packaged artifact. Two Dockerfiles, both
  self-contained: `src/Dockerfile` is the CLI image on `node:26-trixie-slim` (Node.js + fnm +
  rootless Podman + `buildah` + Chromium system libraries via
  `playwright@1.66.1 install-deps chromium`; default `USER root`, uid 2000 `smoke` ready for
  compose non-root services; compose `smoke`, `unprivileged` (non-root host-backend CLI
  self-test) and `nested`; `/var/cache/smokehouse/*` dirs owned by `smoke` with `.keep`
  markers so fresh named volumes inherit that ownership), and `src/Dockerfile.worker` is the
  worker image on `debian:trixie-slim` (`DEFAULT_CONTAINER_IMAGE`; fnm + `git` + Chromium
  system libraries derived from the same Playwright `install-deps` in a throwaway Node build
  stage; no Node.js, no smokehouse, no Podman; root, no entrypoint). Layer order keeps
  expensive steps first (base/apt/fnm/Podman/user), then `package*.json` + `npm ci`, then `src`
  build/pack, then the CLI install and verification checks, with a BuildKit npm cache mount
  (`--prefer-offline`) so a `src` change does not redownload dependencies or reinstall the
  system packages.
- `tsconfig.json` lives at the package root (typecheck, `noEmit`); `tsdown.config.ts` bundles
  `dist/` (ESM+CJS library with bundled declarations, ESM CLI and reaper entries). `vitest.config.ts`
  is package-local.
- Caching uses compose **named** volumes under `/var/cache/smokehouse/`:
  `smoke-fnm → /var/cache/smokehouse/fnm` (FNM_DIR, Node runtimes),
  `smoke-npm → /var/cache/smokehouse/npm` (npm `_cacache`),
  `smoke-cache → /var/cache/smokehouse/xdg` (XDG cache),
  `smoke-pm → /var/cache/smokehouse/pm`, `smoke-browsers → /var/cache/smokehouse/browsers`.
  The `unprivileged` service uses separate named volumes (`smoke-unprivileged-*`) that are
  never overridden by the CI host-mount cache envs (their ownership is the CI runner user).
  Per-run workspaces are never cached — removed after each run. CLI/library path defaults are
  host-neutral and resolved in `src/facade.ts`: `srcDir` cwd, `outDir`
  `<src>/.smokehouse/out`, `runsDir` `<tmpdir>/smokehouse`, overridden by `SMOKE_SRC`,
  `SMOKE_OUT`, `SMOKE_RUNS`; `src/cli.ts` embeds no filesystem locations. `/mnt/smokehouse/*`
  and `/tmp/smokehouse` are only the Docker image's exported env/mount contract (compose
  `smoke`/`nested`); task containers use `/tmp/smokehouse/{work,stubs,global,out,home}` and
  `/var/cache/smokehouse/*`. Unwritable `out`/`runs` directories fail before planning with a
  `ConfigError` naming the path and its `--flag`/`SMOKE_*` override (`src/paths.ts`);
  auto-selection logs skipped candidates (`backend: host unavailable: …`) before the chosen
  `backend: <name> (auto-selected)` line.
- **Examples never touch the host**: every example and self-test runs smokehouse inside
  Docker — host-backend manifests via compose `smoke` (the CLI self-test via `unprivileged`,
  uid 2000), container-backend manifests via compose `nested` (rootless Podman inside the CLI
  image). Host-side steps are only container
  lifecycle (`deps`, `pack`, `build`, `ci-images`, save/load). The prerelease end-user smoke
  (CI `end-user` job in `release-image.yml`) is not an `examples/` self-test: it intentionally
  runs the packed CLI on the CI runner with a container runtime to prove the real user path.
  Never mount the Docker socket into a smokehouse container. One feature per self-test manifest, grouped by meaning in
  `examples/e2e/<group>/` (`cli`, `features`, `container-backend`); no "everything" manifests.
- **Self-tests cover host defaults without root**: the CLI self-test
  (`examples/e2e/cli/cli.yml`, `make cli-test`) runs in the `unprivileged` compose service as
  uid/gid 2000 (so root-only permission bugs fail), declares `SMOKE_SRC`/`SMOKE_OUT`/`SMOKE_RUNS:
  null` in the task `env:` (unset markers) so the nested installed binary sees no path
  variables, and asserts cwd discovery, `.smokehouse/out` and the unwritable-path error; never
  rely on the image's env to cover path defaults.
- **Host-manageable output**: smokehouse normalizes everything it copies into `$SMOKE_OUT`
  (artifacts and `smokehouse.log`): it chowns the run output tree to the `out` directory's
  owner when privileged (containers running as root), otherwise it chmods the copied
  directories 0777 (rootless `nested` uid 2000) so the host user can always `rm -rf out`.
  Targets pre-create `out` as the host user (chmod 0777 for non-root `nested`/`unprivileged`
  output dirs) and delete only fixed repo paths (`out`, `out/nested`, `out/unprivileged`);
  never mount arbitrary host paths into root containers for cleanup. Shell
  orchestration lives in `scripts/run-configs.sh`; the Makefile stays a thin target menu. It
  reads an optional gitignored `.env.dev` (`KEY=value` lines) and forwards `LOG`/`SMOKE_LOG`
  (`make e2e LOG=verbose`, or `SMOKE_LOG=…` in `.env.dev`) into the compose services (`smoke`,
  `unprivileged`, `nested` pass `SMOKE_LOG` through), so devs pick quiet or detailed logs
  without editing manifests; unset leaves the manifest `log:` levels in charge. The
  wrapper validates every config path first, builds the compose images once with
  `docker compose build --quiet` (skipped with `SKIP_IMAGE_BUILD=1`), runs each config with
  `docker compose --progress quiet run --rm -T <service> --config …` (no `--build`, compose
  progress suppressed; `--progress` is a global compose option), prints a `▶ examples/<rel>`
  marker (never `==>`), tees each config's combined output to `out/logs/<mode>/<rel>.log`
  (host-owned, removed by `make clean`), never fails fast, and ends with
  `Configs: N passed, M failed (of K) in <loop wall time>` plus the failing configs with their
  summary line and log path (exit `1`, exit-code and `^Summary: N passed, M failed` both
  consulted; each config's own `Summary:` carries its run-phase duration).

## Runner mechanics

- Node version manager: **fnm**; `FNM_DIR` when configured (image:
  `/var/cache/smokehouse/fnm`; host: fnm's own default); every command is spawned as
  `fnm exec --using=<resolved version> -- <cmd>`; `fnm install <version>` once per unique
  resolved version, deduped, in the backend `prepare` before that group's runs.
  `FNM_LOGLEVEL=error`.
- Orchestrator spawns get the full ambient env (the `env` passed into `main`,
  `deps.baseEnv`) plus overrides — never a partial env such as `env: {}`: a child env
  without `PATH` cannot resolve `/usr/local/bin/fnm` (`spawn fnm ENOENT`). Run commands get
  the composed run env (ambient base with declared overrides/unsets); `FnmNodeVersionManager`
  takes `baseEnv` for `ensure`, while `exec` uses the caller env as authoritative (no ambient
  re-merge, so `env: { NAME: null }` stays unset); `resolvePackages` / `readPackageIdentity`
  take `env`.
- Config file: discovery in `--src` (default cwd or `SMOKE_SRC`) probes `smoke.config.mts → .ts → .cts → .mjs → .js → .cjs → .yml → .json`
  (the basename is never the package name: `smokehouse.ts` would shadow the `smokehouse` specifier under `tsconfig` `baseUrl`)
  (first existing wins; ignored candidates reported; none found lists searched names); explicit
  `--config <path>` skips discovery (`.yaml` unsupported); YAML/JSON/JS/TS all go through the same
  zod validation/normalization (`src/config.ts`, `src/configloader.ts`). JS/TS default export is
  an object or sync/async factory `(env) => config` called once with the process env, loaded via a
  lazily imported `jiti` runtime dependency (`tsconfigPaths`, alias `smokehouse` to the running
  entry so global/Docker/npx configs need no local devDependency; local helper imports work);
  JS/TS execute trusted project code in the CLI process. `defineConfig` is a typing-only identity
  helper exported from the root; `SmokeConfigInput`/`SmokeConfigFactory` derive from
  `configSchema`; `ConfigModuleLoader` on facade options is the unit-test seam. **Strict**
  (unknown keys rejected), paths relative without `..`, a task needs `scripts` or `run`. One flat task shape:
  `name`, `dir?`, `copy?`, `packages?`, `scripts?`, `run?`, `artifacts?`, `node?`, `timeoutMs?`,
  `log?` (top level `log:` sets the default; step objects accept `log:` too);
  `copy.exclude` globs (`*`/`?`/`**`, no leading `/`/`..`, patterns without `/` match names at
  any depth, trailing `/` = dirs only) filter `dir` copies with matched directories pruned;
  built-in defaults `node_modules`, `.git`, `.hg`, `.svn`, `.smokehouse`; global replaces
  defaults, task replaces global, `[]` copies everything (`src/globs.ts`);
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
  `<pmDir>/<name>/<version>` (`SMOKE_PM_DIR` or `${XDG_CACHE_HOME:-$HOME/.cache}/smokehouse/pm`
  on a host; `/var/cache/smokehouse/pm` in the image and container backends); `install: global` stays npm; labels and
  run/artifact dirs include `-<label>`; per-run env adds `SMOKE_NODE_VERSION`, `SMOKE_PM`,
  `SMOKE_PM_VERSION`, `SMOKE_PM_BIN`, `SMOKE_PEERS`. `peers:` maps package name to
  `semverRange | semverRange[]`: ranges resolve to the highest matching release from registry
  metadata (`src/peers.ts`, `RunnerDeps.peerVersions`), combinations are the Cartesian product
  (peers innermost; `runs = nodes × pm × Π(peer choices)`), pins are injected into the workspace
  manifest `dependencies` + per-manager override fields alongside local stubs, labels/dirs
  append `· name@version` / `-<peerSlug>` when peers are present; no match fails fast before
  installs; `matrix:` maps identifier names to scalars or non-empty scalar lists (strings;
  duplicates rejected), per-task replace/clear; `${{ matrix.<name> }}`, `${{ env.<NAME> }}` and
  `${{ vars.<NAME> }}` are rendered by mustache (custom delimiters `${{`/`}}`, raw output,
  `$${{` escape) and allowed in every template slot (`scripts`/`run` steps, step and task
  `expect` leaves, `env:` literals; `matrix:` values are literal strings and reject tags);
  `env:` literals using `matrix`/`env` are deferred to `ResolvedVariables.literals` and render
  per run in `createRunContext` (pre-literal env, then `renderRunVariables`), `vars`-only ones
  render per task, literal-to-literal references are errors; structural checks at load, name
  checks in `resolveConfigVariables`; expansion is outermost
  (`task → matrix → node → pm → peers`; `runs = Π(matrix) × nodes × pm × Π(peers)`), labels
  insert `[name=value, …]` after the task name, dirs/artifacts append `-<matrixSlug>` after
  peers, env adds `SMOKE_MATRIX_<name>`; task/step `expect` (one assertion key
  `all`/`anyOf`/`not`, output leaves `contains`/`notContains`/`matches`/`notMatches` + flags
  `i m s u v` with optional `stream: stdout|stderr|combined`, or step-only `exitCode`:
  non-negative integer | `nonZero`) asserts per-stream captured output (normalized per stream);
  the same grammar is a strict getter-recursive `z.xor` schema (separate step/task variants,
  `src/config/config.ts`) with inferred runtime types, exclusified `SmokeConfigInput` types
  (exact one assertion key, non-empty tuples, step-only `exitCode`) and a draft-07 JSON Schema
  (`oneOf`, named `expectStep`/`expectTask` definitions + `$ref` for recursive groups, branch
  titles/descriptions/examples, non-empty matchers, regex flag pattern rejecting duplicates and
  `u`+`v`, raw input pre-normalized to preserve runtime error messages); regex-expressible
  manifest rules (relative paths, env names, copy globs) are zod regex checks and the task
  `scripts`/`run` requirement is added via `toJSONSchema` `override`; semantic rules needing
  resolved context stay runtime checks; pre-validation keeps targeted `ConfigError`s with the
  config path prefix, `tasks[0].run[1]`-style zod issue paths, typo suggestions and rewrite
  hints;
  trees without `exitCode` require exit 0 (implicit check at `<root>.exitCode`), trees with it
  may accept non-zero exits; timeout/cancel always fail before `expect`; step expect runs after
  each step, task expect after all steps (output-only, install output excluded); failed runs
  save the full normalized transcript to `smokehouse.log` in run dir + `$SMOKE_OUT/<runSlug>`
  (no truncation, independent of `--keep`); `timeoutMs` default 120000; `node` default `22`.
  No task types, no `setup`, no page/browser contract (`ARCHITECTURE.md` is the normative spec).
- Output contract (`src/runner/reporter.ts`, `failure.ts`, `loglevel.ts`, `src/system/color.ts`):
  three run-log levels — `compact` (default: `==> <label>` header, `  $ <command>` step echo, a
  bounded preview of the step output (`    │ <first non-empty line>` + `(+N lines)`, clipped at
  160 chars), the rendered `expect` checks of a passing step (`    ✓ <matchers>`, templates
  expanded via `summarizeExpect`, `all` flattened, `anyOf`/`not` nested, max 3 + `+N more`;
  task-level `expect` → `    ✓ task expect: …` after the last step), `PASS`/`FAIL <label> (Ns)`),
  `verbose` (streams the full output guttered `    │ <line>`, buffered across chunks with the
  pending line flushed at each step boundary, keeps the
  checks) and `quiet` (no per-run output; only `Summary:` + `Failed:` index; warnings and
  `--debug` still print). Levels resolve per scope: CLI/`SMOKE_LOG` → step `log:` → task `log:` →
  global `log:` → `compact` (facade `logLevel`/`quiet`/`verbose` → `RunnerDeps.logLevel` +
  `configLogLevel`; `src/runner/loglevel.ts` helpers); invocation level overrides every manifest
  layer in both directions. Informational one-liners (`backend:`, `SKIP`, `artifacts:`,
  `config: using`) go through `reporter.info` (gated by the invocation level); warnings stay on
  the `Logger`. A quiet run with an escalated step still prints its frame (`==>`, `PASS`/`FAIL`,
  failure block). When runs can overlap (group concurrency > 1 or several backend groups) every
  run-scoped line carries a padded `[<task>@node<version>]` prefix (computed once in `runSmoke`,
  passed as `BackendExecuteOptions.runTag`); headers, results and blocks keep full labels. A
  failed run prints a failure block after `FAIL` (config location, step, assertion or exit code,
  guttered excerpt head 7 + `… N lines omitted` + tail 7, `transcript: <path>` last) rendered
  from `RunFailureInfo` (`RunStepFailure` thrown by `runSteps`/step helpers →
  `RunResult.failure` → `RunOutcome.failure`, `error` kept); the summary is
  `Summary: … (of T) in <wall time>` (`(<sum> across runs)` when runs overlapped) and lists
  failures in a `Failed:` index. `Logger.line` stays one line per call (the reporter splits
  output); colours only for the built-in console logger on a TTY without `NO_COLOR`.
- Environment variables (`env:`, `envFile:`; `src/envfile.ts`, `src/variables.ts`):
  `envFile:` (string or list, resolved relative to the **manifest directory**; task entries
  appended) and CLI `--env-files <path>` (repeatable, CWD relative) merge env files parsed with
  dotenv (quotes/comments supported; `env file <path>:<line>` errors) and are forwarded into
  runs; `env:` literals/templates (global then task, per-name override) override files; ambient
  CLI env overrides values of declared names only, except declared `SMOKE_*` names (ambient
  `SMOKE_*` values are runner defaults: declared layers win); `--env NAME=VALUE` / `--env NAME` (ambient
  lookup) is highest; auto `<manifest dir>/.env` is template-only and never forwarded. Namespaces:
  `${{ env.NAME }}` = effective run env (forwarded keys + runner defaults), `${{ vars.NAME }}` =
  all CLI-resolved keys; unknown names and `env:` literal template errors fail config before runs
  (with cross-namespace hints). Run env order in `createRunEnv`: base env → runner `SMOKE_*`/
  `SMOKE_MATRIX_*` defaults → forwarded keys (declared `SMOKE_*` names override the defaults for
  the child and `${{ env.* }}`; runner copy/mount/artifact paths stay internal) → manager
  defaults → unset markers (`env: { NAME: null }` remove the name from child env and template
  namespaces, overriding files/ambient/defaults; CLI `--env` re-adds) → runner
  `PATH`/`npm_config_prefix`; `expect` evaluates with `{ env: ctx.env, vars }`.
- Stub packages (`packages:` global + per-task): `packages[].file` is an abstract source path;
  identity (`name`, `version`) is read from the tarball's `package/package.json` via
  `tar -xOzf`; task entries override global by package name. Each run materializes stubs into
  `<runDir>/stubs/<name>/<version>.tgz` and injects `file:` refs to the backend's execution
  path (never the `--src` path). Local (default): the run `package.json` gets
  `dependencies[<name>] = <manager override>[<name>] = "file:<exec stub>"` (manifest generated
  if the example has none); one `npm install --no-audit --no-fund` runs when a `package.json`
  exists. `install: global` = `npm install -g` into `<runDir>/global`; `npm_config_prefix`
  points there for every run command, bins on PATH, package not importable.
- Paths: `/mnt/smokehouse/src` is the read-only mount (`$SMOKE_SRC`); `/mnt/smokehouse/out` is writable (`$SMOKE_OUT`); each
  run gets a fresh temp directory
  `/tmp/smokehouse/<slug(task)>@node<version>-<pm label>[-<peerSlug>][-<matrixSlug>]` with
  `workdir/` (copy of `task.dir`), `stubs/`, `global/` and `logs/` (`--keep` retains it).
  `--no-output` disables persistent output: no out dir is created, artifacts are skipped
  (`artifacts: output disabled, skipped`), `$SMOKE_OUT` points at `<runDir>/out`, and failure
  transcripts stay only in `<runDir>/logs/`; it conflicts with `--out` and wins over `SMOKE_OUT`.
- Run lifecycle: fresh run temp dir → copy example into `workdir/` → materialize stubs →
  inject stubs (local manifest + global installs) → `npm install` if a `package.json` exists →
  `scripts` (`npm run <name>`) → `run` (`bash -c` lines) → collect `artifacts` from `workdir/`
  into `$SMOKE_OUT/<slug>/<path>` (on success and failure; missing skipped; copy errors warn) →
  cleanup run temp dir. First failing step fails the run; other runs continue.
- Execution backends (`src/backend.ts`, `src/policy.ts`, `src/hostbackend.ts`,
  `src/containerbackend.ts`, `src/backendfactory.ts`, `src/containerdefaults.ts`): manifest
  `backends:` (host | container), `policy: { backend?, overrides? }`, task `backend`/`overrides`;
  built-in names `host` (reserved, serial only) and `container` (built-in container defaults,
  overridden by a declared `backends.container` with `type: container`); `policy.backend`/task
  `backend` accept `host`, `container` or a declared name. Tasks with no backend selection or
  overrides are implicit: the runner auto-selects once per invocation by asking
  `DEFAULT_BACKEND_PREFERENCE` (`['host', 'container']` in `src/backendfactory.ts`) through each
  backend's `checkAvailability` (host: `fnm`/`bash` on PATH; container: runtime probe,
  rootless podman or docker per `runtime`); the first available candidate is used for all
  implicit tasks, logged once as `backend: <name> (auto-selected)`, and never falls back when
  it fails later; none available → `ConfigError` (`no usable execution backend (checked: …)`
  with per-candidate reason/`Install:`), aligned with #24. `prepare` gates on the same
  availability check and throws that remediation for explicit selections too. Overrides
  shallow-replace top-level keys; same-name selection keeps inherited overrides, switching
  backend resets them; every
  scope validated (host rejects container options/concurrency > 1; podman rejects bridge,
  docker rejects pasta; cache/mount paths are idiomatic absolute paths outside the workspace
  and must not overlap each other). Container
  defaults: `runtime: podman` (rootless required; `docker`/`auto` via probe; the built-in
  `container` backend uses `runtime: auto`, built by `builtinContainerBackendConfig()` in
  `src/policy.ts`),
  concurrency 1 (or `auto` = `availableParallelism`), environment default
  `DEFAULT_CONTAINER_IMAGE` (`ghcr.io/primebitsorg/smokehouse-worker:latest`, in
  `src/containerdefaults.ts`, re-exported by `src/config.ts`), cache enabled with default
  container paths (`cache: false`, `--no-cache`, `--flush-cache`), mounts []. `network: none`
  isolates task containers while
  the cache provisioning container keeps the runtime default network (`pasta`/`bridge`);
  with `cache: false` provisioning happens in the task container, so `network: none` needs an
  image that already provides the requested toolchain.
- Container backend execution is exec-driven (no CLI/agent mounted): host stages
  `<runDir>/container/{work,stubs}` and copies that directory to `/tmp/smokehouse` in one
  `cp` before start (Podman cannot create a missing nested destination parent); commands
  run via `podman/docker exec`
  with a container env allowlist; the per-run `out`, `global` and `home` dirs are
  bind-mounted at `/tmp/smokehouse/{out,global,home}`, cache volumes at their configured
  paths (`/var/cache/smokehouse/*` by default), plus user mounts; declared artifacts are
  copied out of the container; the container is always removed (`kill`→`rm -f`; PID 1 is
  `/bin/sleep infinity`, which ignores SIGTERM, so graceful `stop` is never attempted),
  `--keep` exports its workdir to the host run temp dir first; session UUID/lock/journal +
  startup GC + parent-death reaper cover cleanup; cache-enabled runs provision Node/pm once
  in a provisioning container, cache-disabled runs provision inside each run container.
  Container paths: `/tmp/smokehouse/work` (`SMOKE_WORK` and `SMOKE_SRC`),
  `/tmp/smokehouse/stubs`, `/tmp/smokehouse/global`, `/tmp/smokehouse/out` (`SMOKE_OUT`),
  `/tmp/smokehouse/home` (`HOME`).
- Scheduling: runs grouped by effective backend config; one backend instance per group;
  `prepare` once per group; worker pool bounded by that config's concurrency; outcomes stored
  at planned index (declaration-order summary); failures isolated; abort broadcasts to all
  backends, dispose always runs; provenance recorded in `RunOutcome.provenance` and logged
  (`backend: backend …, kind …`) only when explicit backend config is used, while implicit
  runs log the single `backend: <name> (auto-selected)` selection line.
- Per-run env: PATH prefixed `<exec workdir>/node_modules/.bin` and `<exec global dir>/bin`;
  `npm_config_prefix=<exec global dir>`; plus
  `SMOKE_SRC`, `SMOKE_WORK` (exec workdir), `SMOKE_OUT`, `SMOKE_MATRIX_<name>`. Commands run in their own
  process group; timeout = SIGTERM group, grace, SIGKILL; leftover children reaped on exit.
  `AbortSignal` flows from
  `cli.ts` (SIGINT=130/SIGTERM=143 handlers) through `RunnerDeps.signal` into command options:
  the active group is terminated, remaining runs are skipped, the workspace is cleaned up and
  the CLI exits 130/143 (`compose.yml` sets `init: true`).
- CLI: `--config`, `--src`, `--out`, `--no-output`, `--runs`, `--keep`, `--task <name>`, `--no-cache`, `--debug` (`src/debug.ts` timing lines through facade/runner/backends/lifecycle; keep new slow phases wrapped in `Debug.step`), `--log <quiet|compact|verbose>`, `--verbose` / `--quiet` (shortcuts for `--log verbose` / `--log quiet`; all three mutually exclusive), `SMOKE_LOG` env as the invocation-level default (flag > `SMOKE_LOG` > manifest),
  `--flush-cache`, `--env-files <path>` (repeatable; never name a CLI flag like Node's
  pre-scanned argv options `--env-file` / `--env-file-if-exists`: Node 22/24 scan the whole
  argv including script arguments and act on them before the CLI runs),
  `--env <name[=value]>` (repeatable;
  no value reads the ambient env), `--schema <remote|local>` (target of the
  `yaml-language-server` directive for `update-schema`, default `remote`; rejected by other
  commands; `local` walks up from the config file to the installed
  `node_modules/smokehouse/smokehouse.schema.json` and writes the relative path),
  `-v, --version` (package version from the manifest beside the
  module, printed alone), `-h, --help`, and commands `completion <bash|zsh|fish>` (shell completion
  script), `schema` (draft-07 JSON Schema for `smoke.config.yml` generated via `z.toJSONSchema`),
  `init` (writes a starter `smoke.config.yml` — `lts` across npm and pnpm, with the
  version-pinned unpkg `yaml-language-server` schema directive — in cwd, `--config` selects the
  path, never overwrites; `src/cli/init.ts`), `update-schema [file]` (adds or refreshes the
  schema directive in a YAML config; optional path argument/`--config` or discovery, `--schema`
  for the target) and
  `validate [file]` (loads config + env sources/templates without running tasks);
  option/command spec in `src/clioptions.ts` feeds the `yargs` parser and help (`src/cli.ts`) and
  the static completion scripts (`src/completions.ts`; yargs' built-in completion is
  shell-env-bound and dynamic, so `completion <shell>` stays a spec-driven renderer);
  `src/schema.ts` renders the schema;
  env `SMOKE_SRC`, `SMOKE_OUT`, `SMOKE_RUNS`, `FNM_DIR`. Exit 0 only if every run passed; one
  failed run never stops the remaining runs.
- Manifest JSON Schema: `smokehouse.schema.json` at the repo root for the `main` raw URL, shipped
  in npm `files`, versioned by the package version, no `$id` (version identity is the URL it is
  served from); `prepack` reruns `npm run schema` on every pack/publish so the tarball always
  ships a freshly generated schema — no drift check.

## Architecture / testability

- All external effects are injected through interfaces (`RunnerDeps`):
  `WorkspaceFs` (fs), `CommandRunner` (spawn), `NodeVersionManager`, `BackendFactory`,
  `availableParallelism`, `Logger`, `now`, `paths`, `baseEnv`, `keepRuns`. Real
  implementations: `createNodeFs` (`src/fs.ts`), `SpawnCommandRunner` (`src/command.ts`),
  `FnmNodeVersionManager` (`src/toolchain/nodevm.ts`).
- Source layout: entity directories under `src/` (`config/`, `runner/`, `container/`,
  `backends/`, `toolchain/`, `session/`, `system/`, `cli/`) hold each module with its tests;
  the root keeps `facade.ts`, `index.ts`, `version.ts`, `__tests__/` and the Dockerfiles.
  Relative imports are extensionless (no `.js` suffix; `tsconfig.json` uses `module: ESNext`
  + `moduleResolution: Bundler`), JSON imports keep `.json`. Build entries: `src/index.ts`,
  `src/cli/cli.ts`, `src/session/reaper-entry.ts`.
- Modules (inside those directories): `facade.ts` (`runSmokehouse` facade + real `RunnerDeps` wiring), `index.ts` (curated
  public API exports), `errors.ts` (`ConfigError`), `config.ts` (schema+normalize incl.
  backends/policy/overrides; `validateConfig`, `defineConfig`, config input types),
  `configloader.ts` (ordered config discovery, explicit `--config`, YAML/JSON parse, lazy jiti
  JS/TS loading/factories, ignored-candidate reporting), `containerdefaults.ts` (default container image + cache
  paths), `policy.ts` (effective backend, built-in host/container configs, override merge,
  validation, config key, implicit flag), `backend.ts` (backend contract/types, availability
  type), `backendfactory.ts` (default preference order, candidate selection + no-backend
  error, backend construction), `hostbackend.ts` (host availability+prepare+execute),
  `containerruntime.ts`
  (Podman/Docker CLI adapter, arg builders, probe), `containerbackend.ts` (container
  prepare/provision/execute/artifacts/abort/keep), `session.ts` (session lock/journal/GC),
  `reaper.ts` (parent-death cleanup helpers/launcher), `reaper-entry.ts` (dedicated
  reaper bundle entry spawned as `reaper.js`), `runlifecycle.ts` (run temp
  layout + context/env + staged-files/step orchestration), `nodeversions.ts` (Node release index +
  node spec resolution), `packagemanagers.ts` (pnpm/Yarn registry index + per-Node version
  resolution + binary paths), `peers.ts` (peer package registry versions + range
  resolution/combinations + labels/slugs), `registry.ts` (npm registry JSON fetch + packument
  `versions` validation), `envfile.ts` (dotenv parsing + `WorkspaceFs` env-file
  reads), `variables.ts` (env source loading, precedence into per-task `vars`/`env`, template
  name validation), `template.ts` (shared mustache multi-namespace validation/strict render +
  `$${{` escape), `matrix.ts` (custom matrix combinations +
  labels/slugs/env), `assertions.ts` (`expect` evaluator + output normalization + full
  transcript), `artifacts.ts` (tgz identity via the `tar` package, resolve/merge stub packages), `nodevm.ts` (fnm),
  `fs.ts` (fs adapter + `copyDir`), `workspace.ts` (example copy, stub materialization/pin
  injection per manager, install/script/command helpers, failure log, artifact collection,
  cleanup), `log.ts`, `color.ts`, `failure.ts` (`RunFailureInfo`/`RunStepFailure`),
  `loglevel.ts` (`quiet`/`compact`/`verbose` resolution + run-frame rule),
  `reporter.ts` (compact log, verbose gutter, failure block, excerpt), `runner.ts` (matrix +
  backend scheduling + summary), `clioptions.ts` (CLI
  option/command spec + commands help block), `completions.ts` (bash/zsh/fish script renderers),
  `schema.ts` (`configSchema` → JSON Schema), `init.ts` (starter manifest template + exclusive
  write), `version.ts` (package version from an inlined `package.json` import),
  `cli.ts` (yargs setup + command dispatch + signal/exit wrapper over the facade). `tasks.ts`,
  `browser.ts`, `http.ts` are removed.
- Unit tests live beside their source module inside its entity directory (vitest;
  `vitest.config.ts` includes `src/**/*.test.ts`; shared fakes/harnesses in
  `src/__tests__/{fakes,runner,containerbackend,tarball}.ts`). Rules:
  - Test files stay small and scannable: split by concern into meaningfully named files
    (`<module>.<concern>.test.ts`, e.g. `runner.nodeMatrix.test.ts`,
    `config.backends.test.ts`), one focused `describe` per file; split files past ~500-600
    lines. Never create an "everything" test file.
  - No generic test helpers/fixtures unless critically needed: keep each test self-contained;
    put setup in `src/__tests__/` only when multiple test files need the same harness (move
    the existing harness there instead of rewriting it).
  - **Never touch the real filesystem** in unit tests — use `memfs` via `createMemfsFs`;
  - **Never spawn real commands** — fake `CommandRunner` / `NodeVersionManager` / backends /
    `ContainerRuntime` recording calls and returning scripted results; no real Podman/
    Docker, reaper process or network in unit tests;
  - e2e is the compose stack (`make e2e` runs the showcase `examples/smoke.config.yml` in the
    `smoke` service). Self-tests live under `examples/e2e/` grouped by meaning:
    `cli/cli.yml` (`make cli-test`), `features/*.yml` (`make e2e-features`; one config with
    `make e2e-config CONFIG=e2e/features/<name>.yml`), and `container-backend/*.yml`
    (`make e2e-container-backend`; one with `make e2e-container-config
    CONFIG=e2e/container-backend/<name>.yml`). Every manifest runs inside Docker: host
    backend via `smoke`, container backend via `nested`.
    `make e2e-container-backend` builds the worker image (`src/Dockerfile.worker`), loads it
    into nested Podman (`docker save ... | docker compose run --rm -T --entrypoint podman
    nested load`), then runs the `nested` compose service (CLI image `src/Dockerfile`: Node +
    fnm + rootless Podman + buildah + Chromium system libs; compose opts into the non-root
    `smoke` user (uid/gid 2000) with `user: "2000:2000"` and `HOME=/home/smoke`,
    `seccomp=unconfined`, `apparmor=unconfined`, `systempaths=unconfined`, `/dev/fuse`,
    `/dev/net/tun`, no socket or added capabilities), where every task runs in a nested
    container from the worker image; cgroups are disabled there, so `limits:` is unsupported.
- `examples/` uses the published `anylang@5.0.3` (modules/ts showcase), `nanoid@6.0.2`
  (react/express/matrix) and `prettier@3.10.3` (CLI showcase, `install: global`) tarballs;
  `make deps` downloads them into `examples/artifacts/` which is gitignored.
  `compose.yml` builds `smoke` and `nested` from `./src/Dockerfile` and the build-only
  `worker` service from `./src/Dockerfile.worker` (`image: localhost/smokehouse-worker:local`)
  with context = package root; mounts `./examples:/mnt/smokehouse/src:ro`,
  `./out:/mnt/smokehouse/out` and the `/var/cache/smokehouse/*` cache volumes; the `nested`
  service uses the same source mount, `./out/nested:/mnt/smokehouse/out`, `user:
  "2000:2000"`, `HOME=/home/smoke` and a `smoke-podman` volume at
  `/home/smoke/.local/share/containers` (Podman graphroot, fixed uid 2000 user).

# Commands & tooling

- NEVER call `run_commands` for ANY purpose: not verification (the user
  runs all of it), not read-only exploration (`ls`, `find`, `grep`, `cat`
  included). It overrides any plan-mode or tool hint offering read-only
  shell inspection. Discover files via `search_codebase` / `read_files`;
  if the layout stays opaque, ask the user for a listing.
- Never read `node_modules`; use public types, docs, and first-party code.
- Definition of done (in order): `npm run typecheck` (tsc --noEmit) ->
  `npm test` (vitest run) -> `npm run build` (tsdown bundles `dist/`) ->
  `make e2e` (showcase in the CLI compose container) ->
  `make e2e-features` and `make e2e-container-backend` (self-tests) ->
  `make cli-test` (pack the smokehouse tarball and run the self-documenting
  `examples/e2e/cli/cli.yml` through the compose stack: installs the tarball as a global
  stub and asserts the installed binary with expectations; `make pack` builds and
  packs the tarball into `examples/artifacts/smokehouse.tgz`).
- When presenting changes, attach the relevant verification subset and
  what to check; never declare done without it.
- Clean up after yourself in the same task: remove what a change makes stale — dead methods,
  interface members, helpers and fakes, superseded tests/assertions, outdated comments — and
  rewrite docs/rules that describe the old behavior; never leave cleanup for the user or a
  follow-up.
- CI: `.github/workflows/ci.yml` is a reusable `workflow_call` single `test` job
  (`inputs.smoke` — slow container-backend tests on/off, default off; `inputs.ref` — optional
  checkout ref) running npm ci + typecheck + vitest, then `docker/build-push-action` steps
  (`load: true`; CLI always, worker only when `smoke` is true) with `type=gha` cache scopes
  `cli`/`worker`, then `make cli-test`, `make e2e`, `make e2e-features` and, only when
  `smoke` is true, `make e2e-container-backend` with `SKIP_IMAGE_BUILD=1`. Never run raw
  `docker buildx --cache-from/--cache-to type=gha` from a `run:` step: GitHub does not expose
  the cache URL/token there and the cache is silently unused — use
  `docker/build-push-action` (or expose the runtime env first). `pr-preview.yml` runs the
  fast suite (smoke off); `release-image.yml` passes `smoke: true` as the release gate before
  publishing images; manual `.github/workflows/smoke.yml` (`workflow_dispatch`, optional
  `ref`) runs the full smoke gate against any branch/tag/SHA/PR head
  (`ref=refs/pull/<n>/head`) and publishes nothing. Compose cache volumes are
  env-overridable (`SMOKE_*_CACHE`) so CI caches them via `actions/cache`.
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
