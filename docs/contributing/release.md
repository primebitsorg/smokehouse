# Release

## Versioning and npm

Releases are driven by the `package.json` version on `main`. Bump `version`, then `npm run release`
(requires `npm login` and Docker on the machine): it runs `typecheck`, unit tests, `build`,
`make cli-test` and `npm publish`. `prepack` rebuilds `dist/` and regenerates
`smokehouse.schema.json`, so the published tarball always matches the CLI. The release gate in CI
covers the full smoke suite (see below); `npm run release` itself does not run `make e2e`.

`files` in `package.json` is `dist`, `smokehouse.schema.json`, `LICENSE`, `README.md` — docs are not
shipped in the npm tarball.

## Images and tags

Two Docker images publish to GitHub Container Registry: the CLI
(`ghcr.io/primebitsorg/smokehouse`, built from `src/Dockerfile` from the packed tarball) and the
worker (`ghcr.io/primebitsorg/smokehouse-worker`, built from `src/Dockerfile.worker`). Tag scheme
(both images): `latest` = newest stable release only; `X.Y.Z` immutable plus moving `X.Y` / `X`;
`dev` = newest published image of any kind including PR previews (do not pin); PR previews
`pr-<number>` and `pr-<number>-<sha>`.

Both GHCR packages must stay **public**. That is an organization package setting, not something the
workflow can change (`GITHUB_TOKEN` has no package-admin rights on org packages). Two jobs guard the
user path:

- `verify` — a fresh runner does an anonymous `docker pull` of `latest` and the version tag for both
  images.
- `end-user` — on a clean runner without `fnm`, installs the packed CLI globally, then runs
  `smokehouse init` and `smokehouse` in a temp project (default paths, auto-selected container
  backend, public worker image, artifacts under `<project>/.smokehouse/out`).

The GitHub release job depends on both.

## Workflows

- `.github/workflows/ci.yml` — reusable `workflow_call` single `test` job (`inputs.smoke` toggles the
  slow container-backend suite, default off; `inputs.ref` checks out an optional ref): npm ci +
  typecheck + vitest, `docker/build-push-action` steps (`load: true`, CLI always, worker only when
  `smoke` is true) with `type=gha` cache scopes `cli`/`worker`, then `make cli-test`, `make e2e`,
  `make e2e-features` and, when `smoke` is true, `make e2e-container-backend` with
  `SKIP_IMAGE_BUILD=1`. Never use raw `docker buildx --cache-from/--cache-to type=gha` from a `run:`
  step — GitHub does not expose the cache URL/token there and the cache is silently unused.
- `pr-preview.yml` — fast suite (smoke off) and PR preview image tags.
- `release-image.yml` — passes `smoke: true` as the release gate, publishes images, verifies public
  pulls, runs the end-user smoke, then creates the GitHub release.
- `smoke.yml` — manual `workflow_dispatch` (optional `ref`) that runs the full smoke gate against any
  branch, tag, SHA or PR head (`ref=refs/pull/<n>/head`) and publishes nothing.
- `docs.yml` — builds the Docusaurus site (`packages/site`) and deploys it to GitHub Pages
  ([smokehouse.primebits.org](https://smokehouse.primebits.org)) on pushes to `main`; see
  [Contributing → Docs site](index.md#docs-site) for the manual repository settings it needs.

## Schema

`npm run schema` runs `tsx scripts/write-schema.ts`, which imports `renderConfigSchema` directly and
writes `smokehouse.schema.json` at the repo root (served by the `main` raw URL; version identity is
the URL it is served from). `prepack` regenerates it on every pack/publish — there is no drift check.

## Roadmap

Deferred ideas and open gaps are tracked in GitHub issues
([primebitsorg/smokehouse/issues](https://github.com/primebitsorg/smokehouse/issues)); the old
`ROADMAP.md` PoC list was obsolete (pnpm support, parallel runs and several others have shipped)
and was removed. Out of scope by design: task types, a page/browser contract, a services/process
DSL, container orchestration, Windows containers.
