# smokehouse runner architecture

> **Moved.** This document is superseded by the contributor docs:
> - [Architecture overview](docs/contributing/architecture/index.md)
> - [Run lifecycle](docs/contributing/architecture/run-lifecycle.md)
> - [Config and matrix pipeline](docs/contributing/architecture/config-and-matrix.md)
> - [Backends and containers](docs/contributing/architecture/backends-and-containers.md)
> - [Packaging and API](docs/contributing/architecture/packaging-and-api.md)
> - [Module map](docs/contributing/module-map.md), [Testing](docs/contributing/testing.md),
>   [Release](docs/contributing/release.md)
>
> User-facing documentation: [docs/index.md](docs/index.md).
> The content below is kept only until this file is deleted (`git rm ARCHITECTURE.md`); do not edit
> it — update the docs pages instead.

Status: pre-1.0 specification. This file is the normative contract of the runner and its
manifest (`smoke.config.yml`). The user-facing introduction lives in `README.md`.

## Purpose

`smokehouse` is a pre-publish gate for npm packages. It verifies the **packed tarball** — the
exact artifact `npm publish` uploads — by substituting it for the package's dependency inside
**standalone example projects**, then running those projects' own commands in a clean room on a
Node.js version matrix.

The whole runner reduces to: **copy an example, patch its dependencies with the given tarballs,
install, run the example's commands, collect declared artifacts, clean up.**

Consequences of that thesis:

- An example is an ordinary, self-contained project: `npm install && npm run build && npm test`
  works in its directory without smokehouse. Everything about _how_ to build/test/serve/drive a
  browser lives in the example (`package.json`, `playwright.config.ts`, …).
- `smoke.config.yml` only says **where** the example is, **what to patch**, **what to run**, and
  **what output to keep**. There are no task types, no page/browser contract, no injected page
  globals, no manifest DSL for processes or services.
- Smokehouse is not a test framework, not a CI system, not a container orchestrator. Docker
  Compose provides the substrate; smokehouse encodes the package-verification protocol that
  compose does not: tarball substitution with transitive `overrides`, read-only source, fresh
  workspaces, a Node matrix in one run, Chromium system libraries in the images, uniform exit
  code and summary.
- Container services (databases, queues) are out of scope: real containers belong to real
  compose; background processes belong to the example's own scripts.

## Terminology

| Term                 | Meaning                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **Stub package**     | A tarball (unreleased version) that replaces a dependency of the example                                                             |
| **Example**          | A standalone project directory under `$SMOKE_SRC` (`tasks[].dir`)                                                                    |
| **Task**             | One entry of `tasks[]`: optional example + stubs + commands + artifacts                                                              |
| **Run**              | One `(task, matrix combination, node version, pm target, peer combination)` execution                                                |
| **Workspace**        | The throwaway directory a run executes in (`<runsDir>/<slug(task)>@node<resolved version>-<pm label>[-<peer slug>][-<matrix slug>]`) |
| **Output artifacts** | Files the example writes (test results, reports, coverage), copied to `$SMOKE_OUT`                                                   |
| **Matrix**           | All runs expanded from tasks × matrix × Node versions × pm targets × peer combinations, in declaration order                         |

## Config file (`smoke.config.*`)

Without `--config`, smokehouse discovers a config file in `--src` (default cwd, or
`SMOKE_SRC`) probing extensions in exact order: TypeScript
`smoke.config.mts` → `smoke.config.ts` → `smoke.config.cts`, JavaScript `smoke.config.mjs` →
`smoke.config.js` → `smoke.config.cjs`, YAML `smoke.config.yml`, JSON `smoke.config.json` (first
existing wins; other matches are reported as ignored; none found lists the searched names in
order). The compound basename never collides with the `smokehouse` package specifier under a
`tsconfig` `baseUrl`. `--config <path>` skips discovery and selects an explicit supported file
(`.yaml` is rejected with the supported extension list). `smokehouse init` writes a
version-pinned unpkg schema directive into the starter YAML manifest; `update-schema` adds or
refreshes it in an existing YAML config (`--schema <remote|local>`, default `remote`: the unpkg
URL, or the installed package's `smokehouse.schema.json` as a path relative to the config file,
found by walking up from the config directory), and `validate` loads the config plus env
sources/templates without running tasks.

YAML keeps the existing parser; JSON is strict `JSON.parse`; JS/TS modules export a config object
or a sync/async factory `(env) => config` (called once before planning with the process
environment). JS/TS load via a lazily imported [jiti](https://github.com/unjs/jiti) loader
(`tsconfigPaths`, `alias: { smokehouse: <running package entry> }`, `fsCache: false`) so local TS
helper imports and `import { defineConfig } from 'smokehouse'` work from read-only mounts,
global/Docker installs and npx without a local devDependency. Every produced object goes through
the same `validateConfig` zod normalization; errors are labelled with the config file path.
`defineConfig` is a typing-only identity helper (`SmokeConfigInput`/`SmokeConfigFactory` derived
from `configSchema`). JS/TS configs execute arbitrary trusted project code in the CLI process;
task isolation/backends are unaffected.

```yaml
node: [lts, 22] # Node specs: numeric, 'lts' (all active LTS lines) or 'latest'; default ['22']
timeoutMs: 120000 # default per-command timeout, default 120000

packages: # global stubs applied to every task
  - artifacts/anylang-5.0.3.tgz
  - file: artifacts/prettier-3.10.3.tgz
    install: global # 'local' (default) | 'global'

pm: [npm, pnpm, yarn] # package manager targets, default [npm]

peers: # optional peer dependency matrix
  react: ["^18", "^19"]
  react-dom: ["^18", "^19"]

matrix: # optional custom matrix dimensions, default {}
  bundler: [vite, esbuild, webpack]
  db: [sqlite, postgres]

envFile: [smoke.env] # optional env file(s), relative to the manifest dir; forwarded into runs
env: # optional literal env vars forwarded into runs; values may use ${{ vars.NAME }}
  API_URL: http://127.0.0.1:3000

backends: # optional named backends; built-in names: host (reserved) and container
  local: { type: host }
  containers:
    type: container
    runtime: podman # podman (default) | docker | auto
    concurrency: 4 # number >= 1 | auto (default 1)
    environment: # optional; default image is DEFAULT_CONTAINER_IMAGE
      image: ghcr.io/primebitsorg/smokehouse-worker:latest
    # or: { containerfile, context, buildArgs }
    network: pasta # podman: pasta | none; docker: bridge | none
    limits: { memory: 4g, cpus: 2, pids: 512 }
    cache: # optional; default caches everything (container paths)
      fnm: /var/cache/smokehouse/fnm
      pm: /var/cache/smokehouse/pm
      npm: /var/cache/smokehouse/npm
      xdg: /var/cache/smokehouse/xdg
      browsers: /var/cache/smokehouse/browsers
    # cache: false
    mounts: [] # optional extra volume/host mounts
  # container: # optional; overrides the built-in container backend defaults
  #   type: container

policy: # optional global execution policy
  backend: containers # host | container | a declared name; omitted → auto-select
  overrides: {} # partial backend config (shallow top-level replacement)

tasks: # non-empty; declaration order is run order
  - name: fullstack # unique non-empty name
    dir: smoke/fullstack # optional example project, path relative to /src
    packages: # optional per-task stubs; override global entries by package name
      - artifacts/anylang-5.0.4-beta.tgz
    expect: # optional task-level output assertion (evaluated after all steps)
      all:
        - contains: "v${{ env.SMOKE_NODE_VERSION }}"
    scripts: [build, test] # optional: `npm run <name>` steps; `{ script, expect? }` objects allowed
    run: # optional: shell lines (`bash -c`), in order; `{ command, expect? }` objects allowed
      - node-check --strict
    artifacts: [test-results, playwright-report] # optional: paths relative to the run root
    node: 24 # optional per-task Node matrix override
    matrix: # optional per-task custom matrix override (replaces global; {} clears)
      bundler: [vite]
    timeoutMs: 60000 # optional per-task timeout override
    backend: containers # optional backend selection
    overrides: {} # optional partial backend config (shallow top-level replacement)
```

### Validation rules

- Unknown keys are rejected (strict schema); the manifest is validated before anything runs.
- Task names are non-empty and unique.
- A task must have at least one of `scripts` / `run`.
- `node` entries are positive integers, numeric specs (`22`, `22.12`, `22.12.3`, optional
  `v`), `lts`, or `latest`; other strings are rejected.
- `pm` entries are `npm | pnpm | yarn` shorthands or objects `{ name, version?, label?,
args?, ignoreScripts?, onIncompatible? }`; `version` is rejected for `npm` (npm follows the
  selected Node); labels are unique slugs; list is non-empty.
- `peers` is a mapping `packageName -> semverRange | semverRange[]` (non-empty); package names
  are valid npm names, ranges are validated with `semver.validRange`; per-task `peers`
  replaces the global map and `{}` clears it.
- `matrix` maps identifier-like names (`[A-Za-z_][A-Za-z0-9_]*`) to scalar values
  (`string | number | boolean`, normalized to trimmed strings) or non-empty lists; duplicate
  values in one list are rejected; per-task `matrix` replaces the global map and `{}` clears
  it; `${{ matrix.<name> }}` placeholders in `scripts`/`run` must reference an effective
  matrix name and are validated at load.
- `envFile` is a string or list of relative POSIX paths (no `..`, no leading `/`) resolved
  against the **manifest file's directory** (parent of `--config`), not `--src`; task entries
  are appended after the top-level list. `env` maps env-var names (`[A-Za-z_][A-Za-z0-9_]*`;
  `SMOKE_*` names are allowed and override the runner defaults in the child env) to string
  values or `null` (unset the variable for runs); task entries override top-level entries by
  name. String values may use `${{ vars.<NAME> }}` templates (see Environment variables below).
- `copy` is `{ exclude: string[] }` for `dir` copies: globs relative to the task dir (`*`/`?`
  stay in a segment, `**` crosses directories; patterns without `/` match a file or directory
  name at any depth; a trailing `/` matches directories only; no leading `/` or `..`). A
  matched directory is pruned (not descended). Built-in defaults are `node_modules`, `.git`,
  `.hg`, `.svn`, `.smokehouse`; global `copy.exclude` replaces the defaults, task
  `copy.exclude` replaces the global list, and `[]` copies everything. Patterns are literal
  (no template rendering).
- `expect` (task-level and per-step on `{ script, expect? }` / `{ command, expect? }` objects)
  is a strict expression tree: every node has exactly one assertion key (`all`/`anyOf` with
  non-empty lists, `not`, `contains`, `notContains`, `matches`/`notMatches` with a regex string
  or strict `{ pattern, flags? }`, or the step-only `exitCode` leaf with a non-negative integer
  or `nonZero`) plus the optional `stream` modifier (`stdout | stderr | combined`, default
  `combined`) on the four output leaves only; `stream` on groups or `exitCode` and `exitCode`
  at task level are config errors. Allowed regex flags are `i`, `m`, `s`, `u`, `v` (duplicates
  and `g`/`y`/`d` are rejected); flags and static regex patterns compile at load, patterns
  with templates compile after per-run env expansion. Matcher strings support
  `${{ env.<NAME> }}` and `${{ vars.<NAME> }}` templates (see below); unknown variables are
  config errors.
- Paths (`dir`, `artifacts`, `packages[].file`) are relative POSIX paths without `..` and
  without leading `/`; `artifacts` entries cannot be `.`. (`envFile` is manifest-relative, see
  above.)
- `timeoutMs` is a positive integer; `install` is `'local' | 'global'`.
- Package strings are a shorthand for `{ file, install: 'local' }`.
- `backends` maps backend names (`[A-Za-z0-9._-]+`, not `.`/`..`; `host` is reserved for
  the built-in host backend; `container` is the built-in container backend, which a
  `backends.container` entry may override with `type: container`) to `{ type: host }` or
  `{ type: container, runtime?, concurrency?, environment?, network?, limits?, cache?,
  mounts? }`; unknown keys are rejected. `policy` is `{ backend?, overrides? }`; `backend`
  may be `host`, `container` or a declared name; task `backend` selects a backend name and
  task `overrides` is a partial backend config (no `type` key).
- Overrides replace top-level backend config keys shallowly (nested objects such as
  `environment`, `limits`, `cache` are replaced wholesale). Naming a different `backend`
  at a scope starts from that definition and drops inherited overrides; naming the same
  backend keeps them. Effective config is validated per scope: host rejects container
  options and `concurrency > 1`; `podman` rejects `network: bridge`, `docker` rejects
  `network: pasta`; cache and mount paths must be distinct absolute container paths.
- Container defaults: `runtime: podman`, `concurrency: 1`, environment image
  `DEFAULT_CONTAINER_IMAGE` (`ghcr.io/primebitsorg/smokehouse-worker:latest`), runtime-default
  network, null limits, cache enabled with the paths above, empty mounts. The built-in
  `container` backend uses `runtime: auto` with these defaults when it is not declared.
  Environment image pull/build failures are wrapped as `ConfigError`s naming the image ref with
  remediation hints (registry login, `environment.image`/containerfile, install `fnm`). The
  release workflow sets both GHCR packages public, verifies anonymous pulls, and gates the
  GitHub release on an end-user smoke: on a clean runner without `fnm` it installs the packed
  CLI globally (`npm install -g`), then runs `smokehouse init` and `smokehouse` in a temp
  project (default paths, auto-selected container backend, public worker image).

### Package manager targets (`pm`)

Top-level `pm:` (default `[npm]`) is overridden per task like `node:`. Each entry becomes
one matrix dimension alongside the resolved Node versions (`runs = nodes × pm targets`):

```yaml
pm:
  - npm # bundled npm of each Node (version probed from metadata)
  - { name: pnpm, version: "12" } # newest 12.x compatible with each Node
  - { name: yarn, label: yarn-latest } # omitted/`latest` → newest compatible per Node
  - { name: pnpm, label: pnpm-13, version: "13.0.0", onIncompatible: skip }
```

- `version` accepts `latest` (default when omitted), exact (`4.19.0`), partial (`4.19`) or a
  semver range (`>=4`). Resolution runs **per Node version**: candidates are filtered by the
  PM release's `engines.node` (npm registry metadata for `pnpm` and `@yarnpkg/cli-dist`) and
  the highest remaining version is picked. `yarn` is Yarn 4 (Berry); Yarn Classic is not
  supported.
- `npm` targets use the Node-bundled npm (version from the Node dist index); setting `version`
  on npm is a config error.
- No compatible release: `onIncompatible: skip` records a `SKIP` outcome (reported in the
  summary, exit code unaffected); `error` (default) fails fast before installs.
- Non-default pnpm/Yarn versions are provisioned once per invocation with
  `npm install --prefix <pmDir>/<name>/<version> <pkg>@<version>` (host default
  `${XDG_CACHE_HOME:-$HOME/.cache}/smokehouse/pm`, compose volume
  `smoke-pm:/var/cache/smokehouse/pm`). Manager binaries are invoked by absolute path; their
  bin dir is on the per-run `PATH`.
- `args` is appended to the selected manager's workspace install; `ignoreScripts` disables
  lifecycle scripts for the workspace install and for npm global stub installs.
- `install: global` always uses npm (per-run `npm_config_prefix`).
- Stub pinning per manager: npm `overrides`, pnpm `pnpm.overrides` (+ `overrides` in
  `pnpm-workspace.yaml`), Yarn `resolutions`; fixtures' `packageManager` field is stripped.
- Run labels/paths include the target: `task @ node vX.Y.Z (Codename) · pnpm@12.31.0 [label]`,
  workspace `<slug>@node<version>-<label>`, artifacts `$SMOKE_OUT/<slug>@node<version>-<label>/`.

### Peer dependency matrix (`peers`)

Top-level `peers:` (default empty) is overridden per task like `node:`/`pm:`:

```yaml
peers:
  react: ["^18", "^19"]
  react-dom: ["^18", "^19"]
```

- Each range is resolved to the highest matching stable release from the npm registry metadata
  for that package (`PeerVersionIndex`), once per invocation; no matching release fails fast
  before any install: `No <pkg> release matches peer range "<range>"`.
- Combinations are the Cartesian product of all entries in declaration order (duplicates that
  resolve to the same versions are collapsed). The matrix is
  `task → node → pm → peer combination` (peers innermost):
  `runs = nodes × pm targets × Π(peer choices)`. Correlated pairs need separate tasks with
  single-choice ranges.
- Pins are injected into the copied workspace manifest before the normal manager install,
  merged with local stub pins: `dependencies[<peer>] = <exact version>` and the selected
  manager's override field (npm `overrides`, pnpm `pnpm.overrides` + `pnpm-workspace.yaml`,
  Yarn `resolutions`) set to the same exact version. If no `package.json` exists and pins are
  present, a minimal manifest is generated. `install: global` is unaffected by `peers`.
- Run labels append `· name@version …`; workspace/artifact dirs get `-<peerSlug>` where the
  slug is sanitized `name-version` pairs joined by `_` (e.g. `react-18.3.1_react-dom-18.3.1`);
  `SMOKE_PEERS` carries the space-separated `name@version` list.

### Custom matrix dimensions (`matrix`)

Top-level `matrix:` (default `{}`) is overridden per task like `node:`/`pm:`/`peers:`:

```yaml
matrix:
  bundler: [vite, esbuild, webpack]
  db: [sqlite, postgres]

tasks:
  - name: bundle
    run:
      - "npx ${{ matrix.bundler }} build smoke/bundle.config.ts"
      - "DATABASE_URL=file:${{ matrix.db }}.db node check.mjs"

  - name: pinned
    matrix:
      bundler: vite # scalar shorthand; replaces the global map
    run:
      - "npx ${{ matrix.bundler }} build"
```

- Placeholders `${{ matrix.<name> }}` (whitespace tolerant) are expanded in every template
  slot — `run:` lines, `scripts:` entries (npm script names), `expect:` matchers and `env:`
  literals — alongside `${{ env.<NAME> }}` and `${{ vars.<NAME> }}` (see "Environment
  variables"); `dir`, `artifacts` and `packages` paths are not templated, and `matrix:` values
  themselves are literal strings (template tags are config errors). Rendering uses
  [mustache](https://github.com/janl/mustache.js) with custom delimiters `${{` / `}}` and HTML
  escaping disabled, so substituted values are raw. Sections, partials, comments, unescaped
  tags, unknown variables and malformed templates are config errors. A literal `${{` is
  written `$${{`.
- Combinations are the Cartesian product of the entries in declaration order. The matrix is
  the outermost run dimension (`task → matrix → node → pm → peers`, peers innermost):
  `runs = Π(matrix choices) × nodes × pm targets × Π(peer choices)`. Incompatible `pm` targets
  are still reported once per `(task, node, pm target)` with no matrix tag (`SKIP` outcomes
  carry `matrix: []`).
- Run labels insert the combination after the task name:
  `bundle[bundler=vite, db=sqlite] @ node v22.20.0 (Jod) · npm@10.9.2`. Workspace/artifact
  dirs append `-<matrixSlug>` after the peer suffix, where the slug is sanitized
  `name-value` pairs joined by `_` (e.g. `bundle@node22.20.0-npm-bundler-vite_db-sqlite`);
  `SMOKE_MATRIX_<name>` exports each value to the run and `RunOutcome.matrix` records the
  combination.

### Environment variables (`env`, `envFile`)

Three template namespaces, rendered raw with the shared [mustache](https://github.com/janl/mustache.js)
engine (custom delimiters `${{` / `}}`, `$${{` escape), valid in every template slot
(`scripts`/`run` steps, step and task `expect` leaves, `env:` literals; `matrix:` values are
literal strings and reject template tags):

- `${{ matrix.<name> }}` — the run's matrix values.
- `${{ env.<NAME> }}` — effective run environment: forwarded keys (env files, `env:` literals,
  `--env`) plus runner defaults for `SMOKE_*` / `SMOKE_MATRIX_<name>` (declared values with
  those names override the defaults). Backend-independent contract (host ambient inheritance
  is not part of it).
- `${{ vars.<NAME> }}` — manifest-visible variables: every key the CLI resolved for templating.

Sources, lowest → highest precedence per name:

| # | Source | `vars` | forwarded (`env`) |
|---|---|---|---|
| 1 | auto `<manifest dir>/.env` (optional, [dotenv](https://github.com/motdotla/dotenv) format) | yes | no |
| 2 | manifest `envFile:` files (manifest dir; global then task, later wins) | yes | yes |
| 3 | CLI `--env-files <path>` (repeatable, CWD relative, later wins) | yes | yes |
| 4 | manifest `env:` literals (global → task, per-name merge) | yes | yes |
| 5 | ambient CLI env (overrides values of already-declared names only; never overrides declared `SMOKE_*` names — ambient `SMOKE_*` values are runner defaults) | yes | same value for forwarded keys |
| 6 | CLI `--env NAME=VALUE` / `--env NAME` (ambient lookup), repeatable | yes | yes |
| 7 | runner defaults `SMOKE_*`, `SMOKE_MATRIX_*` | no | injected into the child env first; declared values (layers 2-6) with those names override them per name |
| 8 | unset markers (`env: { NAME: null }`) | no | remove the name from the child env and both namespaces, overriding files/ambient/defaults; explicit CLI `--env` re-adds it |

- `env:` value templates: `vars` resolves against the non-literal layers only and plain or
  `vars`-only literals render once per task; literals that reference `matrix` or `env` are
  deferred in `ResolvedVariables.literals` and rendered per run in `createRunContext` against
  `{ matrix, vars, env: <pre-literal run env> }`, then merged with `renderRunVariables`. Same-map
  references (one literal reading another via `env.`/`vars.`) are validation errors, so cycles
  cannot occur. Env files are parsed into `{name: value}` maps via dotenv; malformed lines
  report `env file <path>:<line>`; missing explicit files are errors, a missing auto `.env` is
  fine.
- `run:`/`scripts:` templates render at execution time in `runStep` with
  `{ matrix, vars, env: ctx.env }` so `${{ env.SMOKE_SRC }}`/`SMOKE_WORK`/`SMOKE_OUT` reflect the
  actual backend run environment; `expect` evaluates with the same `{ env: ctx.env, vars,
  matrix }` view (never mutating the task process env).
- The child env is composed in `createRunEnv` as base env (or the container base env) →
  runner defaults (`SMOKE_*`, `SMOKE_MATRIX_*`) → forwarded keys → manager defaults →
  unset markers (`env: { NAME: null }` delete the name) → runner-controlled
  `PATH`/`npm_config_prefix`. Declared env may therefore override or unset `SMOKE_*` for that
  task/run and in `${{ env.* }}` templates, while the runner's copy/mount/artifact paths keep
  using its internal values. Auto-`.env`-only keys never enter the run env.
- Validation is split: `loadConfig` checks structure (one namespace list for every slot, tag
  syntax, task matrix names in steps and task `env:`, and rejects template tags in `matrix:`
  values), while `resolveConfigVariables` (after files are read) resolves literal templates and
  validates every `env`/`vars`/`matrix` name, reporting config errors with task/field paths and
  cross-namespace hints.

### Execution backends (`backends`, `policy`)

The runner plans runs exactly as before (`task → matrix → node → pm → peers`) and then
executes each run through a `RunnerBackend` selected per task:

- Resolution scopes are built-in defaults (`host` and `container`; a declared
  `backends.container` overrides the built-in container config) → global `policy` → task
  `backend` / `overrides`. Overrides shallow-replace top-level keys; a backend switch resets
  inherited overrides. Every scope is validated, so an invalid policy override fails even
  when tasks switch away. The effective backend is identified by a config key derived from
  its name and normalized config.
- Tasks with no backend selection and no overrides are implicit: before any run the runner
  asks the built-in candidates through each backend's `checkAvailability` in
  `DEFAULT_BACKEND_PREFERENCE` order (`host`, then `container` — the constant in
  `src/backends/backendfactory.ts` is the only knob), and uses the first available candidate for all
  implicit tasks, logged once as `backend: <name> (auto-selected)`. Explicit selections skip
  auto-selection. A selected backend that fails later in `prepare`/run never falls back to
  the next candidate. When no candidate is available, the run fails before any task with a
  `ConfigError` listing every candidate's reason and `Install:` guidance (header
  `no usable execution backend (checked: host, container)`, then one `name:` block per
  candidate).
- Availability is owned by each backend (`RunnerBackend.checkAvailability`): `host` checks
  `fnm`, `bash` and `tar` on `PATH` (Node.js itself comes from the CLI runtime); `container`
  reuses the runtime probe policy (usable rootless podman, or docker, per
  `runtime: podman | docker | auto`). Both `prepare` methods gate on the same check and throw
  the remediation text for explicitly selected backends too.
- `host` executes in the CLI environment (current lifecycle), is serial-only
  (`concurrency: 1`), and rejects container-only options.
- `container` executes each run in one ephemeral rootless container (own network
  namespace, filesystem, PID/IPC/UTS; fixed ports never collide):
  - Runtime: `podman` (default; requires rootless) / `docker` / `auto` (probes podman then
    docker for real usability via `info --format json`; never falls back to host). Podman
    ignores `network: bridge`, Docker ignores `network: pasta`; defaults are `pasta`
    (podman) / `bridge` (docker).
  - Environment: `environment.image` (pulled via the runtime if missing) or
    `containerfile` + `context` + `buildArgs` (built once per effective config into a local
    `localhost/smokehouse-env:<configKey>` tag — fully qualified because Podman prefixes
    unqualified local build tags with `localhost/`); resolved image id/digest go into
    provenance.
  - Per-run flow: stage `container/work` + `container/stubs` on the host (mirroring the
    container workspace, with `file:` refs pointing at container paths), create a container
    (`sleep infinity`, read-write ephemeral layer, `--cap-drop=ALL`,
    `--security-opt=no-new-privileges`, `shm-size 1g`, limits, labels), copy
    `<runDir>/container` to `/tmp/smokehouse` in one `cp` before start (Podman cannot create
    a missing nested destination parent, `/tmp` always exists), start it, run the lifecycle
    steps through `exec` (`fnm exec --using=<node>
    -- <cmd>`) with a constructed container env allowlist (`PATH` = the image's `PATH` plus
    workspace bins, `HOME=/tmp/smokehouse/home`, `FNM_DIR`, `XDG_CACHE_HOME`,
    `npm_config_cache`, `PLAYWRIGHT_BROWSERS_PATH`, manager vars, `SMOKE_*`; `SMOKE_WORK` =
    `SMOKE_SRC` = `/tmp/smokehouse/work`, `SMOKE_OUT` = `/tmp/smokehouse/out`), stream output
    into the host transcript and evaluate `expect` on the host, write the failure log on the
    host, copy declared artifacts out of the container (missing skipped, copy errors warn),
    and always remove the container (`kill` → `rm -f`; PID 1 is `/bin/sleep infinity`, which
    ignores SIGTERM, so a graceful `stop` would only burn its grace period). `network: none` /
    `cache: false` follow the config for task containers; the cache provisioning container
    keeps the runtime default network (`pasta`/`bridge`) so it can install Node.js and package
    managers. With `cache: false` provisioning happens inside the task container, so a
    `network: none` task needs an image that already provides the requested toolchain.
  - Mounts: only the per-run host dirs at `/tmp/smokehouse/out`, `/tmp/smokehouse/global` and
    `/tmp/smokehouse/home`, named cache volumes at their configured container paths, and
    user `mounts` (named volume or `--src`-relative host bind, optional `readOnly`). No
    source/workspace/CLI/socket/host-home mounts. User-supplied container paths must be
    idiomatic (under `/tmp`, `/var`, `/home`, `/root`, `/srv`, `/mnt`, `/opt`, `/etc`, `/usr`
    or `/run`) and must not overlap the workspace or each other.
  - Cache: named runtime volumes (not host dirs), labeled
    `io.smokehouse.cache*`/`managed`, named from the effective config key + image key per
    cache kind (`fnm`, `pm`, `npm`, `xdg`, `browsers`) — the image key is the image id/digest
    for registry images and a hash of the Containerfile, build args and context for locally
    built environments, so identical builds keep the same cache volumes. Default on; `cache: false`
    disables; `--no-cache` disables for an invocation; `--flush-cache` removes the
    environment's labeled cache volumes first. With cache enabled a short-lived
    provisioning container runs `fnm install <version>` per unique Node version and
    pnpm/Yarn prefix installs into the cache volumes once per group before runs; with cache
    disabled each run container provisions its own toolchain.
  - Lifecycle/safety: per-invocation session UUID, `0700` session dir under
    `$XDG_RUNTIME_DIR/smokehouse-sessions` (or tmpdir) with exclusive lock and atomically
    rewritten journal; container names/labels carry session/owner pid/boot id/run slug;
    startup GC removes only smokehouse-labeled containers from dead/rebooted/lockless
    sessions; a detached reaper process cleans session containers if the parent dies;
    abort kills and removes active containers; `--keep` exports the container workdir to
    the host run temp dir before the container is removed; containers are never kept.
    Container backends require a rootless runtime. Nested mode runs the CLI itself in the
    compose `nested` service (`src/Dockerfile`: Node.js + fnm + rootless Podman with `uidmap`
    helpers via file capabilities, `fuse-overlayfs`, `passt`, `buildah`, Chromium system
    libraries; compose opts into the non-root `smoke` user (uid/gid 2000) via `user:
    "2000:2000"` and `HOME=/home/smoke`, with `seccomp=unconfined`, `apparmor=unconfined`,
    `systempaths=unconfined`, `/dev/fuse`, `/dev/net/tun`; no Docker socket, added capabilities
    or privileged mode) against the self-test manifests under
    `examples/e2e/container-backend/` (`make e2e-container-backend`); cgroups are disabled
    there, so `limits:` is not supported, and the worker task image cannot run nested Podman by
    design (`--cap-drop=ALL --security-opt=no-new-privileges` breaks rootless uid mapping). The
    container-backend manifests use the worker image (`src/Dockerfile.worker`, the
    `DEFAULT_CONTAINER_IMAGE` default) built locally and loaded into nested Podman
    (`docker save ... | podman load`), either by name or extended through a Containerfile; the
    built-in `container` backend selection is covered with no declaration
    (`builtin-container.yml`) and with a declared `backends.container` override
    (`container-override.yml`). Non-root host mode runs the CLI self-test
    (`examples/e2e/cli/cli.yml`, `make cli-test`) in the compose `unprivileged` service: the
    same CLI image as uid/gid 2000 with `HOME=/home/smoke`, its own `out/unprivileged` mount
    and dedicated named cache volumes (`smoke-unprivileged-*`, never the CI host-mounted
    caches), so permission-dependent assertions and host-default behavior are exercised
    without root. Other host-backend self-tests (including the named host backend selection in
    `examples/e2e/features/backends.yml`) run inside the default `smoke` service (Docker is the
    isolation boundary there); nothing from `examples/` executes on the host.
- Runs are grouped by effective backend config; each group's `prepare` runs once before
  any of its runs (host: Node `fnm install` dedup + pnpm/Yarn prefix provisioning), then a
  worker pool bounded by that config's `concurrency` executes the group. Auto concurrency
  is `availableParallelism()`. Outcomes are stored at their planned index, so summary
  order stays declaration order regardless of completion order; a failed run never stops
  others. Abort broadcasts to all backends and dispose always runs.
- Backend provenance (name, kind, runtime, config key, and image data for containers) is
  recorded on `RunOutcome.provenance`; a `backend: backend <name>, kind …` provenance line is
  emitted only when explicit backend config is used, while implicit runs log the single
  `backend: <name> (auto-selected)` selection line.

### Output assertions (`expect`)

`expect` is available at task level (combined output of declared `scripts` then `run` steps)
and per step via step objects; plain string steps remain valid:

```yaml
tasks:
  - name: tools
    expect:
      all:
        - contains: "v${{ env.SMOKE_NODE_VERSION }}"
        - anyOf:
            - contains: "${{ env.SMOKE_PM_VERSION }}"
            - matches:
                pattern: "^node v"
                flags: i
    run:
      - command: node --version
        expect:
          matches:
            pattern: "^v${{ env.SMOKE_NODE_VERSION }}$"
            flags: m
      - '"$SMOKE_PM_BIN" --version'
```

- Expression grammar: one node = strict object with **exactly one assertion key** plus
  optional leaf modifiers (`stream`); groups nest arbitrarily: `all: [<expr>, ...]`,
  `anyOf: [<expr>, ...]`, `not: <expr>`; output leaves: `contains`, `notContains` (literal
  substrings) and `matches`, `notMatches` (regex string or `{ pattern, flags? }`); exit leaf:
  `exitCode: <code>` where `<code>` is a non-negative integer or `nonZero` (any status
  `>= 1`, step-level only). `stream: stdout | stderr | combined` is allowed only on the four
  output leaves (rejected on groups and `exitCode`); omitted or `combined` matches
  stdout+stderr in arrival order. The same recursive shape is a strict getter-recursive
  `z.xor` schema (separate step/task variants for `exitCode`) powering inferred runtime types,
  exclusified `SmokeConfigInput` types (exact one assertion key, non-empty tuples, step-only
  `exitCode`), and the generated draft-07 JSON Schema (`oneOf` branches, strict objects,
  `definitions` + `$ref` for recursive groups). Regex flags are constrained by a pattern in the
  schema; template/regex semantic checks stay runtime checks. The expect schemas are named
  definitions (`expectStep`/`expectTask`) whose branches carry `title`, `description` and
  `examples`; matcher values are non-empty (`minLength: 1`); the regex flag pattern rejects
  duplicates and the `u`+`v` combination; the task `scripts`/`run` requirement is added to the
  generated schema through `toJSONSchema`'s `override` hook. Regex-expressible manifest rules
  (relative paths without `..`, env variable names, copy globs) are zod regex checks so editors
  and runtime agree; rules needing resolved context (semver ranges, templates, unique task
  names, backend references, container path idioms) stay runtime checks. `validateConfig`
  pre-validates env names and normalizes `expect` trees before zod so targeted `ConfigError`s
  survive (prefixed with `<config> is invalid:`), and zod issue paths render as
  `tasks[0].run[1]`.
- Matcher strings reuse the shared [mustache](https://github.com/janl/mustache.js) template
  engine with custom delimiters `${{` / `}}`, raw output and `$${{` escaping. `${{ env.<NAME> }}`
  and `${{ vars.<NAME> }}` tags are allowed; known `env` names are the per-run vars (`SMOKE_SRC`,
  `SMOKE_WORK`, `SMOKE_OUT`, `SMOKE_NODE_VERSION`, `SMOKE_PM`, `SMOKE_PM_VERSION`,
  `SMOKE_PM_BIN`, `SMOKE_PEERS` and `SMOKE_MATRIX_<name>` for the task's matrix) plus forwarded
  keys, and `vars` names are the resolved manifest-visible variables. A literal `${{` is
  written `$${{`.
- Stream-aware capture: `CommandRunner.onOutput(chunk, stream)` carries `stdout`/`stderr`
  through the fnm wrapper and container `exec` (`ContainerExecOptions`); each step accumulates
  `stdout`, `stderr` and `combined` (arrival order) buffers, normalized per stream by
  stripping ANSI escape sequences and converting `\r\n` to `\n`. Step `expect` sees only that
  step's buffers; task `expect` sees the per-stream concatenation of all declared steps
  (`scripts` then `run`); install output is not part of task `expect`.
- Evaluation order: if the `expect` tree contains no `exitCode` leaf, the step must exit `0`
  (implicit check reported at `<root>.exitCode`, backward compatible); if it contains any
  `exitCode` leaf, the tree's own predicates define the exit expectation and a non-zero exit
  can pass. Timeout/cancel never reach `expect` and always fail the run. Step `expect` is
  evaluated immediately after the step; failure fails the run and skips remaining steps. Task
  `expect` is output-only (no `exitCode` leaves) and runs after every step succeeded.
  Assertion failures are ordinary run failures.
- Failure messages identify the failing matcher path and constraint, e.g.
  `Assertion failed at expect.all[0].contains: output does not contain "v22.20.0"`; combined
  matches say `output …`, stream-scoped matches name the stream (`stderr does not contain …`,
  `stdout matches …`), and exit assertions report `exit code is <actual>, expected <expected>`
  / `expected a non-zero status`. Paths are rooted at `expect`, `scripts[i].expect` or
  `run[i].expect`. Mistyped keys get a nearest-name suggestion (`Did you mean "contains"?`),
  and structural mistakes include a rewrite hint: wrap multiple assertion keys in an `all`
  group, move `stream` onto an output leaf, attach `exitCode` to a step.
- **Transcript preservation:** on any failed run the complete normalized transcript of every
  command executed in the run (global install, dependency install, declared scripts/run) is
  written without truncation to `<runDir>/smokehouse.log` and
  `<outDir>/<slug>@node<version>-<pm label>[-<peer slug>][-<matrix slug>]/smokehouse.log`
  before cleanup, independent of `--keep`. `saveFailureLog` returns that path; it is printed in
  the failure block (`transcript: <path>`, after the failure it explains) and in the `Failed:`
  index of the summary — never before the `FAIL` line. With `--no-output` only
  `<runDir>/logs/smokehouse.log` is written (no `<outDir>` copy) and the printed path is that
  run-local file. Successful runs and `SKIP` outcomes do not write the file; write errors warn
  and never mask the run error.

### Node version resolution

Node specs are resolved to concrete versions before any run, using the official Node.js
distribution index (`https://nodejs.org/dist/index.json`) and release schedule
(`https://raw.githubusercontent.com/nodejs/Release/main/schedule.json`):

The index is fetched once per invocation before any `fnm install`; a fetch failure or a spec
that matches no release aborts the whole invocation with no runs started.

- numeric partials (`22`, `22.12`) resolve to the newest matching patch; full versions
  (`22.12.3`) resolve to themselves and must exist in the index;
- `latest` resolves to the single newest release;
- `lts` expands to the newest patch of **every active LTS line** (LTS start passed, EOL not
  reached), newest major first — e.g. `26.4.1 (Lithium)`, `24.12.0 (Krypton)`,
  `22.20.0 (Jod)`;
- specs are deduplicated per task by resolved version (first occurrence wins, declaration
  order preserved), so `[latest, lts]` yields one run per unique version;
- an unknown spec or unmatched version fails the whole invocation before any install;
- runs, logs and artifacts use the resolved version and its codename
  (`==> app @ node v26.4.1 (Lithium)`, workspace `<slug>@node26.4.1`, artifacts
  `$SMOKE_OUT/<slug>@node26.4.1/`).

### Stub merging

Global `packages` apply to every task. A task's `packages` entries replace global entries with
the same package **name** (identity read from the tarball); other global entries remain.
Duplicate names inside one list are an error.

## Run lifecycle

1. Parse & validate the manifest; resolve each task's custom matrix combinations and render
   its `scripts`/`run` templates; load the Node release index and resolve each task's node
   specs into concrete versions (see _Node version resolution_), deduplicated per task in
   declaration order.
2. Resolve package manager targets per `(task × node)` (see _Package manager targets_);
   skipped targets become `SKIP` outcomes.
3. Resolve peer ranges per task (see _Peer dependency matrix (`peers`)_) into concrete
   combinations.
4. Backend preparation per effective backend config (host backend): ensure every resolved
   Node version once, deduplicated across that group's runs (`fnm install <version>`), then
   provision each required pnpm/Yarn version once into the PM prefix directory.
5. Resolve the global stub packages: read identity (`package/package.json` from the tarball
   bytes via the `tar` package → `name`, `version`), fail on missing/invalid tarballs.
6. For each run, in matrix order:
   1. **Fresh run temp directory** — `<runsDir>/<slug(task)>@node<resolved version>-<pm label>[-<peer slug>][-<matrix slug>]` is `rm -rf`'d and created with its `workdir/`; `stubs/`, `global/` and `logs/` are created as needed. `workdir/` is the copy of the target; `packages[].file` is an abstract source materialized into `stubs/`; the whole directory is removed after the run unless `--keep`.
   2. **Copy example** — if `task.dir` is set, its contents are copied into `workdir/`,
       skipping entries matched by the task's resolved `copy.exclude` globs and pruning matched
       directories.
   3. **Resolve stubs** — merge global + task stubs.
   4. **Materialize and inject stubs** —
      - stub tarballs are copied to `<runDir>/stubs/<name>/<version>.tgz` (the execution
        path may be remapped by the backend);
      - _local_ stubs: write `dependencies[<name>] = "file:<exec stubs>/<name>/<version>.tgz"`
        and the manager override field to the same spec in `workdir/package.json`. The
        example's own `package.json` is parsed and patched; if the example has none and local
        stubs exist, a minimal `{ name: "smokehouse-run", private: true }` manifest is generated.
        The package is added if the example does not declare it.
      - _global_ stubs: `npm install -g --no-audit --no-fund <exec stubs>/<name>/<version>.tgz`
        with `npm_config_prefix=<exec global dir>`; its `bin` lands on `PATH`, the package is
        not importable from the project.
   5. **Install** — if `workdir/` has a `package.json`, run
      `npm install --no-audit --no-fund` (with the task's Node). Plain `install` is used so
      stub overrides apply even if the example ships a lockfile in the copy.
   6. **Scripts** — for each `scripts` entry, `npm run <name>` in the workspace root. Its
      `expect` is evaluated immediately against that step's exit status and normalized
      per-stream output (steps without an `exitCode` leaf must exit `0`); failure fails the
      run and skips remaining steps.
   7. **Commands** — for each `run` entry, `bash -c <line>` in the workspace root, with the
      same inline step `expect` evaluation. Ordering is deterministic: **all `scripts` first,
      then all `run` lines**. Execution stops at the first failing step. Timeout/cancel always
      fails the step without evaluating its `expect`.
   8. **Task expectation** — after every declared step succeeded, evaluate task `expect` (if
      any) against the per-stream normalized output of the declared steps (output-only; no
      `exitCode` leaves).
   9. **Preserve failure log** — on failure, write the complete normalized transcript to
      `<runDir>/logs/smokehouse.log` and (unless `--no-output`)
      `<outDir>/<slug(task)>@node<resolved version>-<pm label>[-<peer slug>][-<matrix slug>]/smokehouse.log`
      before cleanup, regardless of `--keep`, and log the saved path.
   10. **Collect artifacts** — for each `artifacts` entry that exists in the execution
       workdir, copy it to
       `<outDir>/<slug(task)>@node<resolved version>-<pm label>[-<peer slug>][-<matrix slug>]/<entry>` (structure preserved). Missing
       paths are skipped with a log line; copy errors are warnings and never change the run
       result. Collection happens on success **and** failure, **before** cleanup. With
       `--no-output` collection is skipped (`artifacts: output disabled, skipped`) and
       `$SMOKE_OUT` points at a throwaway dir inside the run workspace.
   11. **Teardown & cleanup** — kill the run's process group, then delete the run temp
       directory unless `--keep`.

7. Print the summary in matrix order; exit `0` only if every run passed.

A failed run never stops the remaining runs. `timeoutMs` caps each spawned command
(`npm install`, each script, each `run` line); on timeout the whole process group is
SIGTERM'd, then SIGKILL'd after a grace period, and the run fails.

## Environment and process contract

- Orchestrator spawns (availability probes, `fnm install`, package-manager provisioning)
  receive the full ambient environment of the CLI process plus required overrides — never a
  partial env (a child env without `PATH` cannot resolve `fnm`). Run commands receive the env
  composed by `createRunEnv` (ambient base with declared overrides/unsets applied); the fnm
  wrapper does not merge the ambient env back, so unset names stay unset.
- Per-run environment adds:
  - `PATH` prefixed with `<exec workdir>/node_modules/.bin`, `<exec global dir>/bin` and the
    selected manager's bin dir (pnpm/Yarn targets);
  - `npm_config_prefix=<exec global dir>` for every command, so global installs stay inside
    the run temp directory (host) or container;
  - `SMOKE_SRC` (read-only source mount), `SMOKE_WORK` (exec workdir), `SMOKE_OUT` (output dir),
    `SMOKE_NODE_VERSION` (concrete), `SMOKE_PM` (name), `SMOKE_PM_VERSION` (concrete),
    `SMOKE_PM_BIN` (manager binary path or `npm`), `SMOKE_PEERS` (space-separated
    `name@version` list), `SMOKE_MATRIX_<name>` (one var per declared custom matrix
    dimension);
  - assertion templates (`${{ env.<NAME> }}`) resolve only from these per-run names;
  - Yarn runs force `YARN_NODE_LINKER=node-modules`, global cache, non-immutable installs and
    (with `ignoreScripts`) `YARN_ENABLE_SCRIPTS=false`; pnpm runs set `XDG_DATA_HOME` under the
    cache volume.
- Every command runs through `fnm exec --using=<resolved version> -- <cmd> ...` with `FNM_DIR`
  and `FNM_LOGLEVEL=error`.
- Commands run in their own process group; stdout/stderr are captured per stream for `expect`
  and the transcript. The run log is **compact** by default: `==> <label>` header, `  $ <command>`
  echo per step, a bounded preview of the step's output (`    │ <first non-empty line>`, clipped
  at 160 chars, plus `(+N lines)` when it printed more), the rendered `expect` checks of a
  passing step (`    ✓ <matchers>`, templates expanded, `all` flattened, `anyOf`/`not` nested,
  max 3 + `+N more`; task-level `expect` prints `    ✓ task expect: …` after the last step), and
  the `PASS`/`FAIL <label> (Ns)` result. Three levels: `compact` (default, above), `verbose`
  (streams every chunk guttered `    │ <line>`, line-buffered across chunks and closing its
  pending last line at every step boundary, and keeps the checks instead of the preview) and
  `quiet` (no per-run output at all — only `Summary:` and its
  `Failed:` index; warnings and `--debug` lines print). The level resolves per scope:
  CLI/`SMOKE_LOG` (`--log`/`--quiet`/`--verbose`) → step `log:` → task `log:` → global `log:` →
  `compact`; the invocation level overrides every manifest layer in both directions (facade
  `logLevel`/`quiet`/`verbose`). Informational one-liners (`backend:`, `SKIP`, `artifacts:`,
  `config: using`) follow the invocation level via `reporter.info`; warnings stay on the log.
  A quiet run that escalates a step prints its run frame (`==>`, `PASS`/`FAIL`, failure block) so
  the elevated step lines stay anchored. When runs can overlap (a group's concurrency > 1 or
  several backend groups) every run-scoped line (`$`, `│`, `✓`) is prefixed with a padded
  `<task>@node<version>` column; headers, `PASS`/`FAIL`, failure blocks and the summary keep the
  full label. A failed run prints a failure block after its `FAIL` line instead of the step
  preview/checks (config location `config: <file> — tasks[<name>].run[i]`, `step:`, `assertion:`
  or `exit code:`, guttered excerpt head 7 + `… N lines omitted` + tail 7, `transcript:` last).
  Colours (`PASS`/`✓` green, `FAIL` red, header/step/gutter dim) only for the built-in console
  logger on a TTY without `NO_COLOR`.
- No globals are injected into examples: no `smoke.done()`, no page objects, no browser
  contract. Browser tests are the example's own tooling (e.g. Playwright in its
  `devDependencies`, using the browsers baked into the image at `PLAYWRIGHT_BROWSERS_PATH`).

## CLI

| Flag / env                    | Default                     | Meaning                                               |
| ----------------------------- | --------------------------- | ----------------------------------------------------- |
| `--config <path>`             | discovered in `--src`       | Explicit config file (JS/TS/YAML/JSON); skipped discovery when omitted |
| `--src <dir>` / `SMOKE_SRC`   | cwd                         | Repository root to test (read-only for runs)          |
| `--out <dir>` / `SMOKE_OUT`   | `<src>/.smokehouse/out`     | Writable output directory (artifacts, failure logs)   |
| `--no-output`                 | off                         | Skip artifact collection and persistent output; `$SMOKE_OUT` is a run-local throwaway dir (wins over `SMOKE_OUT`; conflicts with `--out`) |
| `--debug`                     | off                         | Log every intermediate step with its duration (`debug: <label> (<n>ms)`) for diagnosing slow runs |
| `--log <level>` / `SMOKE_LOG` | manifest `log:` (default `compact`) | Run-log verbosity: `quiet` (summary only), `compact` (step echoes, bounded preview, checks) or `verbose` (stream every step output); overrides every manifest `log:` level |
| `--verbose`                   | off                         | Shortcut for `--log verbose` (mutually exclusive with `--quiet`/`--log`) |
| `--quiet`                     | off                         | Shortcut for `--log quiet`: suppress per-run output, print only the summary and `Failed:` index |
| `--runs <dir>` / `SMOKE_RUNS` | `<tmpdir>/smokehouse`       | Workspace root                                        |
| `--keep`                      | off                         | Keep workspaces after runs                            |
| `--task <name>`               | all                         | Run only this task                                    |
| `--no-cache`                  | off                         | Do not attach container cache volumes                 |
| `--flush-cache`               | off                         | Remove environment cache volumes first                |
| `--env-files <path>`          | —                           | Extra env file forwarded to runs (repeatable, CWD relative) |
| `--env <name[=value]>`        | —                           | Set a run env var; without `=value` reads the ambient env (repeatable) |
| `completion <shell>`          | —                           | Print a completion script for `bash`, `zsh` or `fish` |
| `init`                        | —                           | Write a starter `smoke.config.yml` with the version-pinned unpkg schema directive (`--config` selects the path, never overwrites) |
| `schema`                      | —                           | Print a JSON Schema (draft-07) for `smoke.config.yml` |
| `update-schema [file]`        | —                           | Add or update the `yaml-language-server` schema directive in a YAML config (`[file]`/`--config` selects, otherwise discovered in `--src`); `--schema <remote\|local>` picks the target (default `remote` = unpkg URL, `local` = relative path to the installed `node_modules/smokehouse/smokehouse.schema.json`, rejected by other commands) |
| `validate [file]`             | —                           | Load and validate a config, including env sources/templates, without running tasks |
| `-v`, `--version`             | —                           | Print the smokehouse version                          |
| `-h`, `--help`                | —                           | Usage                                                 |
| `FNM_DIR`                     | fnm's own default on a host; `/var/cache/smokehouse/fnm` in the image | Node runtime cache |
| `SMOKE_PM_DIR`                | `${XDG_CACHE_HOME:-$HOME/.cache}/smokehouse/pm` on a host; `/var/cache/smokehouse/pm` in the image | pnpm/Yarn prefixes |

Path defaults are host-neutral and resolved in `src/facade.ts` (`SMOKE_*` env → defaults);
`src/cli/cli.ts` embeds no filesystem locations and only forwards explicit flags. The Docker image
exports `SMOKE_SRC=/mnt/smokehouse/src`, `SMOKE_OUT=/mnt/smokehouse/out` and
`SMOKE_RUNS=/tmp/smokehouse` for its mounts (compose `smoke`/`nested`); the repo's compose
services pass `SMOKE_LOG` through from the host (the Makefile exports it from the optional
gitignored `.env.dev` or `LOG=`/`SMOKE_LOG=` on the command line, e.g. `make e2e LOG=verbose`).
Creating `outDir` or
`runsDir` fails before planning with a `ConfigError` naming the path and its `--flag`/`SMOKE_*`
override instead of a raw `EACCES`; default backend auto-selection logs each skipped candidate
(`backend: host unavailable: …`) before the chosen `backend: <name> (auto-selected)` line.

Exit code: `0` if every run passed, `1` otherwise (config/usage errors currently also exit `1`;
a distinct `2` is planned, see #24). Logging: compact per-run output rendered by the run reporter
(header, step echoes, bounded preview, `✓` checks, `PASS`/`FAIL` line, failure block), then a
summary (`Summary: N passed, M failed (of T) in <wall time>`, plus `(<sum> across runs)` when
runs overlapped) followed, when anything failed, by a `Failed:` index with each run's location,
reason and transcript path.

The manifest JSON Schema is generated from the validator's Zod schema and versioned by the
package version: `prepack` runs `npm run build && npm run schema` on every pack and publish.
`npm run schema` runs `tsx scripts/write-schema.ts`, which imports `renderConfigSchema` from
`src/cli/schema.ts` directly (no build artifact required) and writes `smokehouse.schema.json`, so the
npm tarball (`files`) always ships a schema matching the CLI it
ships with; the committed copy at the repo root serves the `main` raw URL. The schema carries no
`$id` — it is self-contained, so its version identity is the URL it is served from (npm CDN with
`@version`, `v<version>` GitHub tag, `main` raw for this repo's examples, or the installed
package path). There is no drift check: the published artifact is always generated fresh.

## Programmatic API

The npm package exposes a curated, side-effect-free root entry built by `tsdown` (`tsdown.config.ts`,
a devDependency; build-time Node `^22.18 || ^24.11 || >=26`). `dist/` contains only bundled entries,
not per-source modules: `index.js` (ESM) + `index.d.ts`, `index.cjs` (CJS) + `index.d.cts`,
`cli.js` (ESM bin with shebang) and `reaper.js` (ESM worker spawned by `launchReaper`). Runtime
`dependencies` stay external (`zod`, `yaml`, `dotenv`, `mustache`, `semver`, `picomatch`);
the ESM-only ones (`execa`, `strip-ansi`, `tar`) are inlined via `deps.alwaysBundle` because
Node's `require(esm)` namespace differs from bundler ESM-to-CJS interop.
`exports["."]` maps `import` to `index.js`/`index.d.ts` and `require` to
`index.cjs`/`index.d.cts`, with `main`/`module`/`types` fallbacks; runtime Node.js >= 22.12.

- `src/facade.ts` owns `runSmokehouse(options)`: it resolves the config input (`config` |
  `manifest` | `configPath`/`srcDir`), loads env sources/variables, applies `task` filtering and
  wires the real `RunnerDeps` (fs, spawn, fnm, release/registry indexes, backend factory, paths,
  env, clock, parallelism, logger, signal). Every seam is injectable (`log`, `env`, `signal`,
  `backends`, `backendOptions`, `fs`, `runner`, `nodevm`, indexes, `availableParallelism`,
  `now`, `reporter`). `verbose` builds a streaming reporter; colours default to a TTY without
  `NO_COLOR` for the built-in console logger. It returns `{ outcomes, summary, ok }` with
  JSON-serializable `RunOutcome[]` (`failure` carries the failure block data);
  `ok` is false when the signal is aborted. `cli.ts` only parses argv, dispatches CLI commands
  and maps the facade result/signal to the exit code.
- `src/index.ts` is the only public surface: facade, `loadConfig`, `ConfigError`,
  `formatSummary`, defaults, schema rendering, assertion/stub helpers, extension contracts
  (`RunnerBackend`, `BackendFactory`, `BackendFactoryContext`, `RunRequest`, `RunResult`,
  `BackendProvenance`, `RunFailureInfo`, `RunReporter`, `ContainerRuntime`,
  `NodeVersionManager`, `RunDeps`/`RunnerDeps` seams) and the concrete implementations needed
  to compose them.
- Extension contracts are experimental until 1.0; internal modules (workspace, session, reaper,
  run lifecycle, CLI wiring) are never re-exported, and deep imports are blocked by the
  `exports` map. `runSmoke(config, deps)` remains the advanced/test seam.
- The reaper worker is split into `src/reaper-entry.ts` (bundled as `reaper.js`); `launchReaper`
  resolves it beside the current bundle (CJS output relies on tsdown's `import.meta.url` shim), so
  bundling never triggers the reaper inside the library or CLI.
- The `examples/e2e/cli/cli.yml` `api` task installs the packed tarball as a local stub and checks
  ESM `import` + `runSmokehouse`, CJS `require` + `runSmokehouse`, NodeNext ESM/CJS declaration
  resolution (`check.ts`/`check.cts`) and `moduleResolution: bundler` typechecking, including a
  `smoke.config.ts` with `baseUrl: "."` (issue #84 filename/declaration regression).

## Module map

Modules live in entity directories under `src/` (`config/`, `runner/`, `container/`,
`backends/`, `toolchain/`, `session/`, `system/`, `cli/`), with each module's tests beside it;
the entries `facade.ts`, `index.ts` and `version.ts` (plus shared test helpers in `__tests__/`)
stay at the root.

| Module                | Responsibility                                                                                                                                            |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `errors.ts`           | `ConfigError`                                                                                                                                             |
| `paths.ts`            | Host directory guard: `ensureCreatableDir` wraps `mkdirp` failures into an actionable `ConfigError` naming the path and its `--flag`/`SMOKE_*` override |
| `config.ts`           | Parse YAML, validate/normalize with zod (incl. `backends`/`policy`/task backend+overrides, `env`/`envFile`; structural template checks); `defineConfig`, `SmokeConfigInput`/factory types |
| `suggest.ts`          | Nearest-name suggestions for mistyped manifest keys (edit distance, case-insensitive) |
| `configloader.ts`     | Config discovery order for `smoke.config.*` (`mts→ts→cts→mjs→js→cjs→yml→json`), explicit `--config`, YAML/JSON parsing, jiti JS/TS module/factory loading, ignored-candidate reporting |
| `containerdefaults.ts`| Default container image and cache paths shared by `config.ts` and the built-in container backend                          |
| `envfile.ts`          | Dotenv content parsing (path/line errors) and env-file reading through `WorkspaceFs`                                                                      |
| `variables.ts`        | Env source loading (`envFile`/`--env-files`/`.env`/ambient/`--env`), precedence resolution into per-task `vars`/`env`, template-name validation           |
| `policy.ts`           | Effective backend resolution (built-in host/container configs, policy/task scopes, shallow override, switch reset, implicit flag), validation, config keys |
| `backend.ts`          | `RunnerBackend` contract, capabilities, availability type, `RunRequest`/`RunResult`, provenance, backend factory types                                     |
| `backendfactory.ts`   | Default preference order, built-in candidate selection + no-usable-backend error; build backends from effective config (host or container)                |
| `hostbackend.ts`      | Host backend: availability check (fnm/bash/tar), prepare (Node/pm provisioning) and execute (shared lifecycle, artifacts, cleanup)                          |
| `containerruntime.ts` | `ContainerRuntime` contract + Podman/Docker CLI adapter (probe, images, volumes, containers, exec, copy, labels)                                          |
| `containerbackend.ts` | Container backend: shared runtime availability probe, runtime/image/cache/provisioning in `prepare`, per-run container execution, artifacts, `--keep`, abort |
| `session.ts`          | Container session (UUID, lock, atomic journal, labels), stale session GC                                                                                  |
| `reaper.ts`           | Detached parent-death reaper logic/launcher for session containers                                                                                        |
| `reaper-entry.ts`     | Dedicated reaper worker bundle entry (spawned as `dist/reaper.js` by `launchReaper`)                                                                      |
| `runlifecycle.ts`     | Run temp layout (`workdir`/`stubs`/`global`/`logs`), run context/env creation, staged-file + step lifecycle helpers                                       |
| `nodeversions.ts`     | Fetch Node release index/schedule; resolve `lts`/`latest`/numeric specs to concrete versions with dedupe                                                  |
| `packagemanagers.ts`  | Fetch pnpm/Yarn registry metadata; resolve PM versions per Node against `engines.node`; binary paths                                                      |
| `peers.ts`            | Fetch peer package versions; resolve ranges into peer combinations; labels/slugs                                                                          |
| `registry.ts`         | npm registry client: shared JSON fetch and validated packument `versions` lookup                                                                          |
| `template.ts`         | Shared mustache template engine: token validation, multi-namespace `${{ env.* }}`/`${{ vars.* }}`/`${{ matrix.* }}` checks + strict rendering, hints, `$${{` escaping |
| `matrix.ts`           | Resolve custom matrix combinations; matrix template wrappers; matrix labels/slugs/env                                                                     |
| `assertions.ts`       | Evaluate `expect` expression trees (`exitCode` leaf, `stream` modifier); normalize per-stream output (ANSI/CRLF); full transcript accumulation           |
| `artifacts.ts`        | Read stub identity from tarball bytes (`tar` package); resolve/merge stub sets                                                                                                 |
| `nodevm.ts`           | fnm wrapper: `ensure(version)` (deduped installs), `exec(version, cmd, args, opts)`                                                                       |
| `command.ts`          | `SpawnCommandRunner` over `execa`: timeout, cancel, force-kill grace, descendant kill, output streaming                                                  |
| `fs.ts`               | `WorkspaceFs` adapter over `node:fs` (+ `copyDir` with include filter; ancestor-walking `mkdirp` avoids Node's recursive-mkdir hang on pseudo filesystems) |
| `globs.ts`            | `dir` copy exclude matcher over `picomatch` (`*`, `?`, `**`, name-at-any-depth, dir-only) and built-in `DEFAULT_COPY_EXCLUDE`                             |
| `workspace.ts`        | Run env construction, stub materialization/injection into `package.json`, `npm install`/script/command runners, failure log, artifact collection, cleanup |
| `runner.ts`           | Orchestration: resolve stubs, resolve effective backends, group/prepare/schedule runs with concurrency, collect outcomes, provenance, summary             |
| `facade.ts`           | `runSmokehouse(options)`: config discovery/loading (YAML/JSON/JS/TS), env/variable loading, task filter, real `RunnerDeps` wiring, `{ outcomes, summary, ok }` result |
| `index.ts`            | Curated public API exports for the npm package root entry                                                                                                 |
| `clioptions.ts`       | CLI option spec (flags, placeholders, descriptions, array/boolean hints, completion hints, accepted `choices`, owning `command`), CLI commands and the `Commands:` help block |
| `completions.ts`      | Render bash/zsh/fish completion scripts from the CLI option/command spec (including option choice values)                                                 |
| `schema.ts`           | Render the JSON Schema for `smoke.config.yml` from `configSchema` via `z.toJSONSchema`                                                                    |
| `schemafile.ts`       | Schema directive targets: version-pinned unpkg URL, local target path relative to the config file, directive rendering/application                         |
| `configcommands.ts`   | Config-maintenance commands: `update-schema` directive edit (local schema walk-up from the config directory) and `validate` loader/env validation            |
| `init.ts`             | Starter `smoke.config.yml` template (with pinned schema directive) and exclusive write (never overwrites)                                                 |
| `version.ts`          | Package version imported from `package.json` (inlined at build time; no runtime filesystem access)                                                       |
| `cli.ts`              | `yargs` setup (option definitions, help, errors), command dispatch, signal handling; delegates runs to `runSmokehouse`                                   |
| `log.ts`              | `Logger`                                                                                                                                                  |
| `color.ts`            | `createColors(enabled)`: `PASS` green / `FAIL` red-bold / dim styles, no colour when disabled                                                           |
| `reporter.ts`         | `createRunReporter({ log, verbose, color })`: run header, step echo, verbose gutter streaming (line buffering, run tags), result line, failure block, excerpt truncation |
| `failure.ts`          | `RunFailureInfo` / `RunStepFailure` (step kind+index+command, assertion path, stream, exit code, output buffers, transcript path) and location/reason formatting |

All external effects are injected through `RunnerDeps`: `WorkspaceFs`, `CommandRunner`,
`NodeVersionManager`, `NodeReleaseIndex`, `PackageManagerVersionIndex`, `PeerVersionIndex`,
`BackendFactory`, `availableParallelism`, `Logger`, `now`, `paths`, `baseEnv`, `keepRuns`.
Real implementations are wired in `facade.ts` (shared by the CLI and the programmatic API);
unit tests use `memfs`, fake runners, fake backends, fake release/package-manager/peer indexes
and scripted results, never the real filesystem, network, real spawns, or a real browser.

Removed with this model: the `command`/`project`/`page` task types and their per-type
lifecycles, the page contract (`smoke.done()`/`smoke.fail()`, static server, `build`/`serve`/
`entry`), the global `setup:` block, and the runner's own Playwright dependency (the base image
keeps the browsers for examples).

## Invariants

- The source root (`--src`) is only read, never written; the run temp directory is the only
  scratch location and is deleted after the run unless `--keep`.
- Stub tarballs are materialized into `<runDir>/stubs` (`file:` refs never point at `--src`);
  injected only into the copied example, never into `/src`.
- Every spawned process gets the full ambient env + overrides; never a partial env.
- Every run starts from an empty run temp directory; no state leaks between runs or Node versions.
- Run order and summary order are deterministic (declaration order); one failed run never stops
  the others, including under per-backend concurrency.
- Effective backend selection/overrides are validated at load; overrides shallow-replace
  top-level keys and a backend switch resets inherited overrides.
- Backend provenance is recorded for every executed run; default (implicit host) logs stay
  unchanged.
- Artifacts are collected before cleanup and never affect the run result. Everything copied
  into `$SMOKE_OUT` (artifacts and `smokehouse.log`) is normalized after copying: chowned to the
  `out` directory's owner when smokehouse can (root containers), otherwise its directories are
  made world-writable (rootless nested Podman, uid 2000) so the host user can always delete it.
- Unknown manifest keys are rejected; a typo fails loudly instead of producing a false green.

## Testing

- Unit tests beside sources (`src/*.test.ts`, Vitest): `memfs` filesystem, fake command runner
  and node version manager, scripted outputs — no real FS, no real spawns.
- End-to-end: the compose stack runs every example inside Docker. `make e2e` runs the
  showcase (`examples/smoke.config.yml`) in the `smoke` service; `make e2e-features` loops the
  one-feature manifests under `examples/e2e/features/` (single: `make e2e-config
  CONFIG=...`); `make e2e-container-backend` loads the worker image into nested Podman and
  loops `examples/e2e/container-backend/*.yml` in the `nested` service (single:
  `make e2e-container-config CONFIG=...`).
- CLI self-test (`make cli-test`): `make pack` builds and packs the smokehouse tarball into
  `examples/artifacts/smokehouse.tgz`; compose runs `examples/e2e/cli/cli.yml` inside the
  smokehouse container, installs that tarball as a global stub, and asserts the installed
  binary's help, flags, nested run lifecycle, task filtering, `--keep`, error/exit-code
  behavior and the failure transcript with `expect`. It runs in CI before publish.
- Editor-surface self-test: `examples/e2e/features/config-invalid-expects.yml` never lets
  smokehouse load its invalid fixtures. A task `packages:` override installs the packed
  `smokehouse` tarball into the workspace (so the nested CLI and `tsc` resolve the installed
  package declaratively — no shell path discovery; `make e2e-features`/`make e2e-config` depend
  on `pack` for this), then validates a bad `smoke.config.yml` only against the generated JSON
  Schema (`smokehouse schema` + [Ajv](https://ajv.js.org/), draft-07) and typechecks a bad
  `smoke.config.ts` with [TypeScript](https://www.typescriptlang.org/) against the installed
  declarations, asserting the concrete diagnostics for wrong `expect:` values.

## Out of scope / planned

Out of scope by design: task types, a page/browser contract, a services/process DSL, container
orchestration, Windows containers.

Tracked in GitHub issues: concurrency (#19, #20), generated JSON Schema (#21), strict unknown-key
validation (#22), manifest version + `--version` (#23), exit-code taxonomy (#24), verbosity (#25),
cancellation (#26), install knobs (#27), pnpm/yarn (#28), image releases (#29), and the rest of
the backlog.
