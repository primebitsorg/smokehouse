# smokehouse

Clean-room smoke tests for packages you are about to publish to npm.

`smokehouse` installs your **packed tarball** — the exact artifact `npm publish` would upload —
into a fresh consumer project (on the host or inside an ephemeral Linux container), then runs
the tasks you declared in `smoke.config.yml`. Every task runs once per Node.js version you list (and
per package manager, peer range, custom matrix value or backend you configure). The exit code
is `0` only when every task passed on every run.

## Why not just CI or a Makefile?

Because your CI tests the repository, while users install the tarball. Those are two different
artifacts with different rules, and nearly every "green CI, broken release" bug lives in the
gap between them:

- CI runs the source tree with `node_modules` populated by devDependencies; hoisting makes
  undeclared dependencies look fine.
- Tests usually run through a bundler/test-runner resolver that is more permissive than Node
  (directories, extensionless paths, path aliases); the emitted `dist/` and the `exports` map
  are never exercised from a clean install.
- Whatever Node.js version the runner happens to have is tested, not the versions you claim in
  `engines`.
- Real failures: a file missing from `files`, a wrong `exports` condition, a `bin` that does
  not exist after install, a dependency forgotten in `dependencies`, an import that works in
  Vite but is illegal in Node ESM, TypeScript types that do not resolve for consumers.

We hit this while building the demo: `transly@2.0.0` shipped an ESM entry that imported a
dependency's directory subpath — legal in CJS and in bundler/test-runner resolvers, illegal in
native Node ESM. Installing the real tarball into an empty project failed immediately with
`ERR_UNSUPPORTED_DIR_IMPORT`, while `require()` of the same package passed.

**"OK, but why not add that check to my CI?"** — Do it; that is exactly how `smokehouse` is
used. CI answers _when and where_ a job runs; `smokehouse` answers _what_ it runs. Hand-writing
the harness in a workflow or a Makefile means re-implementing, for every repository: a Node.js
version matrix (version manager, installs, caches), `npm pack` plus a clean install as a
`file:` dependency with `overrides` (or a global prefix and `PATH`), a fresh workspace per run
with the repository mounted read-only, Chromium and its system libraries for page tests,
timeouts, failure isolation, a summary and exit codes.

**"Then why not a Makefile?"** — For one Node.js version, no browser and no fixtures, a short
script is fine. Past that, the Makefile grows into a bespoke harness that every repository
writes differently and that is only as reproducible as the machine running it. `smokehouse`
ships those guarantees as pinned images that behave the same locally (`docker run`) and in
CI.

`smokehouse` is not a test framework (tests are ordinary commands, fixture projects and HTML
pages), not a replacement for unit tests or source typechecking, and not a CI system — it is
one step you run inside CI, against the exact bytes you are about to publish. It answers one
question before publish: **does the package a real user installs actually work?**

## Smoke tests are examples

A task in `smoke.config.yml` is not an abstract unit test of your package's internals. It is a small,
runnable example of using your package the way a consumer will: a command line, a script that
imports the package, a fixture project, an HTML page. You write the scenario a real user should
succeed at, and `smokehouse` runs it against the exact tarball you are about to publish — in a
clean installation, on every Node.js version you claim to support, in a real browser if the
scenario needs one.

That makes one set of files do three jobs at once:

- **End-to-end verification.** Every example is a real integration test of the shipped artifact:
  install it, import it, start it, open it — the same steps your users take.
- **Self-documenting usage.** The `smoke/` directory becomes a gallery of minimal, working
  examples: how the package is installed, imported (ESM and CJS), configured, called from a CLI,
  embedded in a server, loaded in a browser page.
- **Documentation that cannot rot.** When the package changes and an example stops working,
  `smokehouse` fails the run — the fix is a working example again. Examples are executed minutes
  before a release ships.

So adopting `smokehouse` gives more than a release gate: you end up with a `smoke.config.yml` and a
`smoke/` directory that answer "how do I actually use this package?" with code that was run —
and passed — on every version you support.

`examples/` in this repository applies the same idea to `smokehouse` itself: the showcase
manifest `examples/smoke.config.yml` with standalone projects under `examples/smoke/`, plus
self-tests for the runner in `examples/e2e/` (one feature per manifest, grouped by meaning).

## Features

- **Tests the tarball, not your repo.** Everything is exercised from `$SMOKE_SRC/artifacts/*.tgz`
  installed into a fresh `node_modules`, with `file:` dependencies and `overrides`, so the
  package always resolves to your archive.
- **Clean room per run.** Every `(task × Node.js version)` pair gets its own empty workspace,
  installed with that version's npm; the directory is removed afterwards. Nothing leaks between
  runs and nothing touches your machine.
- **Node.js version matrix.** `node: [20, 22]` globally, with per-task `node:` overrides — and
  the whole lifecycle (fresh dir → pick Node version → install → run) is identical for every
  task. `lts` expands to every active LTS line, `latest` to the newest release.
- **Package manager matrix.** `pm: [npm, pnpm, yarn]` runs the same task through bundled npm,
  pnpm and Yarn 4, with optional versions/ranges resolved per Node (`engines.node`), install
  `args` and `ignoreScripts`; `install: global` stubs always use npm.
- **Peer dependency matrix.** `peers: { react: ['^18', '^19'] }` expands the task over the
  Cartesian product of peer ranges; ranges resolve to exact versions from the registry and are
  pinned in the workspace manifest (`dependencies` + per-manager overrides), with the chosen
  `name@version` values shown in run labels and exported as `SMOKE_PEERS`.
- **Custom matrix dimensions.** `matrix: { bundler: [vite, esbuild] }` expands the task over
  the Cartesian product of your own dimensions alongside Node and package managers;
  `${{ matrix.bundler }}` interpolates values into every template slot — `run:`/`scripts:`
  steps, `expect:` matchers and `env:` literals (rendered with
  [mustache](https://github.com/janl/mustache.js)) — and `SMOKE_MATRIX_bundler` exposes them
  as environment variables.
- **Output and exit-code assertions.** Task and per-step `expect:` expressions (`all`, `anyOf`,
  `not`, `contains`, `notContains`, `matches`, `notMatches` with regex flags, plus the
  step-only `exitCode` leaf — exact code or `nonZero`) assert against captured output without
  shell `grep` plumbing. Output matchers take an optional `stream` modifier (`stdout`,
  `stderr` or `combined`, the default) and trees without `exitCode` still require exit `0`.
  The expression tree is fully typed in `SmokeConfigInput`/`defineConfig` and described by the
  generated JSON Schema (exclusive `oneOf` branches, strict objects, exactly one assertion key,
  non-empty lists and matcher strings, step-only `exitCode`, unique regex flags without `u`+`v`,
  and named `expectStep`/`expectTask` definitions with branch titles, descriptions and
  examples), so editors/typecheck catch typos, duplicate keys and invalid values before a run.
  The generated schema also carries the regex-expressible manifest rules (relative paths without
  `..`, env variable names, copy globs) and the task requirement to define `scripts` or `run`.
  Runtime `ConfigError`s name the config file and step path and suggest the fix
  (`Did you mean "contains"?`, wrap multiple keys in an `all` group, move `stream` to an output
  leaf, attach `exitCode` to a step).
  Matcher strings support `${{ env.SMOKE_NODE_VERSION }}`-style templates; failed runs
  preserve the complete normalized output in `$SMOKE_OUT/<run>/smokehouse.log`.
- **Environment variables from files and literals.** `envFile:` (manifest, relative to the
  manifest directory) and `--env-files <path>` (CLI, repeatable) inject env files into runs like
  `docker run --env-file`; `env:` literals override them per name, ambient env and `--env`
  override further. `${{ env.NAME }}` renders the effective run environment, `${{ vars.NAME }}`
  the CLI-visible variables (including the auto-loaded `<manifest dir>/.env`, which is never
  forwarded into runs automatically), and unknown variables fail the config before any run.
  Runner `SMOKE_*` values are defaults injected first, so a task may override them like any
  other variable without affecting the runner's own paths; a `null` value in `env:` unsets the
  variable for that task instead.
- **Execution backends.** Without an explicit backend selection, smokehouse picks the first
  available built-in backend (`host`, then `container`); `host` runs in the CLI environment,
  while `container` runs every task in its own ephemeral rootless Podman/Docker container
  (isolated network, filesystem and temp dir, so fixed ports never collide under
  `concurrency > 1`), with configurable image or Containerfile environment and cache volumes.
  `policy.backend: container` (or a task `backend: container`) uses the container backend
  without a `backends:` block, and a declared `backends.container` overrides its defaults.
- **One flat task shape.** A task is `name` + optional `dir`, `packages`, `scripts`, `run`,
  `expect`, `artifacts`; no test framework API to learn — examples are ordinary projects and
  scripts that consume your package the way a user would.
- **Browser-ready images.** Both images ship the Chromium system libraries (no browser
  binaries); browser examples install the exact Playwright browser they need via their own
  `pretest` hook into the cached browsers volume.
- **Fast repeat runs.** Node.js versions and caches live in volumes
  (`/var/cache/smokehouse/{fnm,npm,xdg,pm,browsers}`), so repeat runs do not re-download
  anything.
- **No registry publishing for your package.** It installs your local tarball — no credentials,
  no prerelease versions, no local registry daemon.

### Compared to other options

| Approach                                            | What it checks                                                                                    | What it misses / costs                                                                                             |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Run scripts manually in your repo                   | your source tree                                                                                  | the packed artifact: missing `files`, broken `exports`/`bin`, install-time issues                                  |
| Your CI test suite                                  | your repo, its devDependencies, your test runner's resolver                                       | the packed artifact: `files`, `exports`/`bin`, undeclared dependencies, other Node.js versions                     |
| Hand-written Makefile / shell script                | whatever you remembered to script                                                                 | isolation, matrix, browser provisioning, caches, reporting — re-built per repository, tied to the host toolchain   |
| `npm publish` a prerelease and install it           | the real tarball                                                                                  | registry gets a version you must unpublish; needs auth; slow round-trip                                            |
| `npm link` / workspaces / `file:` to the source dir | source directory                                                                                  | not the tarball; layout and `files` filtering are not applied                                                      |
| `publint`, `arethetypeswrong`                       | static packaging/type metadata                                                                    | no runtime: nothing is installed, imported or executed (can still be run as a `run:` task)                         |
| Local registry (Verdaccio and alike)                | the real tarball                                                                                  | extra daemon and config to maintain; smokehouse installs local tarballs directly                                   |
| **smokehouse**                                      | the packed tarball installed in a fresh consumer, across Node/pm/peer/matrix/backend combinations | needs Node.js 22+ (`fnm` for the host backend) or its Docker image; container backend needs rootless Podman/Docker |

## Quick start

Install the CLI and create a starter manifest in your project root:

```sh
npm install -g smokehouse     # or: npx smokehouse
smokehouse init               # writes smoke.config.yml with a pinned JSON Schema directive
```

`smokehouse init` writes a commented starter manifest — Node.js `lts` across `npm` and `pnpm`,
with one placeholder task (`node --version`) and a `# yaml-language-server: $schema=…`
directive pinned via unpkg to the installed smokehouse version, so editors validate and
autocomplete the manifest out of the box. It never overwrites an existing file; pass
`--config <path>` to write the manifest somewhere else.

Build your package and produce the archive you will publish:

```sh
npm pack                # → my-lib-1.2.3.tgz
mkdir -p smoke/artifacts && mv my-lib-1.2.3.tgz smoke/artifacts/
```

Put your tests next to the manifest:

```
.
├── smoke.config.yml
├── smoke/
│   ├── tests/
│   │   ├── esm.mjs          # `node smoke/tests/esm.mjs`
│   │   ├── legacy.cjs       # `node smoke/tests/legacy.cjs`
│   │   └── cli.sh           # `bash smoke/tests/cli.sh`
│   ├── project/             # fixture with its own package.json
│   └── page/index.html      # fixture opened in Chromium
└── README.md                # reachable inside the container as $SMOKE_SRC/README.md
```

Run it from the project root:

```sh
smokehouse
```

Without flags smokehouse tests the current directory: the manifest is discovered there, runs
read the repo through `$SMOKE_SRC`, and output (artifacts and failed-run logs) lands in
`.smokehouse/out` — add `.smokehouse/` to `.gitignore`. Per-run workspaces live under the OS
temp directory (`<tmpdir>/smokehouse`) and are deleted after each run (keep them with
`--keep`). Override any path with `--src`, `--out`, `--runs` or the `SMOKE_SRC`, `SMOKE_OUT`,
`SMOKE_RUNS` environment variables. Pass `--no-output` to skip artifact collection and persistent
output entirely: no output directory is created or written, `$SMOKE_OUT` becomes a throwaway
directory inside the run workspace (retained only with `--keep`), and failed-run transcripts are
saved only in that workspace's `logs/` directory. Pass `--debug` to log every intermediate step
with its duration (config load, index fetches, backend probes, image pull/provisioning, container
create/copy/start/remove, per-run workspace/steps/artifacts) — the `debug: <label> (<n>ms)`
lines show where time is spent. The run log has three levels — `quiet` (summary only),
`compact` (default) and `verbose` (stream every step's output); pick one with `--quiet`,
`--verbose` or `--log <level>`, set a default with the `SMOKE_LOG` environment variable, or
declare it in the manifest (`log:` at top level, per task, per step). Invocation-level overrides
win over every manifest level — see [`Output`](#output).

The host backend needs Node.js 22.12+ and `fnm` on `PATH`. The `container` backend additionally
needs a host/CI-side rootless Podman (or explicit `runtime: docker`) — see
[Container backend](#container-backend).

Or run the prebuilt Docker image, which bundles Node.js, fnm and the Chromium system
libraries (browser binaries are installed by browser examples on demand). The image exports
`SMOKE_SRC=/mnt/smokehouse/src`, `SMOKE_OUT=/mnt/smokehouse/out` and
`SMOKE_RUNS=/tmp/smokehouse` for its mounts:

```sh
docker run --rm \
  -v "$PWD:/mnt/smokehouse/src:ro" \
  -v "$PWD/out:/mnt/smokehouse/out" \
  -v smokehouse-fnm:/var/cache/smokehouse/fnm \
  -v smokehouse-npm:/var/cache/smokehouse/npm \
  -v smokehouse-cache:/var/cache/smokehouse/xdg \
  ghcr.io/primebitsorg/smokehouse:0.1.0
```

Pin an exact version in CI; use `:latest` to always get the newest stable release.

## Programmatic API

`smokehouse` ships a typed ESM entry point (`import 'smokehouse'`) for release automation,
custom CI annotations, sharding and alternative execution backends. The CLI is a thin wrapper
around the same facade (`runSmokehouse`).

```js
import { runSmokehouse } from 'smokehouse';

const result = await runSmokehouse({
  srcDir: process.cwd(),
  configPath: './smoke.config.yml',
  outDir: './out',
  runsDir: '/tmp/smokehouse',
  task: 'cli', // optional: run a single task
});
console.log(result.summary);
process.exitCode = result.ok ? 0 : 1;
```

`runSmokehouse(options)` loads a manifest from `configPath` (default
`<srcDir>/smoke.config.yml`), accepts raw YAML via `manifest` or a validated `SmokeConfig` via
`config`, resolves env files and templates, filters by `task` and runs the matrix. It returns
`{ outcomes, summary, ok }`; `outcomes` are plain JSON-serializable `RunOutcome` objects (task,
node, package manager, peers, matrix, `skipped`, `durationMs`, `error`, `failure`, `provenance`)
where `failure` carries the structured failure details the failure block is rendered from.
Options also include `outDir`, `runsDir`, `keep`, `noCache`, `flushCache`, `verbose` (stream
step output instead of showing it only on failure), `env` (ambient/base
environment), `envFiles`, `envAssignments`, `signal`, `log` (logger or callback; default one
line per call on `console.log`), `backends`, `backendOptions` and injectable `RunnerDeps`
pieces (`fs`, `runner`, `nodevm`, `nodeReleases`, `packageManagerVersions`, `peerVersions`,
`availableParallelism`, `now`).

- **Config and helpers:** `defineConfig` (typing-only identity helper for JS/TS configs),
  `loadConfig(source)` (YAML source), `ConfigError`, `formatSummary(outcomes)`,
  `renderConfigSchema()`, defaults (`DEFAULT_NODE_VERSION`, `DEFAULT_TIMEOUT_MS`,
  `DEFAULT_CONTAINER_IMAGE`), config input types (`SmokeConfigInput`, `SmokeConfigFactory`),
  assertion helpers (`evaluateExpect`, `normalizeOutput`, `createTranscript`) and stub helpers
  (`resolvePackages`, `mergeStubs`, `readPackageIdentity`).
- **Extension contracts (advanced, pre-1.0):** implement `RunnerBackend` and pass a custom
  `BackendFactory` (or start from `createBackendFactory(options)`), plug an alternative
  `ContainerRuntime` via `backendOptions`, replace `NodeVersionManager` for preinstalled
  toolchains, or inject `RunDeps`/`RunnerDeps` seams (`WorkspaceFs`, `CommandRunner`, release
  indexes) for embedding and hermetic tests. `runSmoke(config, deps)` is the low-level seam
  behind the facade.
- **Packaging:** bundled ESM + CJS builds from the same package ([Node.js](https://nodejs.org/)
  >= 22.12): `import` resolves the ESM bundle + `index.d.ts`, `require` resolves the CJS bundle +
  `index.d.cts`, with `main`/`module`/`types` fallbacks for older tooling. The package exports
  only the curated root entry and ships bundled declarations for the public surface; deep
  imports into internal modules are not supported. Programmatic runs share the CLI's trust and
  runtime requirements ([fnm](https://github.com/Schniz/fnm) for the host backend, rootless
  [Podman](https://podman.io/) or [Docker](https://www.docker.com/) for containers).

## Docker Compose

Put this `compose.yml` next to your `smoke.config.yml`:

```yaml
services:
  smoke:
    image: ghcr.io/primebitsorg/smokehouse:0.1.0
    volumes:
      - .:/mnt/smokehouse/src:ro
      - ./out:/mnt/smokehouse/out
      - smoke-fnm:/var/cache/smokehouse/fnm
      - smoke-npm:/var/cache/smokehouse/npm
      - smoke-cache:/var/cache/smokehouse/xdg

volumes:
  smoke-fnm:
  smoke-npm:
  smoke-cache:
```

```sh
docker compose run --rm smoke
```

The command exits with the runner's exit code (`0` when every run passed).

## Image tags

Two images are published to GitHub Container Registry with the same tag scheme:

| Image  | Repository                            | Contents and role                                                                                                                                                                                                |
| ------ | ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CLI    | `ghcr.io/primebitsorg/smokehouse`     | `smokehouse` itself: Node.js, fnm, rootless [Podman](https://podman.io/) (nested container-backend runs) and Chromium system libraries. Used by `docker run`, compose `smoke`/`unprivileged`/`nested`, CI and end users. |
| Worker | `ghcr.io/primebitsorg/smokehouse-worker` | Default task environment for the `container` backend (`DEFAULT_CONTAINER_IMAGE`): Debian slim, fnm and Chromium system libraries. No Node.js, no smokehouse, no Podman — the CLI drives it via `exec`.          |

| Tag              | Meaning                                                                | Moves?                  |
| ---------------- | ---------------------------------------------------------------------- | ----------------------- |
| `latest`         | Newest stable release — never a PR build                               | on each release         |
| `0.1.0`          | Exact release version — pin this in CI                                 | never                   |
| `0.1`, `0`       | Floating minor / major release lines                                   | on each release         |
| `dev`            | Newest published image of any kind, including PR previews — do not pin | every publish           |
| `pr-123`         | Preview built from pull request #123                                   | on each push to that PR |
| `pr-123-abc1234` | Preview pinned to one commit of that PR                                | never                   |

```sh
docker pull ghcr.io/primebitsorg/smokehouse:latest         # newest stable CLI
docker pull ghcr.io/primebitsorg/smokehouse:0.1.0          # predictable CI runs
docker pull ghcr.io/primebitsorg/smokehouse:dev            # try the latest changes
docker pull ghcr.io/primebitsorg/smokehouse:pr-123         # preview a pull request
docker pull ghcr.io/primebitsorg/smokehouse-worker:latest  # newest stable worker
docker pull ghcr.io/primebitsorg/smokehouse-worker:0.1.0   # pinned worker image
```

## Shell completions

`smokehouse completion <shell>` prints a completion script for `bash`, `zsh` or `fish`.
Generate it with the same CLI version you use (or through `npx` when smokehouse is not
installed globally):

```sh
smokehouse completion bash
# or, without a global install:
npx --yes smokehouse@<version> completion bash
```

### Persist completions for your shell

Write the script once and load it from your shell profile so it is available in every new
shell.

**bash** — save the script and source it from `~/.bashrc`:

```sh
mkdir -p ~/.local/share
smokehouse completion bash > ~/.local/share/smokehouse-completion.bash
echo 'source "$HOME/.local/share/smokehouse-completion.bash"' >> ~/.bashrc
```

Alternatively, with [bash-completion](https://github.com/scop/bash-completion) installed, drop
the script into its user completions directory (no profile edit needed):

```sh
mkdir -p ~/.local/share/bash-completion/completions
smokehouse completion bash > ~/.local/share/bash-completion/completions/smokehouse
```

**zsh** — zsh loads completion functions from directories on `$fpath`, so write `_smokehouse`
to a user directory that is on `$fpath` before `compinit`:

```zsh
mkdir -p ~/.zsh/completions
smokehouse completion zsh > ~/.zsh/completions/_smokehouse
```

and add this to `~/.zshrc` if your setup does not already include it:

```zsh
fpath=(~/.zsh/completions $fpath)
autoload -Uz compinit && compinit
```

**fish** — fish automatically loads command completions from its completions directory:

```sh
mkdir -p ~/.config/fish/completions
smokehouse completion fish > ~/.config/fish/completions/smokehouse.fish
```

Open a new shell (or reload your profile) after installing the script. Regenerate the file
after upgrading smokehouse so new flags and commands get completed. For a one-off session
without persistence:

```sh
source <(smokehouse completion bash)
```

The scripts complete the CLI flags, the path values of `--config`, `--src`, `--out` and
`--runs`, the `completion` command with its shell names, and `--schema` with its `remote`/`local`
values. They are static: task names from `smoke.config.yml` are not completed.

## Editor schema (autocomplete)

`smokehouse schema` prints a JSON Schema (draft-07) for `smoke.config.yml`, generated from the same
schema `smokehouse` validates the manifest with. Every packed or published smokehouse version
regenerates `smokehouse.schema.json` and ships it in its npm tarball, and the file is committed at
this repository root for the `main` branch. The schema version is the smokehouse version — there
is no separate schema package or version.

Reference it from the way you run smokehouse:

| How you run smokehouse     | Reference                                                                                                                                                                        | Notes                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| npm `devDependency`        | VS Code `yaml.schemas`: `"./node_modules/smokehouse/smokehouse.schema.json": "smoke.config.yml"`                                                                                 | Offline, follows `npm install` / lockfile upgrades — no maintenance.                                                                                                                                                                                                                                                                                         |
| Docker image or global CLI | `# yaml-language-server: $schema=https://unpkg.com/smokehouse@<version>/smokehouse.schema.json`                                                                                  | Version-pinned and immutable; exists exactly when the npm version exists. Alternatives: `https://cdn.jsdelivr.net/npm/smokehouse@<version>/smokehouse.schema.json` or the first-party `https://raw.githubusercontent.com/primebitsorg/smokehouse/v<version>/smokehouse.schema.json` (tag created by the release workflow). Bump the URL with your image tag. |
| Vendored / offline         | `docker run --rm ghcr.io/primebitsorg/smokehouse:<version> schema > smokehouse.schema.json` (or `npx --yes smokehouse@<version> schema`) then `$schema=./smokehouse.schema.json` | Generated by the exact tool version you run; commit the file with your repo.                                                                                                                                                                                                                                                                                 |
| Tracking latest            | `https://raw.githubusercontent.com/primebitsorg/smokehouse/main/smokehouse.schema.json`                                                                                          | Moving target, used by this repo's own `examples/smoke.config.yml`. Do not pin third-party manifests to it.                                                                                                                                                                                                                                                  |

Wire it with the directive at the top of the manifest:

```yaml
# yaml-language-server: $schema=https://unpkg.com/smokehouse@<version>/smokehouse.schema.json
```

Alternatively, use VS Code's `yaml.schemas` setting (`.vscode/settings.json`), which also
covers globs:

```json
{
  "yaml.schemas": {
    "https://unpkg.com/smokehouse@<version>/smokehouse.schema.json": [
      "smoke.config.yml",
      "packages/*/smoke.config.yml"
    ]
  }
}
```

`smokehouse init` writes the directive into the starter manifest. `smokehouse update-schema`
adds it to an existing YAML config or refreshes its link to the installed version — an optional
`<file>` argument or `--config <path>` selects the file, otherwise the config is discovered in
`--src`/cwd. `--schema <remote|local>` selects the directive target (default `remote`):

- `remote` writes the version-pinned unpkg URL (`smokehouse@<version>`).
- `local` writes the path of the installed package's `smokehouse.schema.json` relative to the
  config file (`./node_modules/smokehouse/smokehouse.schema.json`, `../node_modules/…` for a
  nested config), resolving it by walking up from the config directory like Node module
  resolution; it fails when no local install exists.

Use `local` together with an npm `devDependency` (the first row of the table above) so the editor
schema follows lockfile upgrades with no maintenance. `smokehouse validate [file]` loads and
validates a config — including env files and templates — without running tasks.

Because the schema is strict (`additionalProperties: false`), keep it paired with the smokehouse
version you run: an older schema rejects new keys, and a newer schema accepts keys the old CLI
rejects. (Versions published before the schema file was added to the package have no
`smokehouse.schema.json` in their tarball.) The JSON Schema covers structure, enums, required
fields, simple formats, the recursive `expect` grammar (named `expectStep`/`expectTask`
definitions whose branches carry titles, descriptions and examples, so editor hover and error
paths point at the assertion being edited), relative paths, env variable names, copy globs,
regex flag combinations and the task `scripts`/`run` requirement. Semantic rules that need
resolved context (semver ranges, `${{ … }}` templates, unique task names, backend
references/policy, container path idioms) remain runtime checks — `smokehouse` stays the
authority.

## Config file

Without `--config`, smokehouse discovers a config file in `--src` by probing these extensions
in exact order (first existing file wins):

1. TypeScript: `smoke.config.mts` → `smoke.config.ts` → `smoke.config.cts`
2. JavaScript: `smoke.config.mjs` → `smoke.config.js` → `smoke.config.cjs`
3. YAML: `smoke.config.yml`
4. JSON: `smoke.config.json`

The compound basename never collides with the `smokehouse` package specifier under a `tsconfig`
`baseUrl`, unlike a file named `smokehouse.*` would. Any other matching candidates are reported
as ignored; if none exists the error lists the searched filenames in order. `--config <path>`
selects an explicit file instead and skips discovery (the extension chooses the loader; `.yaml`
is not a supported extension). Every format produces the same manifest object and goes through
the same strict validation/normalization.

- **YAML / JSON**: the manifest shape documented below; JSON is parsed strictly.
- **JavaScript / TypeScript**: the module's default export is either a config object or a
  synchronous/asynchronous factory — `(env) => config` — called once before planning with the
  process environment. `.mjs`/`.cjs`/`.js` follow Node module rules (nearest `package.json`
  `type`), while `.mts`/`.ts`/`.cts` are loaded without a compile step (via
  [jiti](https://github.com/unjs/jiti), including local helper imports and `tsconfig` paths).
- **`defineConfig`**: a typing-only identity helper exported from the package root, for editor
  completion/type checking; it performs no validation.

```ts
// smoke.config.ts
import { defineConfig } from 'smokehouse';

export default defineConfig({
  node: 'lts',
  tasks: [{ name: 'cli', run: ['my-cli --version'] }],
});
```

```ts
// dynamic config: smoke.config.mjs
export default async (env) => ({
  node: env.CI ? 'lts' : 22,
  tasks: [{ name: 'cli', run: ['my-cli --version'] }],
});
```

`import { defineConfig } from 'smokehouse'` resolves to the running smokehouse package, so
configs work from Docker images, global installs and `npx` without a local `node_modules`;
relative imports from the config file resolve normally. `smokehouse init` writes
`smoke.config.yml`.

> [!NOTE]
> JS/TS configs execute arbitrary project code inside the smokehouse CLI process — the same trust
> boundary as YAML in a trusted source directory. Task execution isolation and backends are
> unaffected.

```yaml
node: [lts, 22] # Node specs: version, 'lts' (all active LTS lines) or 'latest'; default ['22']

packages: # stub tarballs installed into every run
  - dist/my-lib-1.2.3.tgz # local dependency + overrides (default)
  - file: dist/my-cli-1.0.0.tgz
    install: global # npm install -g into a per-run prefix (bin on PATH)

pm: [npm, pnpm, yarn] # package manager targets; default [npm]

peers: # optional peer dependency matrix
  react: ["^18", "^19"]

matrix: # optional custom matrix dimensions
  bundler: [vite, esbuild]

envFile: [smoke.env] # optional env files relative to the manifest dir, forwarded into runs
env: # optional literal env vars forwarded into runs (${{ vars.NAME }} templates allowed)
  API_URL: http://127.0.0.1:3000

backends: # optional execution backends; built-in default is the serial host backend
  containers:
    type: container
    runtime: podman # podman (default) | docker | auto
    concurrency: 4 # number >= 1 | auto
    environment:
      image: ghcr.io/primebitsorg/smokehouse-worker:latest

policy: # optional global backend selection
  backend: containers

tasks:
  - name: cli
    dir: smoke/cli # optional example project, copied into a fresh workspace
    packages: # optional per-task stub overrides (by package name)
      - artifacts/my-cli-1.0.0.tgz
    scripts: [build, test] # npm run <name> steps
    run: # bash -c steps after scripts
      - command: my-cli --version
        expect:
          contains: "1.0.0"
    artifacts: [test-results] # copied to $SMOKE_OUT/<run>/ on success and failure
    node: 24 # per-task Node override
    backend: containers # per-task backend selection
    timeoutMs: 60000
```

Every task runs once per combination of its matrix dimensions
(`task → matrix → node → pm → peers`). Each run gets a fresh temp directory with a copy of
`dir` (`copy.exclude` globs skip `node_modules`, VCS metadata and `.smokehouse` by default),
materialized stub tarballs and logs; commands run in the copied project with `SMOKE_SRC`,
`SMOKE_WORK`, `SMOKE_OUT`, `SMOKE_NODE_VERSION`, `SMOKE_PM`, `SMOKE_PM_VERSION`, `SMOKE_PM_BIN`,
`SMOKE_PEERS` and `SMOKE_MATRIX_*` in the environment. Task and step `expect` assertions check
captured stdout/stderr; a failed run saves its full transcript to `smokehouse.log` in the run
output. See [`ARCHITECTURE.md`](ARCHITECTURE.md) for the full schema and validation rules.

Field reference:

| Field                                      | Location         | Default   | Meaning                                                                                                                                                                                                                                                          |
| ------------------------------------------ | ---------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node`                                     | top level / task | `22`      | Node specs: numeric (`22`, `22.12.3`), `latest`, or `lts` (newest patch of every active LTS line); resolved to concrete versions and deduped. Task value replaces the global list.                                                                               |
| `packages[]`                               | top level / task | `[]`      | Stub tarballs installed into every run: path string or `{ file, install: 'local' \| 'global' }`. Task entries replace global entries by package name.                                                                                                            |
| `pm`                                       | top level / task | `[npm]`   | Package manager targets (npm/pnpm/Yarn 4): shorthands or `{ name, version?, label?, args?, ignoreScripts?, onIncompatible? }`. Versions resolve per Node against `engines.node`. Task value replaces the global list.                                            |
| `peers`                                    | top level / task | `{}`      | Peer dependency matrix: `packageName -> semverRange \| semverRange[]`. Ranges resolve to exact registry versions, pinned in the manifest and exported as `SMOKE_PEERS`. Task value replaces the global map (`{}` clears).                                        |
| `matrix`                                   | top level / task | `{}`      | Custom matrix dimensions: `name -> scalar \| scalar[]`. `${{ matrix.<name> }}` ([mustache](https://github.com/janl/mustache.js)) is rendered in every template slot (`scripts`/`run` steps, `expect` matchers, `env` literals); values are exported as `SMOKE_MATRIX_<name>` and must be literal strings (template tags are rejected). Task value replaces the global map (`{}` clears). |
| `envFile`                                  | top level / task | `[]`      | Env file(s) relative to the manifest directory (`string \| string[]`); variables are merged and forwarded into runs. Task files append after the global list. |
| `env`                                      | top level / task | `{}`      | Literal env vars forwarded into runs; values may use `${{ matrix.<name> }}`, `${{ env.NAME }}` and `${{ vars.NAME }}` templates (matrix/env ones render per run); `null` unsets the variable. Task entries override global entries by name. |
| `copy`                                     | top level / task | built-in  | `{ exclude: string[] }` globs (patterns without `/` match names at any depth; `*`, `?`, `**`; trailing `/` = dirs only) skipped when copying `tasks[].dir`. Built-in defaults exclude `node_modules`, `.git`, `.hg`, `.svn`, `.smokehouse`; global replaces defaults, task replaces global, `[]` copies everything. |
| `backends`                                 | top level        | `{}`      | Named execution backends: `name -> { type: host }` or `{ type: container, runtime?, concurrency?, environment?, network?, limits?, cache?, mounts? }`. `host` is reserved; `container` is the built-in container backend and may be declared to override its defaults. |
| `policy`                                   | top level        | none      | Global backend selection: `{ backend?, overrides? }`; `backend` is `host`, `container` or a declared name. Without any backend selection/overrides, the first available built-in candidate (`host`, then `container`) is auto-selected. Overrides shallow-replace top-level backend config keys. |
| `log`                                      | top level / task / step | `compact` | Run-log level: `quiet` (summary only), `compact` (step echoes, bounded preview, checks) or `verbose` (stream every step output). Task overrides global, step object overrides task; `--log`/`--quiet`/`--verbose` and `SMOKE_LOG` override all of them. |
| `tasks[].name`                             | task             | —         | Unique task name used in labels and run directories.                                                                                                                                                                                                             |
| `tasks[].dir`                              | task             | none      | Example project directory relative to the source root; copied into each run workspace with `copy.exclude` filtering (excluded directories are pruned).                                                                                                           |
| `tasks[].packages[]`                       | task             | `[]`      | Per-task stub overrides (by package name).                                                                                                                                                                                                                       |
| `tasks[].scripts[]`                        | task             | `[]`      | npm scripts (`npm run <name>`), strings or `{ script, expect?, log? }` objects in order.                                                                                                                                                                         |
| `tasks[].run[]`                            | task             | `[]`      | Shell lines (`bash -c`), strings or `{ command, expect?, log? }` objects in order.                                                                                                                                                                               |
| `tasks[].expect`                           | task / step      | none      | Assertion expression: one assertion key (`all`, `anyOf`, `not`, output leaves `contains`/`notContains`/`matches`/`notMatches` — regex string or `{ pattern, flags? }`, flags `i m s u v` — or the step-only `exitCode` leaf: non-negative integer or `nonZero`) plus optional `stream: stdout \| stderr \| combined` on output leaves (default `combined`). Trees without `exitCode` require exit `0`; task-level `expect` is output-only. Matcher strings support `${{ matrix.<name> }}`, `${{ env.NAME }}` and `${{ vars.NAME }}` templates (`$${{` escapes literal `${{`).            |
| `tasks[].artifacts[]`                      | task             | `[]`      | Paths relative to the run workspace, copied to `$SMOKE_OUT/<run>/` on success and failure; failure transcript is also saved as `smokehouse.log`.                                                                                                                  |
| `tasks[].backend` / `tasks[].overrides`    | task             | inherited | Per-task backend selection / partial backend config (switching backend drops inherited overrides).                                                                                                                                                               |
| `tasks[].node` / `pm` / `peers` / `matrix` | task             | inherited | Per-task overrides replacing the global list/map.                                                                                                                                                                                                                |
| `timeoutMs`                                | top level / task | `120000`  | Per-command timeout cap.                                                                                                                                                                                                                                         |

### Template variables

Three template namespaces are available in **every** template slot — `run:` and `scripts:`
steps, step and task `expect:` matchers, and `env:` values (global and task) — rendered raw
with [mustache](https://github.com/janl/mustache.js) (`$${{` escapes a literal `${{`):

- `${{ matrix.<name> }}` — the current run's matrix values (`matrix:` dimension `name`).
  `matrix:` values themselves are literal strings: a `${{ … }}` tag there is a config error.
- `${{ env.NAME }}` — **effective run environment**: variables the task process receives:
  forwarded env files, `env:` literals, `--env`, and runner defaults for `SMOKE_*` /
  `SMOKE_MATRIX_*` (declared values with those names override them).
- `${{ vars.NAME }}` — **manifest-visible variables**: everything the smokehouse CLI resolved for
  templating, including the automatically loaded `.env` next to the manifest (never forwarded
  into runs unless declared or inlined) and ambient env overrides for declared names.

`env:` values that reference `matrix` or `env` render **per run** (per matrix combination): the
`env` namespace inside an `env:` value is the effective run environment without the `env:`
literals themselves, so an `env:` value never sees another `env:` value — referencing one
(`${{ env.LITERAL }}` / `${{ vars.LITERAL }}`) is a config error, which keeps resolution
cycle-free. Literals that only use `vars` (or plain text) resolve once per task as before.

### Environment variables

Sources merge in this order (lowest → highest): auto `<manifest dir>/.env` (template-only) →
manifest `envFile:` files (string or list, relative to the manifest directory; later files win) →
CLI `--env-files <path>` (repeatable, CWD relative) → manifest `env:` literals (global then task)
→ ambient CLI environment (overrides already-declared names only, except `SMOKE_*` names, whose
ambient values act as runner defaults and never override declared env) → CLI `--env NAME=VALUE` /
`--env NAME` (repeatable; without a value it reads the ambient environment). Env files are parsed
with [dotenv](https://github.com/motdotla/dotenv). Runner-provided `SMOKE_*` / `SMOKE_MATRIX_*`
values are defaults injected into the child env first, so a declared value (env file, `env:`,
`--env`) with such a name overrides it for that task/run; the runner's own copy, mount and
artifact paths keep using its internal values. A `null` value in `env:` (`NAME: null`) unsets
the variable for that task: it is removed from the child env and from `${{ env.* }}`/
`${{ vars.* }}` even if an env file, ambient env or runner default defines it (an explicit
`--env NAME=...` still re-adds it). Unknown `${{ env.* }}` / `${{ vars.* }}` / `${{ matrix.* }}`
references are config errors before any run (cross-namespace hints name the right namespace),
and malformed or missing explicit env files fail with the resolved path. `env:` values are
strings or `null`; string values may reference `${{ vars.* }}` from the lower (non-literal)
layers and `${{ matrix.* }}` / `${{ env.* }}` (rendered per run; see "Template variables").

### Container backend

`backends:` can define `container` backends (see `ARCHITECTURE.md` for the exact schema):
each run executes in its own ephemeral rootless container with an isolated network,
filesystem and temp dir, so fixed ports never collide under `concurrency > 1`. The default
environment image is `ghcr.io/primebitsorg/smokehouse-worker:latest` (override with
`environment.image` or build from `containerfile` + `context` + `buildArgs`). The release
workflow makes both GHCR packages public and verifies anonymous pulls; it then runs the real
user flow (`npm install -g` the packed CLI, `smokehouse init`, `smokehouse`) on a clean runner
without `fnm` using default paths and the auto-selected container backend. A private registry
needs `podman login`/`docker login`. Image pull or build failures report the image reference
with the available fixes (registry login, `environment.image`/containerfile environment, or
installing `fnm` to use the host backend). Per-run state
lives under `/tmp/smokehouse/{work,stubs,global,out,home}` inside the task container and
caches in named runtime volumes at `/var/cache/smokehouse/{fnm,pm,npm,xdg,browsers}`
(disabled by `cache: false` / `--no-cache`, cleared by `--flush-cache`; locally built
Containerfile environments keep the same cache volumes across runs). Container runs require
a host or CI runner with rootless Podman (or an explicit `runtime: docker`), and examples
that need repo files outside the task directory must add `mounts`. `network: none` isolates
task containers; the cache-enabled provisioning container still uses the runtime default
network to install Node.js and package managers (with `cache: false` a `network: none` task
needs the toolchain already present in its image). Copied artifacts and `smokehouse.log` are
normalized so the host user can always read and delete the output: chowned to the `out`
directory's owner when smokehouse runs with privileges, or with world-writable directories
under rootless Podman.

When a manifest selects no backend (`policy.backend` / task `backend`) and sets no overrides,
smokehouse asks the built-in candidates in preference order (`host`, then `container`) and uses
the first available one: `host` checks that [fnm](https://github.com/Schniz/fnm) and
`bash` are on `PATH`; `container` checks for a usable rootless [Podman](https://podman.io/)
runtime or a usable [Docker](https://www.docker.com/) daemon (the built-in container
backend uses `runtime: auto`, other container defaults apply). The selected backend is logged
once (`backend: host (auto-selected)`); if none is available, the run stops before any task
with an error listing each candidate's reason and install guidance. Selecting
`policy.backend: container` (or a task `backend: container`) uses the same built-in container
defaults, and declaring `backends: { container: { ... } }` replaces those defaults for both
explicit selection and auto-selection. There is no fallback to the next candidate when a
selected backend fails later.

To run the container backend **inside** the smokehouse Docker container, use the `nested`
compose service (`make e2e-container-backend`, manifests under
`examples/e2e/container-backend/`; run one alone with
`make e2e-container-config CONFIG=e2e/container-backend/<name>.yml`): the CLI image
(`src/Dockerfile`) already carries rootless [Podman](https://podman.io/) (`podman`, [uidmap](https://packages.debian.org/trixie/uidmap)
with file capabilities instead of the setuid bit,
[fuse-overlayfs](https://github.com/containers/fuse-overlayfs),
[passt](https://passt.top/) for `pasta`, [buildah](https://github.com/containers/buildah)),
and the compose extras run it as the non-root `smoke` user (uid/gid 2000) with only
`seccomp=unconfined`, `apparmor=unconfined`, `systempaths=unconfined` and `/dev/fuse` +
`/dev/net/tun` exposed — no Docker socket, no added capabilities, no privileged mode. The
host must allow unprivileged user namespaces and provide those device nodes (Linux host).
Cgroups are disabled inside the nested service, so `limits:` is unsupported there, and the
worker task image cannot run nested Podman by design (task containers are created with
`--cap-drop=ALL --security-opt=no-new-privileges`, which breaks rootless uid mapping).
The container-backend manifests use the worker image built locally from
`src/Dockerfile.worker` (image by name in `image.yml`, a Containerfile extending it in
`containerfile.yml`, and the built-in `container` name selected without a `backends:` block
in `builtin-container.yml` and with a declared override in `container-override.yml`) loaded
into nested Podman (`docker save ... | podman load`).
`make e2e-features` runs the quick feature manifests under `examples/e2e/features/`
(including the named host backend selection in `backends.yml`) inside the same CLI container.

## Output

```
backend: host (auto-selected)

==> tools @ node v22.20.0 (Jod) · npm@10.9.2
  $ node --version
    │ v22.20.0
    ✓ contains "v22.20.0"
  $ command -v "$SMOKE_PM"
    │ /tmp/smokehouse/tools@node22.20.0-npm/global/bin/npm
PASS tools @ node v22.20.0 (Jod) · npm@10.9.2 (0.2s)

Summary: 1 passed, 0 failed (of 1) in 0.4s
```

The default log is **compact**, one block per run:

- `==> <label>` header, a `  $ <command>` echo per step and one `PASS`/`FAIL` result line;
- `    │ <line>` — a bounded preview of the step's output: the first non-empty line (bullets are
  clipped at 160 chars) plus `(+N lines)` when it printed more, so a step that succeeded on exit
  code still shows what it observed;
- `    ✓ <matchers>` — the step's rendered `expect` tree (templates expanded to the run's
  values): `contains`, `does not contain`, `matches`, `does not match`, `exit`, with `stdout`/
  `stderr` scope only when the matcher declares one; `all` groups flatten into ` · `-joined
  items, `anyOf`/`not` stay as `any(…)`/`not(…)`, up to three matchers then `+N more`. A step
  without `expect` prints no `✓` line (its implied check is exit 0); a task-level `expect`
  prints one `    ✓ task expect: …` line after the last step.

### Log levels

Three levels control the run log: **`compact`** (the default above), **`verbose`** (stream every
step's output in full, keep the `✓` checks — a step's pending last line is closed before the next
`  $ ` echo, so output without a trailing newline never bleeds into the next step) and
**`quiet`** (no per-run output at all: only the
`Summary:` line and its `Failed:` index — warnings and `--debug` lines still print). Failure
blocks are printed at `compact`/`verbose`; a quiet run reports failures through the summary
index (location, reason, transcript path).

Pick the level per scope in the manifest — top-level `log:` for the whole file, `log:` on a task,
`log:` on a step object — and override it from outside:

```yaml
log: quiet                        # quiet manifest: CI-friendly by default

tasks:
  - name: build
    run: [npm run build]          # inherits quiet → nothing printed
  - name: debug
    log: verbose                  # whole task prints every output line
    run: [node debug.mjs]
  - name: mixed
    run:
      - npm run build             # quiet
      - command: node inspect.mjs
        log: verbose              # this step streams
      - command: ./check.sh
        log: compact              # this step gets the preview + ✓ shape
```

Precedence, highest first: CLI flag (`--log <quiet|compact|verbose>`, or the `--quiet` /
`--verbose` shortcuts) → `SMOKE_LOG` environment variable → step `log:` → task `log:` → global
`log:` → `compact`. The invocation-level override wins in both directions: `smokehouse --quiet`
on the manifest above prints only the summary, `smokehouse --verbose` streams everything, and
`smokehouse --log compact` restores the default shape:

```sh
smokehouse                 # manifest decides: only `debug` and the escalated step print
smokehouse --quiet         # summary only (also: --log quiet / SMOKE_LOG=quiet)
smokehouse --verbose       # stream everything (also: --log verbose / SMOKE_LOG=verbose)
smokehouse --log compact   # default shape everywhere
```

A run is framed (`==>` + `PASS`/`FAIL`) whenever its task level is not `quiet`, or a step inside
it explicitly raises the level — so an escalated step in a quiet task still appears under its
run header. `--quiet`, `--verbose` and `--log` are mutually exclusive.

A failed run prints a failure block under its `FAIL` line — the manifest location, the step
command, the failing assertion (or the exit code), an excerpt of the relevant stream (head 7,
`… N lines omitted`, tail 7) and the transcript path — the step preview and `✓` line are not
printed for it:

```
FAIL react @ node v22.20.0 (Jod) · pnpm@12.31.0 (30.0s)
  config:     smoke.config.yml — tasks[react].scripts[1]
  step:       npm run test:e2e
  exit code:  1 (expected 0)
  stderr:
    │ Error: Timed out 30000ms waiting for expect(locator).toBeVisible()
    │ … 138 lines omitted
  transcript: /out/react@node22.20.0-pnpm/smokehouse.log
```

The excerpt is truncated; the full normalized transcript stays in `smokehouse.log` (run
workspace `logs/` dir and `$SMOKE_OUT/<slug>/`). `Summary:` carries the wall time of the run
phase (and the summed run time in parentheses when runs overlapped), then lists failures once:

```
Summary: 11 passed, 1 failed (of 12) in 2m18s

Failed:
  update-schema-local @ node v22.24.0 (Jod) · npm@10.9.5
    tasks[update-schema-local].run[1] — run[1].expect.matches: output does not match /^# yaml-language-server: …/
    transcript: /mnt/smokehouse/out/update-schema-local@node22.24.0-npm/smokehouse.log
```

Concurrent runs (`concurrency > 1`, or several backend groups in one invocation) prefix every
run-scoped line — `$`, `│`, `✓` — with a padded `[<task>@node<version>]` column so interleaved
steps stay attributable; headers, `PASS`/`FAIL`, failure blocks and the summary keep the full
label, and serial invocations stay untagged:

```
==> app @ node v22.20.0 (Jod) · npm@10.9.2
==> app @ node v24.12.0 (Krypton) · npm@11.4.0
[app@node22.20.0]  $ node check.mjs
[app@node24.12.0]  $ node check.mjs
[app@node22.20.0]  │ ok v22.20.0
[app@node22.20.0]  ✓ contains "ok v22.20.0"
[app@node24.12.0]  │ ok v24.12.0
[app@node24.12.0]  ✓ contains "ok v24.12.0"
PASS app @ node v22.20.0 (Jod) · npm@10.9.2 (1.2s)
PASS app @ node v24.12.0 (Krypton) · npm@11.4.0 (1.5s)

Summary: 2 passed, 0 failed (of 2) in 1.6s (2.7s across runs)
```

`PASS` and `✓` are printed green, `FAIL` red, and the header/step echo/gutter dim — only when
stdout is a TTY and `NO_COLOR` is unset; non-TTY output and custom `log` sinks stay plain text.
Exit code is `1` when any run failed, `0` otherwise. A failed run never stops the remaining
runs.

## Caching

Mount these Docker volumes to keep repeat runs fast:

| Volume   | Container path                 | Holds                                      |
| -------- | ------------------------------ | ------------------------------------------ |
| any name | `/var/cache/smokehouse/fnm`    | Installed Node.js versions (`FNM_DIR`)     |
| any name | `/var/cache/smokehouse/npm`    | npm download cache (`npm_config_cache`)    |
| any name | `/var/cache/smokehouse/xdg`    | Misc XDG cache (`XDG_CACHE_HOME`)          |
| any name | `/var/cache/smokehouse/pm`     | pnpm/Yarn prefixes (`SMOKE_PM_DIR`)        |
| any name | `/var/cache/smokehouse/browsers` | Playwright browsers (`PLAYWRIGHT_BROWSERS_PATH`) |

Run temp directories (`/tmp/smokehouse/<run>` with `workdir/`, `stubs/`, `global/` and `logs/`)
are **not** cached — they are created and deleted for every run on purpose. The source mount is
read-only at `/mnt/smokehouse/src`; `/mnt/smokehouse/out` receives declared artifacts and
failure logs.

## Browser tests (Playwright)

The images ship the Chromium system libraries (no browser binaries) for the Playwright
version the examples pin, while your example may use any `@playwright/test` version.
Playwright only runs with the browser build matching its own version, so let the example
install the browser it expects:

```json
{
  "scripts": {
    "test": "playwright install chromium --only-shell && playwright test"
  },
  "devDependencies": {
    "@playwright/test": "1.66.1"
  }
}
```

- The example's own script installs the browser before running Playwright, so both smokehouse
  and anyone running the example standalone (`npm install && npm test`) get the matching
  browser with no extra configuration. Chaining the install in the script keeps it working
  across npm, pnpm and Yarn (pre/post lifecycle hooks differ between managers).
- `--only-shell` downloads only the headless shell (smaller, faster). Drop it for headed runs,
  or install other engines explicitly (`playwright install firefox webkit`).
- `playwright install` is a no-op when the browser is already present. If the image lacks a
  system library for a newer browser build, use `playwright install --with-deps chromium`.
- Same for the `playwright` library (no test runner): run `npx playwright install chromium`
  before your script.

### Caching

Mount these Docker volumes to keep repeat runs fast — the toolchain caches and the browsers:

| Volume   | Container path                              | Holds                                                         |
| -------- | ------------------------------------------- | ------------------------------------------------------------- |
| any name | `/var/cache/smokehouse/fnm` (`FNM_DIR`)     | Installed Node.js versions (`fnm install`)                    |
| any name | `/var/cache/smokehouse/npm`                 | npm download cache (`_cacache`)                               |
| any name | `/var/cache/smokehouse/xdg`                 | Misc XDG cache                                                |
| any name | `/var/cache/smokehouse/pm` (`SMOKE_PM_DIR`) | pnpm/Yarn prefixes                                            |
| any name | `/var/cache/smokehouse/browsers` (`PLAYWRIGHT_BROWSERS_PATH`) | Playwright browsers, including versions installed by examples |

```sh
docker run --rm \
  -v "$PWD:/mnt/smokehouse/src:ro" \
  -v "$PWD/out:/mnt/smokehouse/out" \
  -v smokehouse-fnm:/var/cache/smokehouse/fnm \
  -v smokehouse-npm:/var/cache/smokehouse/npm \
  -v smokehouse-cache:/var/cache/smokehouse/xdg \
  -v smokehouse-browsers:/var/cache/smokehouse/browsers \
  ghcr.io/primebitsorg/smokehouse:0.1.0
```

Browser binaries are not bundled in the images: each example's `playwright install` downloads
the browser it needs into `/var/cache/smokehouse/browsers` once, and later runs reuse the
cached volume — so `playwright install` costs a download only once.

## Examples

`examples/` has two parts:

- **Showcase** (user-facing, host backend): `examples/smoke.config.yml` runs standalone projects
  from `examples/smoke/` (`cli` with the globally installed Prettier stub, `modules` with the
  `anylang` stub through ESM and CommonJS — live translation API calls, `typescript` with
  `tsc`/`tsx`, `express` server + fetch client with the `nanoid` stub, and `react` with
  vitest + Vite build + Playwright against the built page). Run with `make e2e`.
- **Self-tests** (`examples/e2e/`, one feature per manifest, grouped by meaning): `cli/`
  (`cli.yml` — packed CLI installed as a global stub, completions, schema, init, flags,
  nested runs, failure transcript), `features/` (`lts.yml`, `pm-tools.yml`, `pm-scripts.yml`,
  `custom-matrix.yml`, `expect.yml`, `peers.yml`, `backends.yml`), and `container-backend/`
  (`artifacts.yml`, `concurrency.yml`, `containerfile.yml`, `image.yml`, `matrix.yml`,
  `mounts.yml`, `network-none.yml` — container features plus the express + React matrix over
  LTS × package managers × peers in concurrent rootless Podman containers).

Self-test manifests are declarative specifications, not shell scripts: declare what a run
installs and checks with manifest fields (`packages:`, `dir:`, `expect:`), never by discovering
host/container layout in `run:` commands (`readlink`, `dirname`, `ln -s`, environment probing).
When a task needs the package under test (its CLI, import or type declarations), declare its
tarball in `packages:` (top-level or a task override): the runner injects it into the fresh
workspace, so the bin is on `PATH` and the package resolves from `node_modules` exactly like a
consumer install. Put non-trivial setup in the fixture project/scripts, and keep every step
reading as a scenario with a self-documenting `expect:`.

Every example runs smokehouse inside Docker: host-backend manifests in the `smoke` compose
service and container-backend manifests in `nested`; nothing from `examples/` is executed on
the host. `make deps` downloads the tarballs into `examples/artifacts/` (gitignored), `make
pack` builds and packs the smokehouse tarball for the CLI self-test and self-tests that install
it via `packages:`, `make test` runs the unit tests, `make cli-test` runs the CLI self-test,
`make e2e` runs the showcase, `make e2e-features` runs every quick feature manifest (`make
e2e-config CONFIG=e2e/features/<name>.yml` runs one; both pack the smokehouse tarball first),
and `make e2e-container-backend` runs every container-backend manifest
(`make e2e-container-config CONFIG=e2e/container-backend/<name>.yml` runs one). (`anylang` is a
temporary stand-in for `transly`, whose 2.0.0 ESM entry is broken; see
`examples/smoke.config.yml`.)

## Releasing

Bump `version` in `package.json` on `main`: the release CI runs the reusable test suite — unit
tests, the packed-CLI self-test (`make cli-test`), the showcase (`make e2e`), the quick
feature manifests (`make e2e-features`) and the slow container-backend smoke tests
(`make e2e-container-backend`) — and only then publishes `X.Y.Z`, `X.Y`, `X`, `latest` and
`dev` to both `ghcr.io/primebitsorg/smokehouse` (CLI) and
`ghcr.io/primebitsorg/smokehouse-worker` (worker), plus a `vX.Y.Z` GitHub release. Pull
requests run only the fast suite (unit, CLI, showcase, features) before publishing preview
tags (`pr-<number>`, `pr-<number>-<sha>`, `dev`) for same-repository PRs. To run the full
release gate, including the container-backend smoke tests, against any branch, tag, SHA or PR
head before merging, dispatch the manual `Smoke tests` workflow:
`gh workflow run smoke.yml --ref <branch>` or
`gh workflow run smoke.yml -f ref=refs/pull/<number>/head`.

Publish the CLI package to npm with `npm run release` (requires `npm login` and Docker on the
machine): it runs `typecheck`, unit tests, `build`, `make cli-test`, then `npm publish`
(`prepack` refreshes `dist/`). The CLI image is built from the same packed tarball; the worker
image is built from `src/Dockerfile.worker`.

`smokehouse.schema.json` is generated from the same Zod schema as the manifest validator:
`prepack` regenerates it whenever the package is packed or published, so the published tarball
always ships the schema matching the CLI. Run `npm run schema` to refresh the committed copy at
the repo root (served by the `main` raw URL above).

Smokehouse is licensed under Apache-2.0; see [`LICENSE`](LICENSE).

## Limitations

- The Docker images and the `container` backend are Linux containers only. The `host` backend
  runs wherever Node.js 22+, `fnm`, bash and `tar` are available.
- The `container` backend requires a rootless runtime: a host/CI-side CLI with rootless
  Podman (or explicit `runtime: docker`), or the compose `nested` service described above
  (`src/Dockerfile`; `limits:` unsupported there because cgroups are disabled).
- Steps inside one run are sequential; concurrency is per backend (`host` is serial,
  `concurrency: 1`; `container` supports a number or `auto`).

## FAQ: why not just Docker and a Makefile?

You can approximate smokehouse with a [Docker](https://www.docker.com/) image and a
[GNU Make](https://www.gnu.org/software/make/) target: pack the tarball, install it somewhere,
loop over Node versions, run a script. Nothing smokehouse does is impossible to write by hand.
The difference is **where in the pipeline it runs and what it can see**.

Smokehouse is the **last gate before `npm publish`**. It assumes you already have:

- unit/integration tests, typecheck and linters — they run on the repository, its
  devDependencies, your tools and your local environment;
- packaging linters such as [publint](https://publint.dev/) and
  [arethetypeswrong](https://github.com/arethetypeswrong/arethetypeswrong.github.io), plus
  asset assertions — they validate declared metadata and statically referenced files;
- CI on your platform and Node version.

None of those executes the **packed tarball** in a **clean consumer install**. That is
smokehouse's job: install the exact `.tgz` that will be uploaded into a fresh workspace (only
its declared dependencies, no repository `node_modules`, no lockfile shadowing), run real
consumer scenarios against it once per resolved Node version, and keep artifacts when a run
fails. Containers, the version matrix and command execution are commodity — the consumer
environment fidelity and the scenarios executed in it are the product.

### Defects that pass your existing stages and are caught today

**1. Undeclared runtime dependency hidden by the repository's `node_modules`**

- _Defect:_ your package imports `debug` or a subdependency that is only present because the
  monorepo/root `node_modules` hoists it (or another devDependency pulls it in). Tests, lint
  and typecheck pass; a consumer's clean install throws `ERR_MODULE_NOT_FOUND`.
- _How smokehouse catches it:_ the example runs in a fresh workspace where only the example's
  declared dependencies and the tarball are installed. Even if dependency linting exists,
  conditional/optional adapters and hoisted transitives often slip past it — the runtime path
  does not.
- _Damage prevented:_ publishing a package that only works on the author's machine.

**2. Runtime-loaded asset missing from the tarball**

- _Defect:_ code reads `./templates/error.json`, a locale file, a WASM file or a dynamically
  imported plugin (`import('./plugins/' + name + '.js')`). It exists in the repo so source
  tests pass; the packed archive lacks it. Asset linters and assertions only see statically
  referenced paths.
- _How smokehouse catches it:_ the example exercises the real feature against the installed
  tarball; the `readFile`/dynamic import fails at runtime.
- _Damage prevented:_ a `ENOENT`/`ERR_MODULE_NOT_FOUND` crash for consumers on a specific
  code path.

**3. Tests ran against `src/`, tarball shipped stale or partial `dist/`**

- _Defect:_ tests import TypeScript sources via Vitest/tsx, or `dist/` was not rebuilt before
  `npm pack`; the tarball misses the new export or contains yesterday's code. Repo CI is green
  because every stage tests the source tree, not the archive.
- _How smokehouse catches it:_ smokehouse never imports the source tree — examples resolve the
  package from the installed tarball only, so the runtime call fails on the stale/incomplete
  build and blocks the publish.
- _Damage prevented:_ the classic "green CI, broken release" where the published bytes were
  never executed.

**4. Runtime API newer than the claimed Node support**

- _Defect:_ code uses `Promise.withResolvers`, `import.meta.dirname`, `Array.fromAsync`, etc.,
  while `engines` claims Node 20+. The author runs Node 22+, tests pass; consumers on the older
  LTS crash. API linters catch some cases but not feature-detected, conditional or dependency
  paths.
- _How smokehouse catches it:_ `node: lts` resolves every active LTS line (today 22.x, 24.x,
  26.x patches) and runs the same example under each concrete version; the older line fails in
  real execution.
- _Damage prevented:_ breaking every consumer on an LTS you claim to support.

**5. CLI/bin works from the repo entry but not from the installed package**

- _Defect:_ `bin/cli.js` reads a file relative to `process.cwd()` or resolves `../package.json`
  assuming the repo layout. `node src/cli.js` works; after installing, the bin crashes in a
  user's project directory (`ENOENT`, wrong path, missing data). Static checks confirm the bin
  file exists and has a shebang — not what it does when invoked.
- _How smokehouse catches it:_ the example installs the tarball (`install: global` or local)
  and invokes the command from a fresh consumer workspace with the run `PATH`; the real
  invocation fails.
- _Damage prevented:_ a broken command for everyone who installs the package.

**6. Dual-package runtime breakage on the `require()` path**

- _Defect:_ the ESM side works (Vitest/tsx/bundler transforms are tolerant). The CJS entry — or
  a transitive dependency that became ESM-only — fails under plain Node (`require()` of ESM,
  top-level await in a CJS build, `__dirname` in ESM). No metadata linter catches a runtime
  loader failure.
- _How smokehouse catches it:_ separate ESM and CJS example scripts run against the installed
  tarball under the real Node binary; the CJS run fails.
- _Damage prevented:_ breaking every `require('your-pkg')` consumer while your ESM-oriented
  setup stays green.

### More defects it catches

**7. Peer-range incompatibility at runtime**

- _Defect:_ `peerDependencies: { "react": "^18 || ^19" }`, but the code relies on a React 19
  API/behavior. npm only warns; consumers on React 18 fail at runtime.
- _How smokehouse catches it:_ declare `peers: { react: ['^18', '^19'] }` — the example runs
  once per resolved peer version with that version pinned in the manifest; the mismatched run
  fails with its `smokehouse.log`.
- _Damage prevented:_ claiming a peer range that crashes half the consumers who satisfy it.

**8. Reliance on npm hoisting / flat `node_modules`**

- _Defect:_ code imports a package that is not declared but happens to be nested under a
  declared dependency and hoisted by npm. Works for npm users; fails under pnpm/Yarn strict
  `node_modules` with `Cannot find package`.
- _How smokehouse catches it:_ run the example with `pm: [npm, pnpm, yarn]`; the strict
  manager's run fails immediately.
- _Damage prevented:_ shipping a package that breaks for pnpm/Yarn users while npm looks fine.

**9. Package that only works when install scripts run**

- _Defect:_ a `postinstall`/`prepare` script fetches or generates a runtime file or links a
  native binary. CI environments that install with `--ignore-scripts` leave the package broken
  at runtime.
- _How smokehouse catches it:_ add a `pm` target with `ignoreScripts: true`; that run fails at
  runtime.
- _Damage prevented:_ breaking installs in environments that harden installs by disabling
  scripts.

### Still on the roadmap

**10. Node-only code reaching the browser**

- _Defect:_ the browser path pulls in `node:fs`/`process` or a Node-only subdependency. Node
  tests and declaration checks look fine; a real browser bundle fails to build or throws in
  Chromium.
- _Planned detection:_ bundle a real browser entry against the installed tarball and load it
  in Chromium; build/runtime fails on the Node-only module or missing globals.
- _Damage prevented:_ "works in Node, explodes in front-end consumers".

**11. Dependency-tree / platform drift**

- _Defect:_ a dependency update requires Node 22 while your package claims `>=20`; or a native
  binary has no build for the target platform (Linux arm64/musl), so loading fails only there.
- _Planned detection:_ check resolved transitive `engines` against the matrix before installs,
  and run the example on each declared platform.
- _Damage prevented:_ promising environments where the installed tree cannot actually run.

### Why not write this check myself?

Because the hard part is not the loop — it is fabricating a trustworthy consumer environment
and knowing which behaviors to execute in it. A homegrown script usually runs in the repo
checkout with the repo's `node_modules`, a lockfile, a single Node version and source-relative
imports; each of those turns real consumer failures into green builds. Doing it properly means
fresh workspaces per run, exact-tarball injection, an isolated dependency set, resolved Node
versions, timeouts and process-group cleanup, failure isolation, and artifacts collected even
when a run fails — the parts smokehouse implements once and maintains as a pinned image. You
can build that reliably; but then you are maintaining a release harness instead of your
package.

Smokehouse does not replace your tests, typecheck, linters or `publint` — keep them. Run it
**after** them, on the artifact you are about to publish.
