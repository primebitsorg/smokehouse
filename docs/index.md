# Smokehouse

`smokehouse` verifies the **packed tarball** you are about to publish to npm — the exact artifact
`npm publish` uploads — by installing it into a fresh consumer project and running the examples
you declared in `smoke.config.yml`, once per Node.js version, package manager, peer range,
custom matrix value or backend you configure. The exit code is `0` only when every run passed.

## Why

- **Your CI tests the repository; users install the tarball.** A missing file in `files`, a wrong
  `exports` condition, a broken `bin`, an undeclared dependency, a runtime API newer than `engines`
  or a broken CJS entry all survive a green repo pipeline.
- **Smoke tests are examples.** Every task is a small runnable scenario of using your package, so
  the suite verifies the shipped artifact and doubles as usage documentation that cannot rot.
- **Every run is clean and disposable.** Fresh workspace per run, the exact tarball injected, no
  state leaking between runs or Node versions.

Full rationale, the defects it catches and how it compares with alternatives: [Philosophy](philosophy.md).
The mental model (stub packages, runs, matrix, backends, isolation): [Concepts](concepts.md).

## Quick start

```sh
npm install -g smokehouse
smokehouse init
npm pack
smokehouse
```

`smokehouse init` writes a starter `smoke.config.yml`; `npm pack` builds the tarball the manifest
points at; `smokehouse` runs every task once per configured combination. Step-by-step with a first
example: [Getting started](getting-started.md).

Requirements: Node.js 22.12+ with [fnm](https://github.com/Schniz/fnm), `bash` and `tar` on `PATH`
for the host backend, or a usable rootless [Podman](https://podman.io/) / [Docker](https://www.docker.com/)
runtime for the container backend — or run the prebuilt Docker image ([Docker guide](guides/docker.md)).

## What you get

- **Package artifacts as first-class input** — declare `.tgz` files, local dependencies or globally
  installed bins, with per-task overrides: [npm packages guide](guides/npm-packages.md).
- **Matrix** — Node.js versions (`lts`, `latest`, numeric), package managers ([npm](https://www.npmjs.com/),
  [pnpm](https://pnpm.io/), Yarn 4), peer dependency ranges and your own `matrix:` dimensions:
  [npm packages guide](guides/npm-packages.md), fields in [Manifest reference](reference/manifest.md).
- **Assertions** — `expect:` on task and step output streams and exit codes: [Expect reference](reference/expect.md).
- **Environment** — env files, literals, CLI overrides and `${{ env.* }}` / `${{ vars.* }}` /
  `${{ matrix.* }}` templates: [Environment reference](reference/environment.md).
- **Two execution backends** — `host` and `container`, with automatic selection and different
  isolation guarantees: [Concepts](concepts.md#backends-and-isolation), configuration in
  [Container backend guide](guides/containers.md).
- **Docker** — prebuilt CLI and worker images, volumes and tags: [Docker guide](guides/docker.md).
- **Browser and HTTP examples** — Playwright against a real build, servers with separate clients:
  [Browser tests](guides/browser-tests.md), [HTTP servers](guides/http-servers.md).
- **Editor support** — generated JSON Schema for `smoke.config.yml`: [Editor schema](guides/editor-schema.md).
- **Programmatic API** — typed ESM/CJS entry point (`runSmokehouse`): [API reference](reference/api.md).

## Documentation map

| Section                               | What you find                                                                               |
| ------------------------------------- | ------------------------------------------------------------------------------------------- |
| [Philosophy](philosophy.md)           | Why smokehouse exists, defects it catches, what it is not, alternatives                     |
| [Concepts](concepts.md)               | Stub packages, examples, tasks/runs/workspaces, matrix, backends and isolation              |
| [Getting started](getting-started.md) | Install, first manifest, first example, first run, reading output                           |
| [Guides](guides/npm-packages.md)      | Task how-tos: npm packages, containers, Docker, HTTP servers, browsers, CI, editor schema   |
| [Reference](reference/manifest.md)    | Manifest fields, expect grammar, environment, CLI, programmatic API                         |
| [Help](help.md)                       | FAQ, troubleshooting, limitations                                                           |
| [Contributing](contributing/index.md) | Repo setup, architecture internals, module map, testing and examples rules, release process |
