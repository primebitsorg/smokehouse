# smokehouse

Clean-room smoke tests for packages you are about to publish to npm.

`smokehouse` installs your **packed tarball** — the exact artifact `npm publish` would upload —
into a fresh consumer project inside a throwaway Linux container that already has Node.js and
Chromium, then runs the tasks you declared in `smoke.yml`. Every task runs once per Node.js
version you list. The exit code is `0` only when every task passed on every version.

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
ships those guarantees as one pinned image that behaves the same locally (`docker run`) and in
CI.

`smokehouse` is not a test framework (tests are ordinary commands, fixture projects and HTML
pages), not a replacement for unit tests or source typechecking, and not a CI system — it is
one step you run inside CI, against the exact bytes you are about to publish. It answers one
question before publish: **does the package a real user installs actually work?**

## Smoke tests are examples

A task in `smoke.yml` is not an abstract unit test of your package's internals. It is a small,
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

So adopting `smokehouse` gives more than a release gate: you end up with a `smoke.yml` and a
`smoke/` directory that answer "how do I actually use this package?" with code that was run —
and passed — on every version you support.

`examples/` in this repository applies the same idea to `smokehouse` itself: manifests and
fixtures using popular published packages — server-side and front-end — that exercise every task
kind in a realistic setup.

## Features

- **Tests the tarball, not your repo.** Everything is exercised from `/src/artifacts/*.tgz`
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
  `${{ matrix.bundler }}` interpolates values into `run:` and `scripts:` (rendered with
  [mustache](https://github.com/janl/mustache.js)) and `SMOKE_MATRIX_bundler` exposes them as
  environment variables.
- **Output assertions.** Task and per-step `expect:` expressions (`all`, `anyOf`, `not`,
  `contains`, `notContains`, `matches`, `notMatches` with regex flags) assert against captured
  stdout/stderr without shell `grep` plumbing. Matcher strings support
  `${{ env.SMOKE_NODE_VERSION }}`-style templates; failed runs preserve the complete normalized
  output in `/out/<run>/smokehouse.log`.
- **Three task kinds with explicit contracts** — `command` (any shell line), `project` (a
  fixture with its own `package.json`), `page` (a fixture whose HTML page is built, served and
  opened in headless Chromium).
- **Browser included.** Chromium, Playwright and Vite come with the image; the `page` task calls
  the page, injects `smoke.done()` / `smoke.fail()`, mirrors console output, records page
  errors, and saves a screenshot on failure to `/out`.
- **One declarative `smoke.yml`.** No test framework to learn: tests are scripts and programs
  that consume your package the way a user would.
- **Fast repeat runs.** Node.js versions and the npm cache live in Docker volumes, so a second
  run does not re-download anything.
- **No registry publishing.** No credentials, no prerelease versions, no local registry daemon.

### Compared to other options

| Approach                                            | What it checks                                                                                           | What it misses / costs                                                                                           |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Run scripts manually in your repo                   | your source tree                                                                                         | the packed artifact: missing `files`, broken `exports`/`bin`, install-time issues                                |
| Your CI test suite                                  | your repo, its devDependencies, your test runner's resolver                                              | the packed artifact: `files`, `exports`/`bin`, undeclared dependencies, other Node.js versions                   |
| Hand-written Makefile / shell script                | whatever you remembered to script                                                                        | isolation, matrix, browser provisioning, caches, reporting — re-built per repository, tied to the host toolchain |
| `npm publish` a prerelease and install it           | the real tarball                                                                                         | registry gets a version you must unpublish; needs auth; slow round-trip                                          |
| `npm link` / workspaces / `file:` to the source dir | source directory                                                                                         | not the tarball; layout and `files` filtering are not applied                                                    |
| `publint`, `arethetypeswrong`                       | static packaging/type metadata                                                                           | no runtime: nothing is installed, imported or executed (can still be run as a `command` task)                    |
| Local registry (Verdaccio and alike)                | the real tarball                                                                                         | extra daemon and config to maintain; smokehouse needs only Docker                                                |
| **smokehouse**                                      | the packed tarball installed in a fresh consumer, on a Node.js matrix, in a headless browser if you want | needs Docker; Linux containers only; npm only (see `ROADMAP.md`)                                                 |

## Quick start

Build your package and produce the archive you will publish:

```sh
npm pack                # → my-lib-1.2.3.tgz
mkdir -p smoke/artifacts && mv my-lib-1.2.3.tgz smoke/artifacts/
```

Put a manifest and your tests next to it:

```
.
├── smoke.yml
├── smoke/
│   ├── tests/
│   │   ├── esm.mjs          # `node smoke/tests/esm.mjs`
│   │   ├── legacy.cjs       # `node smoke/tests/legacy.cjs`
│   │   └── cli.sh           # `bash smoke/tests/cli.sh`
│   ├── project/             # fixture with its own package.json
│   └── page/index.html      # fixture opened in Chromium
└── README.md                # reachable inside the container as $SMOKE_SRC/README.md
```

```sh
docker run --rm \
  -v "$PWD:/src:ro" \
  -v "$PWD/out:/out" \
  -v smokehouse-fnm:/opt/fnm \
  -v smokehouse-npm:/root/.npm \
  -v smokehouse-cache:/root/.cache \
  ghcr.io/primebitsorg/smokehouse:0.1.0
```

Pin an exact version in CI; use `:latest` to always get the newest stable release.

## Docker Compose

Put this `compose.yml` next to your `smoke.yml`:

```yaml
services:
  smoke:
    image: ghcr.io/primebitsorg/smokehouse:0.1.0
    volumes:
      - .:/src:ro
      - ./out:/out
      - smoke-fnm:/opt/fnm
      - smoke-npm:/root/.npm
      - smoke-cache:/root/.cache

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

Images are published to GitHub Container Registry: `ghcr.io/primebitsorg/smokehouse`.

| Tag              | Meaning                                                                | Moves?                  |
| ---------------- | ---------------------------------------------------------------------- | ----------------------- |
| `latest`         | Newest stable release — never a PR build                               | on each release         |
| `0.1.0`          | Exact release version — pin this in CI                                 | never                   |
| `0.1`, `0`       | Floating minor / major release lines                                   | on each release         |
| `dev`            | Newest published image of any kind, including PR previews — do not pin | every publish           |
| `pr-123`         | Preview built from pull request #123                                   | on each push to that PR |
| `pr-123-abc1234` | Preview pinned to one commit of that PR                                | never                   |

```sh
docker pull ghcr.io/primebitsorg/smokehouse:latest    # newest stable
docker pull ghcr.io/primebitsorg/smokehouse:0.1.0     # predictable CI runs
docker pull ghcr.io/primebitsorg/smokehouse:dev       # try the latest changes
docker pull ghcr.io/primebitsorg/smokehouse:pr-123    # preview a pull request
```

## `smoke.yml`

```yaml
# Node.js versions this manifest runs on by default. Values: a version or
# partial version (22, 22.12.3), `latest` (newest release) or `lts` (newest
# patch of every active LTS line). Each task runs once per resolved version;
# a task can override the list with its own `node:` key.
node: [lts, 22]

# Artifacts under test. Paths are relative to the mounted repo root.
# Each `.tgz` is installed into a fresh consumer project as a `file:` dependency
# (plus an `overrides` entry, so transitive deps resolve to your tarball too).
# `install: local` (default) → ./node_modules/<name>, its `bin` in .bin/ (on PATH).
# `install: global`          → `npm install -g` with a per-run prefix (bin on PATH only,
#                              the package is NOT importable from the workspace).
packages:
  - dist/my-lib-1.2.3.tgz
  - dist/my-lib-wasm-0.1.0.tgz
  - dist/my-cli-1.0.0.tgz
    install: global

# Extra shell lines, run once per run, after the packages are installed,
# in the workspace of the task.
setup:
  - npm install --no-save jsdom

# Every task has: name (unique), type, optional node (override), optional timeoutMs.
tasks:
  # `command` — a shell line (or list of lines) executed with `bash -c`.
  # cwd = the run workspace: ./node_modules has the artifacts, .bin/ is on PATH,
  # ./smoke is a copy of your repo's smoke/ directory (tests + fixtures).
  # env: SMOKE_SRC=/src (read-only repo), SMOKE_WORK=<workspace>, SMOKE_OUT=/out.
  - name: cli
    type: command
    node: [20, 22, 24]
    run: my-cli "$SMOKE_SRC/README.md" | grep -q 'Hello'

  - name: node-esm
    type: command
    run: node smoke/tests/esm.mjs

  # `project` — a fixture directory with its own package.json and dependencies.
  # For each run the runner copies `dir` into the workspace/fixture, injects the
  # `packages:` artifacts into its package.json (replacing a declared version
  # range, adding the dependency if missing), runs `npm install`, then `scripts`
  # in order (`npm run <name>`), then `run:` commands if given.
  # Exit code of every step decides PASS/FAIL.
  - name: example-app
    type: project
    dir: smoke/example-app
    scripts: [build, check]

  # `page` — a project with a fixed browser contract, executed in this order:
  #   1. copy `dir`, inject the artifacts, `npm install` (if package.json exists)
  #   2. run `build` command (optional; e.g. `npm run build` / `npx webpack`)
  #   3. serve `serve:` (default `.`) on 127.0.0.1:<random> — `/node_modules/`
  #      maps to the installed packages, so even an unbundled page works
  #   4. open `entry:` (default index.html) in headless Chromium
  #   5. wait for the page to call `smoke.done()`
  #
  # PASS: smoke.done() was called and nothing failed.
  # FAIL: uncaught exception (pageerror), console.error, failed network request,
  #       timeout, or `smoke.fail('message')`.
  # A failure screenshot is saved to /out/<task>-node<version>.png; page
  # console output is streamed to the task log.
  #
  # The page gets a tiny injected object: `smoke.done()` and `smoke.fail(msg)`.
  - name: browser-page
    type: page
    dir: smoke/example-app
    build: npm run build
    serve: dist
```

Field reference:

| Field               | Location         | Default      | Meaning                                                                                                                                                      |
| ------------------- | ---------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pm`                | top level / task | `[npm]`      | Package manager targets (npm/pnpm/Yarn 4): shorthands or `{ name, version?, label?, args?, ignoreScripts?, onIncompatible? }`. Resolved per Node against `engines.node`; overlaps/`skip` handled per target. Task value replaces the global list. |
| `peers`             | top level / task | `{}`         | Peer dependency matrix: `packageName -> semverRange | semverRange[]`. Ranges resolve to exact versions; combinations are the Cartesian product (peers innermost in the matrix), pinned in the workspace manifest and exported via `SMOKE_PEERS`. Task value replaces the global map (`{}` clears). |
| `matrix`            | top level / task | `{}`         | Custom matrix dimensions: `name -> scalar | scalar[]` (scalars normalized to strings, duplicates rejected). Expands as the outermost run dimension; `${{ matrix.<name> }}` (rendered with [mustache](https://github.com/janl/mustache.js)) is expanded in `run` and `scripts`, values are exported as `SMOKE_MATRIX_<name>`. Task value replaces the global map (`{}` clears). |
| `expect`            | task / step      | none         | Output assertion expression: one-key nodes `all`, `anyOf`, `not`, `contains`, `notContains`, `matches`/`notMatches` (string or `{ pattern, flags? }`, flags `i m s u v`). Task `expect` matches combined `scripts` + `run` output; step `expect` matches that step. Strings support `${{ env.SMOKE_NODE_VERSION }}` templates (`$${{` escapes literal `${{`); failed runs save full output to `smokehouse.log`. |
| `scripts[]`         | task             | `[]`         | npm scripts (`npm run <name>`), strings or `{ script, expect? }` objects in order. |
| `run[]`             | task             | `[]`         | Shell lines (`bash -c`), strings or `{ command, expect? }` objects in order. |
| `backends`          | top level        | `{}`         | Named execution backends: `name -> { type: host }` or `{ type: container, runtime?, concurrency?, environment?, network?, limits?, cache?, mounts? }`. Built-in default is the serial `host` backend; container defaults to `podman`, `DEFAULT_CONTAINER_IMAGE`, and named cache volumes. |
| `policy`            | top level        | none         | Global backend selection: `{ backend?, overrides? }`. Overrides replace top-level backend config keys shallowly. |
| `tasks[].backend`   | task             | none         | Select a named backend (or `host`) for this task; switching backends drops inherited overrides. |
| `tasks[].overrides` | task             | none         | Partial backend config, shallow-replacing top-level keys for this task. |
| `node`              | top level / task | `22`         | Version specs: numeric, `latest`, or `lts` (all active LTS lines). Resolved to concrete versions; overlaps are deduped. Task value replaces the global list. |
| `timeoutMs`         | top level / task | `120000`     | Per-run timeout cap passed to commands and to the page wait.                                                                                                 |
| `packages[]`        | top level        | `[]`         | Tarballs to install; string shorthand = `{ file, install: 'local' }`.                                                                                        |
| `setup[]`           | top level        | `[]`         | Shell lines run after installation, once per run.                                                                                                            |
| `tasks[].name`      | task             | —            | Unique name, used in logs, run dir, screenshot name.                                                                                                         |
| `tasks[].type`      | task             | —            | `command` \| `project` \| `page`.                                                                                                                            |
| `command.run`       | task             | —            | Shell line or list of lines (`bash -c`).                                                                                                                     |
| `project.dir`       | task             | —            | Fixture dir relative to `/src`; must contain `package.json`.                                                                                                 |
| `project.scripts[]` | task             | `[]`         | npm scripts to run in order (`npm run <name>`).                                                                                                              |
| `project.run`       | task             | `[]`         | Extra shell lines run in the fixture dir after scripts.                                                                                                      |
| `page.dir`          | task             | —            | Fixture dir relative to `/src` (HTML + assets + script).                                                                                                     |
| `page.build`        | task             | none         | Build command run in the fixture copy (any bundler).                                                                                                         |
| `page.serve`        | task             | `.`          | Directory inside the fixture to serve.                                                                                                                       |
| `page.entry`        | task             | `index.html` | File opened in Chromium.                                                                                                                                     |

### Container backend

`backends:` can define `container` backends (see `ARCHITECTURE.md` for the exact schema):
each run executes in its own ephemeral rootless container with an isolated network,
filesystem and temp dir, so fixed ports never collide under `concurrency > 1`. The default
environment image is `ghcr.io/primebitsorg/smokehouse:latest` (override with
`environment.image` or build from `containerfile` + `context` + `buildArgs`). Caches are
named runtime volumes (disabled by `cache: false` / `--no-cache`, cleared by
`--flush-cache`). Container runs require a host or CI runner with rootless Podman (or an
explicit `runtime: docker`); they cannot run inside the unprivileged smokehouse Docker
image, and examples that need repo files outside the task directory must add `mounts`.
`make e2e-containers` runs the host-mode backend-selection example
(`examples/containers.yml`) inside the smokehouse container instead.

## Page contract example

```html
<!doctype html>
<script type="module">
  import { nanoid } from "nanoid"; // via an import map → /node_modules/…

  try {
    if (nanoid().length === 0) throw new Error("empty id");
    window.smoke.done();
  } catch (error) {
    window.smoke.fail(error.message);
  }
</script>
```

## Output

```
==> cli @ node 20
$ my-cli /src/README.md
PASS cli @ node 20 (0.4s)
==> browser-page @ node 22
FAIL browser-page @ node 22 (30.0s): Page check failed: pageerror: boom
  FAIL browser-page @ node 22: Page check failed: pageerror: boom
Summary: 3 passed, 1 failed (of 4)
```

Exit code is `1` when any run failed, `0` otherwise. A failed run never stops the remaining runs.

## Caching

Mount these Docker volumes to keep repeat runs fast:

| Volume   | Container path         | Holds                                      |
| -------- | ---------------------- | ------------------------------------------ |
| any name | `/opt/fnm` (`FNM_DIR`) | Installed Node.js versions (`fnm install`) |
| any name | `/root/.npm`           | npm download cache (`_cacache`)            |
| any name | `/root/.cache`         | Misc XDG cache                             |

Per-run workspaces (`/tmp/smokehouse/<task>@node<resolved version>`) are **not** cached — they
are created and deleted for every run on purpose. Your repo is mounted read-only at `/src`;
`/out` is writable for screenshots.

## Browser tests (Playwright)

The image ships Playwright browsers for its own Playwright version, while your example may use
any `@playwright/test` version. Playwright only runs with the browser build matching its own
version, so **never try to pin `@playwright/test` to the image's version** — let the example
install the browser it expects:

```json
{
  "scripts": {
    "pretest": "playwright install chromium --only-shell",
    "test": "playwright test"
  },
  "devDependencies": {
    "@playwright/test": "^1.66.1"
  }
}
```

- `pretest` runs automatically before `npm run test`, so both smokehouse and anyone running the
  example standalone (`npm install && npm test`) get the matching browser with no extra
  configuration.
- `--only-shell` downloads only the headless shell (smaller, faster). Drop it for headed runs,
  or install other engines explicitly (`playwright install firefox webkit`).
- `playwright install` is a no-op when the browser is already present. If the image lacks a
  system library for a newer browser build, use `playwright install --with-deps chromium`.
- Same for the `playwright` library (no test runner): run `npx playwright install chromium`
  before your script.

### Caching

Mount these Docker volumes to keep repeat runs fast — the first three cache the toolchain, the
last one caches the browsers:

| Volume   | Container path                                | Holds                                                         |
| -------- | --------------------------------------------- | ------------------------------------------------------------- |
| any name | `/opt/fnm` (`FNM_DIR`)                        | Installed Node.js versions (`fnm install`)                    |
| any name | `/root/.npm`                                  | npm download cache (`_cacache`)                               |
| any name | `/root/.cache`                                | Misc XDG cache                                                |
| any name | `/ms-playwright` (`PLAYWRIGHT_BROWSERS_PATH`) | Playwright browsers, including versions installed by examples |

```sh
docker run --rm \
  -v "$PWD:/src:ro" \
  -v "$PWD/out:/out" \
  -v smokehouse-fnm:/opt/fnm \
  -v smokehouse-npm:/root/.npm \
  -v smokehouse-cache:/root/.cache \
  -v smokehouse-browsers:/ms-playwright \
  ghcr.io/primebitsorg/smokehouse:0.1.0
```

The image's own browser is copied into an empty `/ms-playwright` volume on first use, and any
browser version installed by an example stays there for later runs — so `playwright install`
costs a download only once.

## Examples

`examples/` contains the demo manifest `smoke.yml` running against the published `anylang`
package, `nanoid` (browser/react/peer examples) and a `peers:` matrix task, plus `self.yml`
(tool/version self-tests via `make self-test`), `matrix.yml` (complex Node × package-manager
matrix plus a custom-matrix task via `make matrix`), `expect.yml` (output assertions
demo via `make expect`), `containers.yml` (host-mode backend-selection demo via
`make e2e-containers`), and `cli.yml` (self-documenting CLI test via `make cli-test`: packs
the smokehouse tarball, installs it as a global stub and runs the installed binary with
expectations). `make deps` downloads the tarballs into `examples/artifacts/` (gitignored),
`make test` runs the unit tests, and `make e2e` builds the image and runs the compose stack
over `smoke.yml`. (`anylang` is a temporary stand-in for `transly`, whose 2.0.0 ESM entry is
broken; see the header of `examples/smoke.yml`.)

## Releasing

Bump `version` in `package.json` on `main`: CI runs the tests (unit tests plus the packed-CLI
self-test `make cli-test`) and publishes `X.Y.Z`, `X.Y`, `X`, `latest` and `dev` to
`ghcr.io/primebitsorg/smokehouse`, plus a `vX.Y.Z` GitHub release. Pull requests run the same
tests and publish preview tags (`pr-<number>`, `pr-<number>-<sha>`, `dev`) for same-repository
PRs.

## Limitations

- Linux containers only (Docker required).
- npm only for now — pnpm is on `ROADMAP.md`.
- Runs are sequential; there is no parallelism yet (`ROADMAP.md`).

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

### Checks on the roadmap (not implemented yet)

**7. Peer-range incompatibility at runtime**

- _Defect:_ `peerDependencies: { "react": "^18 || ^19" }`, but the code relies on a React 19
  API/behavior. npm only warns; consumers on React 18 fail at runtime.
- _Planned detection:_ execute the example once per declared peer combination with the real
  peer installed; the older major run fails.
- _Damage prevented:_ claiming a peer range that crashes half the consumers who satisfy it.

**8. Reliance on npm hoisting / flat `node_modules`**

- _Defect:_ code imports a package that is not declared but happens to be nested under a
  declared dependency and hoisted by npm. Works for npm users; fails under pnpm/Yarn strict
  `node_modules` with `Cannot find package`.
- _Planned detection:_ run the example under the selected package manager(s); strict resolution
  fails immediately.
- _Damage prevented:_ shipping a package that breaks for pnpm/Yarn users while npm looks fine.

**9. Package that only works when install scripts run**

- _Defect:_ a `postinstall`/`prepare` script fetches or generates a runtime file or links a
  native binary. CI environments that install with `--ignore-scripts` leave the package broken
  at runtime.
- _Planned detection:_ run the same example with scripts disabled; the runtime step fails.
- _Damage prevented:_ breaking installs in environments that harden installs by disabling
  scripts.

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
