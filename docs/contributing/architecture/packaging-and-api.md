# Packaging and API

## Facade

`src/facade.ts` owns `runSmokehouse(options)`: it resolves the config input (`config` | `manifest` |
`configPath`/`srcDir`), loads env sources and variables, applies `task` filtering, wires the real
`RunnerDeps` (fs, spawn, fnm, release/registry indexes, backend factory, paths, env, clock,
parallelism, logger, signal) and returns `{ outcomes, summary, ok }` with JSON-serializable
`RunOutcome[]`. `verbose` builds a streaming reporter; colours default to a TTY without `NO_COLOR`
for the built-in console logger. `src/cli/cli.ts` only parses argv, dispatches CLI commands and
maps the facade result or signal to the exit code.

## Public surface

`src/index.ts` is the only public surface: facade, `loadConfig`, `ConfigError`, `formatSummary`,
defaults, schema rendering, assertion/stub helpers, extension contracts (`RunnerBackend`,
`BackendFactory`, `BackendFactoryContext`, `RunRequest`, `RunResult`, `BackendProvenance`,
`RunFailureInfo`, `RunReporter`, `ContainerRuntime`, `NodeVersionManager`, `RunDeps`/`RunnerDeps`
seams) and the concrete implementations needed to compose them. Internal modules (workspace,
session, reaper, run lifecycle, CLI wiring) are never re-exported, and deep imports are blocked by
the `exports` map. Extension contracts are experimental; `runSmoke(config, deps)` remains the
advanced/test seam. User-facing API reference: [Programmatic API](../../reference/api.md).

## Build (tsdown)

`tsdown.config.ts` bundles `dist/` — only bundled entries, never per-source files:

| Entry | Output | Notes |
| --- | --- | --- |
| `src/index.ts` | `index.js` (ESM) + `index.d.ts`, `index.cjs` (CJS) + `index.d.cts` | Curated library, bundled declarations |
| `src/cli/cli.ts` | `cli.js` (ESM bin, shebang) | CLI |
| `src/session/reaper-entry.ts` | `reaper.js` (ESM) | Spawned by `launchReaper`; keeps the reaper out of library/CLI imports |

- Runtime `dependencies` stay external (`zod`, `yaml`, `dotenv`, `mustache`, `semver`, `picomatch`);
  ESM-only dependencies (`execa`, `strip-ansi`, `tar`) are inlined via `deps.alwaysBundle` because
  Node's `require(esm)` namespace differs from bundler ESM-to-CJS interop.
- `exports["."]` maps `import` to `index.js`/`index.d.ts` and `require` to `index.cjs`/`index.d.cts`,
  with `main`/`module`/`types` fallbacks; runtime Node.js `>= 22.12`.
- `version.ts` inlines the package version at build time (no runtime filesystem access).
- `prepack` runs `npm run build && npm run schema`, so the packed tarball always matches the
  generated schema; the npm tarball `files` list is `dist`, `smokehouse.schema.json`, `LICENSE`,
  `README.md` (docs are not shipped in the package).
- The reaper worker is a separate bundle because `launchReaper` resolves it beside the current
  bundle; bundling never triggers the reaper inside the library or CLI.

## Trust boundary

JS/TS configs execute arbitrary project code inside the smokehouse CLI process — the same trust
boundary as YAML in a trusted source directory. Task execution isolation and backends are
unaffected.

## API self-test

`examples/e2e/cli/cli.yml` has an `api` task that installs the packed tarball as a local stub and
checks ESM `import` + `runSmokehouse`, CJS `require` + `runSmokehouse`, NodeNext ESM/CJS declaration
resolution and `moduleResolution: bundler` typechecking, including a `smoke.config.ts` with
`baseUrl: "."` (filename/declaration regression). It runs as part of `make cli-test`.
