[![npm version](https://img.shields.io/npm/v/smokehouse)](https://www.npmjs.com/package/smokehouse)
[![docs](https://img.shields.io/badge/docs-smokehouse.primebits.org-blue)](https://smokehouse.primebits.org)
[![license](https://img.shields.io/github/license/primebitsorg/smokehouse)](https://github.com/primebitsorg/smokehouse/blob/main/LICENSE)

# smokehouse

Clean-room smoke tests for npm packages before publish.

`smokehouse` installs your **packed tarball** — the exact file `npm publish` uploads — into a
fresh consumer project, runs the examples you declared in `smoke.config.yml`, and fails unless
every example passes on every Node.js version, package manager, peer range and matrix
combination you configured.

```sh
npm install --save-dev smokehouse   # or install globally: npm install -g smokehouse
npx smokehouse init                 # starter smoke.config.yml + pinned editor schema
npm pack                            # build the tarball you are about to publish
npx smokehouse                      # install it into fresh workspaces and run your examples
```

## The problem

Your CI tests the repository; users install the tarball. In that gap live the classic "green CI,
broken release" bugs: a file missing from `files`, a wrong `exports` condition, a `bin` that
breaks after install, an undeclared dependency hidden by hoisting, a runtime API newer than
`engines`, a `require()` path that only fails under plain Node.

Smokehouse is the last gate before `npm publish`. Keep your tests, typecheck, linters,
[publint](https://publint.dev/) and [arethetypeswrong](https://github.com/arethetypeswrong/arethetypeswrong.github.io)
— then run smokehouse on the exact bytes your users will get.
[Why smokehouse exists](https://github.com/primebitsorg/smokehouse/blob/main/docs/philosophy.md) ·
[Defects it catches](https://github.com/primebitsorg/smokehouse/blob/main/docs/philosophy.md#defects-it-catches)

## Usage

```yaml
# yaml-language-server: $schema=https://unpkg.com/smokehouse/smokehouse.schema.json

node:
  - lts # every active LTS line
  - 22

packages:
  - smoke/artifacts/my-lib-1.2.3.tgz # your npm pack output, installed as a dependency

tasks:
  - name: modules
    dir: smoke/project # ordinary npm project, copied into a fresh workspace
    scripts:
      - esm
      - cjs
    run:
      - command: my-cli --version
        expect:
          contains: "1.2.3"
    artifacts:
      - test-results # copied out on success and failure
```

The schema directive at the top gives editors validation and autocomplete: open the link to see
the full manifest schema. Pin the version in the URL (`smokehouse@<version>`) if you prefer.

Every run gets its own workspace with your tarball installed (as a dependency or, for CLIs,
`install: global`), your scripts and commands executed in order, declared artifacts copied out,
and the workspace deleted afterwards. Model and terminology:
[Concepts](https://github.com/primebitsorg/smokehouse/blob/main/docs/concepts.md).

## Why smokehouse

- **Tests the artifact, not the repo.** Everything resolves from the installed tarball in a
  fresh `node_modules`; your source tree is read-only.
- **Smoke tests are examples.** Every task is a small runnable consumer scenario — a CLI
  invocation, an import, a server, a browser page — so the suite verifies the shipped artifact
  and doubles as usage documentation that cannot rot.
- **Ephemeral clean room per run.** Fresh workspace per run, fresh install, removed afterwards;
  no state leaks between runs or Node versions (`--keep` opts in to inspecting one).
- **Real matrix, one invocation.** Node versions (`lts` expands to every active LTS line),
  [npm](https://www.npmjs.com/) / [pnpm](https://pnpm.io/) / Yarn 4, peer dependency ranges and
  your own `matrix:` dimensions, with one summary and one exit code.
- **Two backends, auto-selected.** `host` needs only
  [fnm](https://github.com/Schniz/fnm) and runs examples as your user — a fresh directory, but
  your filesystem and network, so it is not isolated and runs serially. `container` runs each
  task in its own ephemeral rootless [Podman](https://podman.io/) or
  [Docker](https://www.docker.com/) container with isolated filesystem, network and processes,
  in parallel, seeing only explicit mounts.
  [Backends and isolation](https://github.com/primebitsorg/smokehouse/blob/main/docs/concepts.md#backends-and-isolation)
- **No test framework API.** Examples are ordinary projects, scripts, servers and
  [Playwright](https://playwright.dev/) tests; nothing is injected into your code.

Compared with CI suites, Makefiles, `npm link`, `publint` or a local registry:
[Philosophy → Compared to other options](https://github.com/primebitsorg/smokehouse/blob/main/docs/philosophy.md#compared-to-other-options).

## Documentation

Read the docs at **[smokehouse.primebits.org](https://smokehouse.primebits.org)**, or in the repository:

- [Getting started](https://github.com/primebitsorg/smokehouse/blob/main/docs/getting-started.md) — install, first example, first run
- [Philosophy](https://github.com/primebitsorg/smokehouse/blob/main/docs/philosophy.md) — why it exists, defects it catches, non-goals
- [Concepts](https://github.com/primebitsorg/smokehouse/blob/main/docs/concepts.md) — stub packages, runs, workspaces, matrix, backends and isolation
- [Testing npm packages](https://github.com/primebitsorg/smokehouse/blob/main/docs/guides/npm-packages.md) — tarball declarations, local vs global install, per-task overrides, node/pm/peers/matrix, when each scenario pays off
- [Container backend](https://github.com/primebitsorg/smokehouse/blob/main/docs/guides/containers.md) · [Docker](https://github.com/primebitsorg/smokehouse/blob/main/docs/guides/docker.md) · [HTTP servers](https://github.com/primebitsorg/smokehouse/blob/main/docs/guides/http-servers.md) · [Browser tests](https://github.com/primebitsorg/smokehouse/blob/main/docs/guides/browser-tests.md) · [CI](https://github.com/primebitsorg/smokehouse/blob/main/docs/guides/ci.md) · [Editor schema](https://github.com/primebitsorg/smokehouse/blob/main/docs/guides/editor-schema.md)
- [Reference](https://github.com/primebitsorg/smokehouse/blob/main/docs/reference/manifest.md) — manifest fields, `expect`, environment, CLI, programmatic API
- [Help](https://github.com/primebitsorg/smokehouse/blob/main/docs/help.md) — FAQ, troubleshooting, limitations

## Examples in this repository

`examples/` is a working gallery: every project is an ordinary npm project that consumes its stub
tarball the way a consumer would, and every manifest shows which fields declare the scenario.

- Showcase — [examples/smoke.config.yml](https://github.com/primebitsorg/smokehouse/blob/main/examples/smoke.config.yml):
  - [cli](https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/cli) — a globally installed CLI ([Prettier](https://prettier.io/))
  - [modules](https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/modules) — ESM and CommonJS entry points of one package
  - [typescript](https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/typescript) — `tsc --noEmit` plus a `tsx` program
  - [express](https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/express) — a real server plus a separate `fetch` client
  - [react](https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/react) — a [React](https://react.dev/) + [Vite](https://vite.dev/) production build tested in Chromium by [Playwright](https://playwright.dev/)
- Runner self-tests — [examples/e2e/](https://github.com/primebitsorg/smokehouse/blob/main/examples/e2e): one manifest per feature (CLI, `expect`, matrix, peers, backends, container features). Everything runs inside Docker: `make deps e2e` (see [Contributing](https://github.com/primebitsorg/smokehouse/blob/main/docs/contributing/index.md)).

## Requirements

- Node.js 22.12+ for the CLI. Host backend: [fnm](https://github.com/Schniz/fnm), `bash`, `tar` on `PATH`.
- Container backend: a usable rootless [Podman](https://podman.io/) or [Docker](https://www.docker.com/) runtime (Linux containers only).
- Or skip both and run the prebuilt image: [Docker guide](https://github.com/primebitsorg/smokehouse/blob/main/docs/guides/docker.md).

## License

Apache-2.0 — see [LICENSE](https://github.com/primebitsorg/smokehouse/blob/main/LICENSE).

[![](https://primebits.org/badges/built-by.svg)](https://primebits.org)

[![release gate](https://img.shields.io/github/actions/workflow/status/primebitsorg/smokehouse/release-image.yml?branch=main&label=release%20gate)](https://github.com/primebitsorg/smokehouse/actions/workflows/release-image.yml)
