# Contributing

This tree documents how smokehouse itself is built — it is the last section of the published docs
site. User documentation lives one level up in `docs/`. Agent-facing process rules live in
`.clinerules/`.

## Where knowledge belongs

- **User-visible behavior and semantics** (manifest fields, CLI flags, env precedence, expect
  grammar) live in the user docs — [Manifest](../reference/manifest.md),
  [CLI](../reference/cli.md), [Environment](../reference/environment.md),
  [Expect](../reference/expect.md), [Concepts](../concepts.md).
- **Why the implementation is shaped this way** (resolution order, invariants, lifecycle,
  container internals, packaging) belongs here. Contributing pages link to `../reference/*` instead
  of restating field lists, flags or precedence tables.
- **Repo workflow** (setup, unit/self-tests, examples rules, release process) is in this folder.
- **Agent process rules** (tooling prohibitions, communication, memory maintenance) are in
  `.clinerules/`.

## Setup

Prerequisites: Node.js 22.12+ (the CLI runtime), npm, and Docker — every example and self-test runs
in the compose stack, never on the host. `tsdown` (the bundler) is a devDependency and wants a
build-time Node of `^22.18 || ^24.11 || >=26`.

```sh
npm ci
npm run typecheck    # tsc --noEmit
npm test             # vitest run (unit tests, memfs, no real spawns)
npm run build        # tsdown bundles dist/
npm run schema       # regenerate smokehouse.schema.json
```

`make` targets (shell orchestration lives in `scripts/run-configs.sh`; the Makefile is a thin
menu):

| Target                       | What it runs                                                                                              |
| ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| `make deps`                  | Download example tarballs into `examples/artifacts/` (gitignored)                                         |
| `make pack`                  | Build and pack the smokehouse tarball into `examples/artifacts/smokehouse.tgz`                            |
| `make test`                  | Unit tests                                                                                                |
| `make build`                 | Build the compose images (`smoke`, `nested`, `worker`)                                                    |
| `make cli-test`              | CLI self-test (`examples/e2e/cli/cli.yml`) in the `unprivileged` service                                  |
| `make e2e`                   | User-facing showcase (`examples/smoke.config.yml`) in the `smoke` service                                 |
| `make e2e-features`          | Every `examples/e2e/features/*.yml` (single: `make e2e-config CONFIG=...`)                                |
| `make e2e-container-backend` | Every `examples/e2e/container-backend/*.yml` in `nested` (single: `make e2e-container-config CONFIG=...`) |
| `make clean`                 | Remove `examples/artifacts`, `dist`, `node_modules`, `out`                                                |

`.env.dev` (gitignored, `KEY=value` lines) and `make <target> LOG=verbose` forward `SMOKE_LOG`
into the compose services so you can pick quiet/compact/verbose logs without editing manifests.
Host-side steps are limited to container lifecycle (`deps`, `pack`, `build`, `ci-images`,
`save`/`load`); never mount the Docker socket into a smokehouse container.

## Docs site

The docs (including this contributing section) are rendered with [Docusaurus](https://docusaurus.io/)
from the `packages/site` workspace; the sidebar reading order lives in `packages/site/sidebars.js`.
Run it from the repo root:

```sh
npm install                              # installs the workspace dependencies too
npm run start --workspace packages/site  # dev server
npm run build --workspace packages/site  # static build into packages/site/build
```

The site reports anonymous pageviews, engagement, session scoring and link clicks to a self-hosted
[Plausible](https://plausible.io/) instance through
[`plausible-client`](https://github.com/vitonsky/plausible-client), the same client the
[Linguist](https://github.com/translate-tools/linguist) docs site uses.
`packages/site/src/theme/Root.tsx` swizzles `@theme/Root` to wrap the app in the provider, the
analytics domain is derived from `url` in `docusaurus.config.js` (so a URL change cannot leave
analytics pointing at the old hostname), and the receiving instance is a constant in that `Root.tsx`.
The site must be registered under that domain in the Plausible instance — events for an unknown
domain are rejected server-side and nothing shows up anywhere.

Events from `localhost` are dropped, so `npm run start` stays silent by design (a `console.warn`
says so); that is not a broken integration. Nothing is emitted into the static HTML either — the
provider sends events from the client bundle after hydration, so `grep` the build rather than the
markup:

```sh
npm run build --workspace packages/site
grep -rl uxt.vitonsky.net packages/site/build/assets/js   # the analytics bundle shipped
npm run serve --workspace packages/site -- --port 3000    # then open http://127.0.0.1:3000
```

`127.0.0.1` is not `localhost`, so the same build reports from there and DevTools → Network shows
`POST https://uxt.vitonsky.net/api/event` with `pageview` on load and on every SPA navigation.

Publishing: `.github/workflows/docs.yml` builds the site and deploys it to GitHub Pages on pushes
to `main` that touch `docs/`, `packages/site/` or the workflow. The site is served at
[smokehouse.js.org](https://smokehouse.js.org) — a [js.org](https://js.org/) subdomain whose DNS
points at this repository's Pages site. Two repository-level settings are manual and cannot live in
the workflow: Pages must use **Source: GitHub Actions**, and the custom domain `smokehouse.js.org`
must be set under **Settings → Pages** (GitHub ignores a `CNAME` file when a site is deployed
through a workflow; the committed `packages/site/static/CNAME` documents the intent and keeps a
branch-based fallback working). The subdomain is claimed by a pull request to
[js-org/js.org](https://github.com/js-org/js.org) adding `"smokehouse":
"primebitsorg.github.io/smokehouse"` to `cnames_active.js`.

## Repo orientation

| Path                                            | What lives there                                                                          |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `src/`                                          | TypeScript sources, tests beside their modules ([module map](module-map.md)), Dockerfiles |
| `examples/smoke/` + `examples/smoke.config.yml` | User-facing showcase projects                                                             |
| `examples/e2e/`                                 | Runner self-tests (one feature per manifest; `cli/`, `features/`, `container-backend/`)   |
| `scripts/run-configs.sh`                        | Compose orchestration for config loops                                                    |
| `compose.yml`                                   | `smoke`, `unprivileged`, `nested` services and the build-only `worker` image              |
| `.github/workflows/`                            | Reusable CI, PR previews, release gate/publish, manual smoke                              |
| `smokehouse.schema.json`                        | Generated manifest schema (committed for the `main` raw URL)                              |

Next: [architecture](architecture/index.md), [module map](module-map.md), [testing](testing.md),
[release](release.md).
