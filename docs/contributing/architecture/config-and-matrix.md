# Config and matrix pipeline

How a manifest becomes concrete runs. Field meanings and defaults live in the
[Manifest reference](../../reference/manifest.md); env precedence and template semantics live in the
[Environment reference](../../reference/environment.md).

## Discovery and loading

- Without `--config`, `configloader.ts` probes `smoke.config.mts → .ts → .cts → .mjs → .js → .cjs →
  .yml → .json` in `--src` (first existing wins; other matches reported as ignored; none found lists
  the searched names in order). The compound basename never collides with the `smokehouse` package
  specifier under a `tsconfig` `baseUrl`.
- `--config <path>` skips discovery; the extension selects the loader (`.yaml` is rejected with the
  supported list). YAML uses the `yaml` parser, JSON is strict `JSON.parse`.
- JS/TS modules load through a lazily imported [jiti](https://github.com/unjs/jiti) loader
  (`tsconfigPaths`, `alias: { smokehouse: <running package entry> }`, `fsCache: false`) so configs
  work from read-only mounts, global/Docker installs and `npx` without a local devDependency and can
  import local helpers. The default export is an object or a sync/async factory `(env) => config`
  called once with the process env. Errors are labelled with the config file path.
- `defineConfig` is a typing-only identity helper; `SmokeConfigInput`/`SmokeConfigFactory` derive
  from `configSchema`; `ConfigModuleLoader` on facade options is the unit-test seam.
- JS/TS configs execute arbitrary project code inside the CLI process (same trust boundary as YAML
  in a trusted source directory).

## Validation and normalization

- `validateConfig` pre-validates env names and normalizes `expect` trees before zod so targeted
  `ConfigError`s survive with the config path prefix (`<config> is invalid:`). Zod issue paths render
  as `tasks[0].run[1]`.
- The schema is strict (unknown keys rejected); `suggest.ts` offers nearest-name suggestions for
  mistyped keys (edit distance, case-insensitive). Structural mistakes add rewrite hints (wrap
  multiple assertion keys in `all`, move `stream` to an output leaf, attach `exitCode` to a step).
- Regex-expressible manifest rules (relative paths without `..`, env variable names, copy globs) are
  zod regex checks so editors and runtime agree. Rules needing resolved context (semver ranges,
  templates, unique task names, backend references/policy, container path idioms) stay runtime
  checks.
- Structural template checks run at load: slot namespaces, tag syntax, task matrix names referenced
  in steps and task `env:`, rejection of template tags in `matrix:` values.

## Variables and templates

- `src/variables.ts` loads env sources (`envFile`, `--env-files`, auto `.env`, ambient env,
  `--env`) and resolves precedence into per-task `vars`/`env`. Structural checks happen at
  `loadConfig`; `resolveConfigVariables` (after files are read) resolves literal templates and
  validates every `env`/`vars`/`matrix` name, reporting task/field paths and cross-namespace hints.
- `src/template.ts` wraps [mustache](https://github.com/janl/mustache.js) with custom delimiters
  `${{` / `}}`, raw output and the `$${{` escape, and rejects sections, partials, comments,
  unescaped tags and unknown variables. Semantic rules and namespaces:
  [Environment reference](../../reference/environment.md#template-namespaces).
- `env:` literals referencing `matrix` or `env` are deferred in `ResolvedVariables.literals` and
  rendered per run in `createRunContext` (pre-literal env, then `renderRunVariables`); `vars`-only
  literals render once per task; literal-to-literal references are errors, which keeps resolution
  cycle-free.
- `src/envfile.ts` parses dotenv content (path/line errors) and reads files through `WorkspaceFs`.

## Node resolution

`src/nodeversions.ts` fetches the Node.js distribution index (`nodejs.org/dist/index.json`) and the
release schedule (`nodejs/Release` `schedule.json`) once per invocation before any `fnm install`:

- numeric partials (`22`, `22.12`) resolve to the newest matching patch; full versions (`22.12.3`)
  resolve to themselves and must exist in the index;
- `latest` resolves to the single newest release;
- `lts` expands to the newest patch of every active LTS line (LTS start passed, EOL not reached),
  newest major first;
- specs are deduplicated per task by resolved version (first occurrence wins, declaration order
  preserved);
- an unknown spec or unmatched version fails the whole invocation before any install;
- runs, logs and artifacts use the resolved version and codename (`v26.4.1 (Lithium)`,
  `@node26.4.1`);
- injectable through `RunnerDeps.nodeReleases`.

## Package manager resolution

`src/packagemanagers.ts` with `src/registry.ts` (npm registry JSON fetch + validated packument
`versions`):

- `npm` targets use the Node-bundled npm (version from Node dist metadata); setting `version` on npm
  is a config error. `yarn` is Yarn 4 (`@yarnpkg/cli-dist`).
- pnpm/Yarn versions (`latest` default, exact, partial or range) resolve **per Node**: candidates
  are filtered by the release's `engines.node` and the highest compatible version is picked.
- No compatible release: `onIncompatible: skip` records a `SKIP` outcome (reported in the summary,
  exit code unaffected); `error` (default) fails fast before installs.
- Non-default pnpm/Yarn versions are provisioned once per invocation with
  `npm install --prefix <pmDir>/<name>/<version> <pkg>@<version>` (`SMOKE_PM_DIR`; host default under
  the XDG cache, `/var/cache/smokehouse/pm` in the image and container backends). Manager binaries
  are invoked by absolute path and their bin dir is on the per-run `PATH`.
- `args` is appended to the selected manager's workspace install; `ignoreScripts` disables lifecycle
  scripts for the workspace install and npm global stub installs; `install: global` always uses npm.
- Stub pinning per manager: npm `overrides`, pnpm `pnpm.overrides` (+ `overrides` in
  `pnpm-workspace.yaml`), Yarn `resolutions`; a fixture's `packageManager` field is stripped.
- Labels and run/artifact dirs include `-<label>`; injectable through
  `RunnerDeps.packageManagerVersions`.

## Peer resolution

`src/peers.ts`:

- Each range resolves to the highest matching stable release from the package's registry metadata,
  once per invocation; no match fails fast (`No <pkg> release matches peer range "<range>"`).
- Combinations are the Cartesian product of the entries in declaration order; duplicates that
  resolve to the same versions collapse.
- Pins merge with local stub pins in the copied workspace manifest: `dependencies[<peer>]` = exact
  version and the selected manager's override field set to the same version; a minimal manifest is
  generated when none exists; `install: global` is unaffected.
- Labels append `· name@version …`; workspace/artifact dirs get `-<peerSlug>` (sanitized
  `name-version` pairs joined by `_`); `SMOKE_PEERS` carries the space-separated list.
- Injectable through `RunnerDeps.peerVersions`.

## Custom matrix resolution

`src/matrix.ts`:

- Names are identifier-like (`[A-Za-z_][A-Za-z0-9_]*`); values are scalars (normalized to trimmed
  strings) or non-empty lists; duplicates in one list are rejected.
- Combinations are the Cartesian product of entries in declaration order. The matrix is the
  outermost run dimension: `task → matrix → node → pm → peers`.
- Incompatible `pm` targets are still reported once per `(task, node, pm target)` with no matrix
  tag (`SKIP` outcomes carry `matrix: []`).
- Labels insert `[name=value, …]` after the task name; workspace/artifact dirs append
  `-<matrixSlug>` (sanitized `name-value` pairs joined by `_`); each value is exported as
  `SMOKE_MATRIX_<name>` and recorded in `RunOutcome.matrix`.

## Schema generation

- `configSchema` in `src/config/config.ts` is a strict, getter-recursive zod schema (a `z.xor` tree
  for `expect` with separate step/task variants) that powers runtime types, the exclusified
  `SmokeConfigInput` types (exactly one assertion key, non-empty tuples, step-only `exitCode`) and
  the generated JSON Schema.
- `src/schema.ts` renders draft-07 via `z.toJSONSchema`: `oneOf` branches, strict objects, named
  `expectStep`/`expectTask` definitions with `$ref` for recursive groups, branch titles,
  descriptions and examples, non-empty matchers, a regex-flag pattern rejecting duplicates and
  `u`+`v`, and the task `scripts`/`run` requirement via the `toJSONSchema` override hook. Raw input
  is pre-normalized so runtime error messages survive.
- The schema carries no `$id`: version identity is the URL it is served from (npm CDN with
  `@version`, `v<version>` GitHub tag, `main` raw, or the installed package path).
- `scripts/write-schema.ts` imports `renderConfigSchema` from `src/cli/schema.ts` directly and writes
  `smokehouse.schema.json`; `prepack` runs `npm run build && npm run schema` on every pack/publish —
  no drift check, the published artifact is always generated fresh.
