# Architecture

This section explains how the runner is implemented and why. User-visible semantics — what fields
mean, how runs expand, what a backend is — live in [Concepts](../../concepts.md) and the
[Manifest reference](../../reference/manifest.md); these pages link there instead of restating them.

## Thesis

`smokehouse` is a pre-publish gate for npm packages. It verifies the **packed tarball** — the exact
artifact `npm publish` uploads — by substituting it for the package's dependency inside standalone
example projects, then running those projects' own commands in a clean room on a Node.js version
matrix.

The whole runner reduces to: **copy an example, patch its dependencies with the given tarballs,
install, run the example's commands, collect declared artifacts, clean up.**

Consequences:

- An example is an ordinary, self-contained project: `npm install && npm run build && npm test`
  works in its directory without smokehouse. Everything about *how* to build/test/serve/drive a
  browser lives in the example.
- The manifest only says **where** the example is, **what to patch**, **what to run** and **what
  output to keep**. There are no task types, no page/browser contract, no injected globals, no
  manifest DSL for processes or services.
- Smokehouse is not a test framework, a CI system or a container orchestrator. Container services
  (databases, queues) are out of scope: background processes belong to the example's own scripts.

## Invariants

- The source root (`--src`) is only read, never written; the run temp directory is the only scratch
  location and is deleted after the run unless `--keep`.
- Stub tarballs are materialized into `<runDir>/stubs` (`file:` refs never point at `--src`); they
  are injected only into the copied example, never into `/src`.
- Every spawned process gets the full ambient env plus overrides; never a partial env.
- Every run starts from an empty run temp directory; no state leaks between runs or Node versions.
- Run order and summary order are deterministic (declaration order); one failed run never stops the
  others, including under per-backend concurrency.
- Effective backend selection and overrides are validated at load; overrides shallow-replace
  top-level keys and a backend switch resets inherited overrides.
- Backend provenance is recorded for every executed run; implicit auto-selection logs a single
  `backend: <name> (auto-selected)` line.
- Artifacts are collected before cleanup and never affect the run result. Everything copied into
  `$SMOKE_OUT` is normalized so the host user can always delete it (chowned when smokehouse runs
  with privileges, otherwise world-writable directories under rootless Podman).
- Unknown manifest keys are rejected; a typo fails loudly instead of producing a false green.

## Pages

- [Run lifecycle](run-lifecycle.md) — phases, per-run steps, workspace layout, environment and
  process contract, failure transcripts.
- [Config and matrix pipeline](config-and-matrix.md) — discovery, loading, validation, variable
  resolution, Node/pm/peer/matrix resolution, schema generation.
- [Backends and containers](backends-and-containers.md) — effective backend policy, auto-selection,
  scheduling, the host backend and the container backend internals.
- [Packaging and API](packaging-and-api.md) — `runSmokehouse`, the curated export surface, tsdown
  bundles, the reaper entry, trust boundary.
- [Module map](../module-map.md) — `src/` directories and each module's responsibility.
