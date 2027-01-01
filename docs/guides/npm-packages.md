# Testing npm packages

Smokehouse exists to test npm package artifacts. This guide shows how to hand it your tarball,
how installation behaves, and how to expand a task over Node versions, package managers, peer
ranges and your own dimensions. Field syntax: [Manifest reference](../reference/manifest.md).

## Give smokehouse the tarball

`npm pack` builds the archive; point `packages:` at the file path (relative to the source root):

```yaml
packages:                            # global stubs: installed into every task
  - smoke/artifacts/my-lib-1.2.3.tgz # local dependency (default)
  - file: smoke/artifacts/my-cli-1.0.0.tgz
    install: global                  # bin on PATH; package not importable

tasks:
  - name: next
    packages:                        # task entries replace global entries by package name
      - smoke/artifacts/my-lib-1.3.0-beta.1.tgz
```

- The package identity (`name`, `version`) is read from `package/package.json` inside the tarball,
  so the filename does not matter.
- **Local install** adds `dependencies[<name>]` and the selected manager's override field
  (`overrides` for npm, `pnpm.overrides` for [pnpm](https://pnpm.io/), `resolutions` for Yarn) to
  the copied example's `package.json`, pointing at a materialized copy of your tarball. If the
  example has no `package.json`, a minimal one is generated. A fixture lockfile never shadows the
  stub.
- **Global install** runs `npm install -g` into a per-run prefix; the package's `bin` lands on
  `PATH`, the package is not importable from the example.
- Global `packages:` apply to every task; task entries replace entries with the same package name.
  Duplicate package names inside one list are a config error.

## When it pays off

| Scenario | What to declare | Why repo CI misses it |
| --- | --- | --- |
| CLI package | `install: global` stub + `run: [my-cli --version]` | `bin` works from the repo entry, crashes from the installed package ([defects 5](../philosophy.md#defects-it-catches)) |
| Dual ESM/CJS package | two scripts: `node esm.mjs`, `node cjs.cjs` | the `require()` path is never exercised under plain Node ([defect 6](../philosophy.md#defects-it-catches)) |
| TypeScript consumers | example with `tsc --noEmit` + `tsx script.ts` (see [typescript example](https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/ts)) | declarations resolve against your source/workspace, not the installed package |
| Peer-range claim | `peers: { react: ["^18", "^19"] }` | npm only warns; consumers on the wrong peer crash at runtime ([defect 7](../philosophy.md#defects-it-catches)) |
| Strict `node_modules` | `pm:` listing npm, pnpm and Yarn | npm hoisting hides undeclared dependencies ([defect 8](../philosophy.md#defects-it-catches)) |
| Hardened installs | `{ name: pnpm, ignoreScripts: true }` | your repo installs with scripts enabled; hardened environments do not ([defect 9](../philosophy.md#defects-it-catches)) |
| Node support claims | `node: lts` (or an explicit list) | only the runner's Node version is tested ([defect 4](../philosophy.md#defects-it-catches)) |
| Runtime-loaded assets | an example that reads the file or imports a plugin | missing from `files`; static checks see only literal paths ([defect 2](../philosophy.md#defects-it-catches)) |
| Package + CLI, or several packages | multiple `packages:` entries + per-task overrides | cross-package installs are never exercised together |

## Node versions

```yaml
node:              # default: [22]
  - lts
  - 22
```

- Numeric specs (`22`, `22.12`, `22.12.3`, optional leading `v`) resolve to the newest matching
  patch; `lts` expands to the newest patch of every active LTS line; `latest` is the single newest
  release. Specs resolve before any run and duplicates collapse.
- Per-task `node:` replaces the global list.
- Runs, labels and artifact dirs use the resolved version and codename — `v22.20.0 (Jod)`.

## Package managers

```yaml
pm: # default: [npm]
  - npm
  - name: pnpm                     # newest 12.x compatible with each Node
    version: "12"
  - name: yarn                     # omitted/`latest` version → newest compatible per Node
    label: yarn-latest
  - name: pnpm
    label: pnpm-13
    version: "13.0.0"
    onIncompatible: skip
```

- `npm` is the npm bundled with each Node (its version comes from Node metadata; setting `version`
  is a config error). `yarn` is Yarn 4 (Berry); Yarn Classic is not supported.
- pnpm/Yarn versions accept `latest` (default), an exact version, a partial version or a range and
  resolve **per Node** against the release's `engines.node` from registry metadata; the highest
  compatible release wins.
- No compatible release: `onIncompatible: error` (default) fails before installs;
  `onIncompatible: skip` records a `SKIP` outcome (reported in the summary, does not affect the
  exit code).
- `args` is appended to the manager's workspace install; `ignoreScripts: true` disables lifecycle
  scripts for the workspace install and for npm global stub installs. `install: global` stubs
  always use npm.
- Per-task `pm:` replaces the global list.

## Peer dependencies

```yaml
peers:
  react:
    - "^18"
    - "^19"
  react-dom:
    - "^18"
    - "^19"
```

- Each range resolves to the highest matching stable release from the registry once per invocation;
  no match fails before any install.
- Combinations are the Cartesian product of the entries in declaration order (duplicates that
  resolve to the same versions collapse). Peer combinations are innermost:
  `runs = nodes × pm targets × Π(peer choices)`.
- Pins are injected into the copied workspace manifest: `dependencies[<peer>] = <exact version>`
  plus the selected manager's override field. `install: global` is unaffected by `peers`.
- Run labels append `· react@19.1.0`, workspace/artifact dirs get `-<peerSlug>`, and `SMOKE_PEERS`
  lists the resolved versions. Correlated pairs (e.g. react + react-dom) belong in one task;
  independent choices in separate tasks.

## Custom matrix dimensions

```yaml
matrix: # default: {}
  bundler:
    - vite
    - esbuild

tasks:
  - name: bundle
    matrix:              # per-task value replaces the global map; `{}` clears it
      bundler:
        - esbuild
    run:
      - "npx ${{ matrix.bundler }} build"
```

- Values are literal strings; duplicate values in one list are rejected.
- `${{ matrix.<name> }}` works in `scripts`/`run` steps, `expect` matchers and `env:` literals; the
  value is also exported as `SMOKE_MATRIX_<name>`. Template rules:
  [Environment reference](../reference/environment.md#template-namespaces).
- Expansion order is `task → matrix → node → pm → peers`: `runs = Π(matrix) × nodes × pm targets ×
  Π(peer choices)`. Labels insert `[bundler=vite]`; workspace/artifact dirs append `-<matrixSlug>`.

## Complete field semantics

Defaults, validation rules and the remaining keys (`copy`, `envFile`, `env`, `backends`, `policy`,
`log`, `timeoutMs`, `artifacts`) live in the [Manifest reference](../reference/manifest.md).

Working examples of every package type live in `examples/smoke/`:
[cli](https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/cli) (globally installed bin),
[modules](https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/modules) (ESM + CJS),
[typescript](https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/typescript)
(`tsc --noEmit` + `tsx`), [express](https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/express)
([HTTP servers](http-servers.md)), and
[react](https://github.com/primebitsorg/smokehouse/tree/main/examples/smoke/react)
([Browser tests](browser-tests.md)).
