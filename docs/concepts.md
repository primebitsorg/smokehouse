# Concepts

This page explains how smokehouse thinks about your package. Read it once; every guide and
reference page links back here instead of repeating the model.

## The runner in one sentence

**Copy an example, patch its dependencies with the given tarballs, install, run the example's
commands, collect declared artifacts, clean up.**

Consequences of that thesis: an example is an ordinary self-contained project (`npm install &&
npm run build && npm test` works there without smokehouse); the manifest only says *where* the
example is, *what to patch*, *what to run* and *what output to keep*; there are no task types, no
page contract, no injected globals and no services DSL.

## Terms

| Term | Meaning |
| --- | --- |
| **Stub package** | A tarball you are about to publish, injected into an example to replace that dependency |
| **Example** | A standalone project directory under `$SMOKE_SRC` (`tasks[].dir`) |
| **Task** | One entry of `tasks[]`: optional example + stubs + commands + assertions + artifacts |
| **Run** | One `(task, matrix combination, node version, pm target, peer combination)` execution |
| **Workspace** | The throwaway directory a run executes in |
| **Matrix** | All runs expanded from tasks × matrix × Node versions × pm targets × peer combinations |
| **Artifacts** | Files the example writes (test results, reports, coverage), copied to `$SMOKE_OUT` |
| **Transcript** | The full normalized output of a failed run, saved as `smokehouse.log` |

## Stub packages

A stub package is a `.tgz` archive — the exact byte sequence `npm publish` would upload. Smokehouse
reads its identity (`name`, `version`) from `package/package.json` inside the tarball and injects it
into the copied example, never into your source tree:

- **local** (default): the example's `package.json` gets `dependencies[<name>]` and the selected
  package manager's override field (`overrides`, `pnpm.overrides`, `resolutions`) pointing at the
  materialized tarball. If the example has no `package.json`, a minimal one is generated.
- **global** (`install: global`): `npm install -g` into a per-run prefix, so the package's `bin` is
  on `PATH`; the package is not importable from the project.

Global `packages:` apply to every task; a task's entries replace global entries with the same
package name. Declaration syntax and install details: [npm packages guide](guides/npm-packages.md)
and [Manifest reference](reference/manifest.md#packages).

## Examples

An example is a real project that uses your package the way a consumer would. Everything about
*how* to build, test, serve or drive a browser lives in the example (`package.json`,
`playwright.config.ts`, scripts, fixtures). Smokehouse never imports your package and injects no
runtime helpers.

Every example runs smokehouse inside a fresh workspace: its directory is copied (`copy.exclude`
globs skip `node_modules`, VCS metadata and `.smokehouse` by default), the tarball is installed,
then `scripts` (`npm run <name>`) and `run` (`bash -c` lines) execute in that copy, in order.

## Runs are ephemeral

- Each run gets a brand-new temp directory (`<runsDir>/<slug>`) with `workdir/`, `stubs/`,
  `global/` and `logs/`; it is removed after the run unless `--keep`.
- Your source root (`--src`) is only read, never written. `$SMOKE_SRC` points at it.
- No state leaks between runs or Node versions: every run installs from scratch (a fixture lockfile
  does not win over the injected stubs).
- Declared `artifacts` and a failed run's `smokehouse.log` are copied to `$SMOKE_OUT/<run>/` before
  cleanup, on success and failure.

## Matrix

A run is one point of `task → matrix (custom) → node → pm → peers` (peers innermost):

`runs = Π(matrix) × nodes × pm targets × Π(peer choices)`

- `node` accepts numeric specs (`22`, `22.12.3`), `lts` (newest patch of every active LTS line) and
  `latest`; specs resolve to concrete versions and duplicates collapse.
- `pm` targets are `npm` (the Node-bundled npm), `pnpm` and Yarn 4; their versions resolve per Node
  against `engines.node` from registry metadata.
- `peers` maps package names to semver ranges; each range resolves to the highest matching release
  and is pinned in the workspace manifest.
- `matrix` adds your own dimensions as literal strings.

Run labels, workspace names and artifact dirs carry the resolved values
(`v22.20.0 (Jod)`, `pnpm@12.31.0`, `[bundler=vite]`). Syntax and defaults:
[Manifest reference](reference/manifest.md).

## Backends and isolation

Smokehouse has two built-in execution backends: **`host`** and **`container`**.

- **Automatic selection.** Tasks without an explicit backend selection or overrides are implicit:
  once per invocation smokehouse asks the built-in candidates in preference order — `host`, then
  `container` — and uses the first available one for all implicit tasks. Availability is real:
  `host` needs [fnm](https://github.com/Schniz/fnm), `bash` and `tar` on `PATH`; `container` needs
  a usable rootless [Podman](https://podman.io/) or [Docker](https://www.docker.com/) runtime.
  The choice is logged (`backend: host (auto-selected)`). With no usable candidate the run stops
  before any task with per-candidate reasons and install guidance.
- **Explicit selection.** `policy.backend: container` or a task `backend:` selects a backend;
  declaring `backends:` defines or overrides one (`backends.container` replaces the built-in
  container defaults). There is **no fallback**: once a backend is selected, a later failure does
  not switch to the next candidate.
- **Overrides** shallow-replace top-level backend config keys; selecting a different backend at a
  task resets inherited overrides, selecting the same name keeps them.

### Isolation: what a run can actually see

| | `host` | `container` |
| --- | --- | --- |
| Workspace | Fresh temp directory per run | Fresh temp directory, copied into an ephemeral container |
| Filesystem | **Your filesystem.** Examples run as your user and can physically read/write host paths | Own ephemeral filesystem. Sees only the copied example, the per-run `out`/`global`/`home` dirs, cache volumes and explicit `mounts`; `$SMOKE_SRC` is not mounted |
| Network | **Your network.** Fixed ports can collide; one run at a time (`concurrency: 1`) | Own network namespace: fixed ports never collide, runs execute concurrently (`concurrency` > 1) |
| Processes | Your processes and user | Own PID/IPC/UTS namespaces; container removed after the run (`--keep` exports the workdir) |
| Cost | No container runtime needed | Pulls or builds an environment image; needs rootless Podman/Docker |

So: the host backend is convenient but **not isolated** — an example that writes an absolute path,
binds a fixed port or inspects `$HOME` affects the machine running smokehouse. The container
backend isolates everything except what you explicitly mount or declare in `artifacts:`.

Configuration (image vs Containerfile, network, limits, mounts, cache) is in the
[Container backend guide](guides/containers.md); field definitions in
[Manifest reference](reference/manifest.md#backends-and-policy).
