# Philosophy

## The gap smokehouse closes

Your CI tests the repository. Users install the tarball. Those are two different artifacts with
different rules, and nearly every "green CI, broken release" bug lives in the gap between them:

- CI runs the source tree with `node_modules` populated by devDependencies; hoisting makes
  undeclared dependencies look fine.
- Tests usually run through a bundler or test-runner resolver that is more permissive than Node
  (directories, extensionless paths, path aliases); the emitted `dist/` and the `exports` map are
  never exercised from a clean install.
- Whatever Node.js version the runner happens to have is tested, not the versions you claim in
  `engines`.

We hit this while building the demo: `transly@2.0.0` shipped an ESM entry that imported a
dependency's directory subpath — legal in CJS and in bundler/test-runner resolvers, illegal in
native Node ESM. Installing the real tarball into an empty project failed immediately with
`ERR_UNSUPPORTED_DIR_IMPORT`, while `require()` of the same package passed.

## Smoke tests are examples

A task in `smoke.config.yml` is not an abstract unit test of your package's internals. It is a
small, runnable example of using your package the way a consumer will: a command line, a script
that imports the package, a fixture project, an HTML page. You write the scenario a real user
should succeed at, and smokehouse runs it against the exact tarball you are about to publish — in
a clean installation, on every Node.js version you claim to support, in a real browser if the
scenario needs one.

That makes one set of files do three jobs at once:

- **End-to-end verification.** Every example is a real integration test of the shipped artifact:
  install it, import it, start it, open it — the same steps your users take.
- **Self-documenting usage.** The `smoke/` directory becomes a gallery of minimal, working
  examples: how the package is installed, imported (ESM and CJS), configured, called from a CLI,
  embedded in a server, loaded in a browser page.
- **Documentation that cannot rot.** When the package changes and an example stops working,
  smokehouse fails the run — the fix is a working example again. Examples are executed minutes
  before a release ships.

## Defects it catches

Each defect below passes unit tests, typecheck, linters and static packaging checks, and is caught
by a consumer scenario against the installed tarball:

1. **Undeclared runtime dependency hidden by the repo's `node_modules`** — the example runs in a
   fresh workspace where only the example's declared dependencies and the tarball are installed.
2. **Runtime-loaded asset missing from the tarball** (`templates/error.json`, locale files, WASM,
   dynamically imported plugins) — the example exercises the feature against the installed archive.
3. **Tests ran against `src/`, tarball shipped stale or partial `dist/`** — examples resolve the
   package from the installed tarball only, never from the source tree.
4. **Runtime API newer than the claimed Node support** (e.g. `Promise.withResolvers` while `engines`
   claims Node 20+) — `node: lts` runs the example under every active LTS line.
5. **CLI/bin works from the repo entry but not from the installed package** — the example installs
   the tarball and invokes the command from a fresh consumer workspace.
6. **Dual-package runtime breakage on the `require()` path** — separate ESM and CJS example scripts
   run under the real Node binary.
7. **Peer-range incompatibility at runtime** — `peers:` runs the example once per resolved peer
   version with that version pinned; the mismatched run fails.
8. **Reliance on npm hoisting / flat `node_modules`** — a `pm:` target with [pnpm](https://pnpm.io/)
   or Yarn 4 strict `node_modules` fails on the undeclared import.
9. **Package that only works when install scripts run** — a `pm` target with `ignoreScripts: true`
   fails at runtime when a `postinstall`/`prepare` step is required.

How to declare each scenario is in the [npm packages guide](guides/npm-packages.md). Known blind
spots today: smokehouse does not inspect transitive `engines` drift before installs, does not run
examples on other platforms, and does not automatically detect Node-only code reaching the browser
— write a browser example ([Browser tests](guides/browser-tests.md)) to catch that class yourself.

## What smokehouse is not

- **Not a test framework.** Tests are ordinary commands, fixture projects and HTML pages; there is
  no test API to learn and nothing is injected into your code.
- **Not a replacement for your existing stages.** Keep unit tests, typecheck, linters,
  [publint](https://publint.dev/) and [arethetypeswrong](https://github.com/arethetypeswrong/arethetypeswrong.github.io).
  They check the repository and metadata; smokehouse executes the packed artifact. Run it **after**
  them, before `npm publish`.
- **Not a CI system or container orchestrator.** It is one step inside your CI. Services (databases,
  queues) belong to real compose; background processes belong to the example's own scripts.
- **No task types, page contract or services DSL.** Everything about how to build, test, serve and
  drive a browser lives in the example; the manifest only says where the example is, what to patch,
  what to run and what output to keep.

## Compared to other options

| Approach | What it checks | What it misses / costs |
| --- | --- | --- |
| Run scripts manually in your repo | your source tree | the packed artifact: missing `files`, broken `exports`/`bin`, install-time issues |
| Your CI test suite | your repo, its devDependencies, your test runner's resolver | the packed artifact: `files`, `exports`/`bin`, undeclared dependencies, other Node.js versions |
| Hand-written Makefile / shell script | whatever you remembered to script | isolation, matrix, browser provisioning, caches, reporting — re-built per repository, tied to the host toolchain |
| `npm publish` a prerelease and install it | the real tarball | registry gets a version you must unpublish; needs auth; slow round-trip |
| `npm link` / workspaces / `file:` to the source dir | source directory | not the tarball; layout and `files` filtering are not applied |
| `publint`, `arethetypeswrong` | static packaging/type metadata | no runtime: nothing is installed, imported or executed (can still be run as a `run:` task) |
| Local registry (e.g. [Verdaccio](https://verdaccio.org/)) | the real tarball | extra daemon and config to maintain; smokehouse installs local tarballs directly |
| **smokehouse** | the packed tarball installed in a fresh consumer, across Node/pm/peer/matrix/backend combinations | needs Node.js 22+ (`fnm` for the host backend) or its Docker image; container backend needs rootless Podman/Docker |

"You can approximate this with [Docker](https://www.docker.com/) and [GNU Make](https://www.gnu.org/software/make/)":
true, nothing here is impossible by hand. The difference is *where in the pipeline it runs and
what it can see*, and that you keep a release harness instead of maintaining one. See the
[Docker guide](guides/docker.md) for the prebuilt images that make the environment reproducible.
