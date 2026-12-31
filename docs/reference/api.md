# Programmatic API

The npm package ships a typed ESM/CJS entry point for release automation, custom CI annotations,
sharding and alternative execution backends. The CLI is a thin wrapper around the same facade.

```js
import { runSmokehouse } from 'smokehouse';

const result = await runSmokehouse({
  srcDir: process.cwd(),
  configPath: './smoke.config.yml',
  outDir: './out',
  runsDir: '/tmp/smokehouse',
  task: 'cli', // optional: run a single task
});
console.log(result.summary);
process.exitCode = result.ok ? 0 : 1;
```

## `runSmokehouse(options)`

Loads a manifest from `configPath` (default `<srcDir>/smoke.config.yml`), accepts raw YAML via
`manifest` or a validated config object via `config`, resolves env files and templates, filters by
`task` and runs the matrix. It returns `{ outcomes, summary, ok }`:

- `outcomes` — plain JSON-serializable `RunOutcome` objects: task, node, package manager, peers,
  matrix, `skipped`, `durationMs`, `error`, `failure`, `provenance`. `failure` carries the
  structured details the failure block is rendered from.
- `summary` — the formatted summary text.
- `ok` — false when any run failed or the signal was aborted.

Options include:

| Option | Purpose |
| --- | --- |
| `configPath`, `manifest`, `config` | Config input: path, raw YAML string, or validated config object |
| `srcDir`, `outDir`, `runsDir` | Path overrides (defaults match the CLI) |
| `task` | Run a single task by name |
| `keep`, `noCache`, `flushCache` | Same meanings as the CLI flags |
| `logLevel`, `quiet`, `verbose` | Output level and streaming, like `--log`/`--quiet`/`--verbose` |
| `env`, `envFiles`, `envAssignments` | Ambient/base environment and env sources, like `--env-files`/`--env` |
| `signal` | `AbortSignal` cancelling the active group and remaining runs |
| `log` | Logger or callback; defaults to one line per call on `console.log` |
| `backends`, `backendOptions` | Named backend configs / options passed to the backend factory |
| `fs`, `runner`, `nodevm`, `nodeReleases`, `packageManagerVersions`, `peerVersions`, `availableParallelism`, `now` | Injectable `RunnerDeps` seams for embedding and hermetic tests |

## Exports

- **Config and helpers:** `defineConfig`, `loadConfig(source)` (YAML source), `ConfigError`,
  `formatSummary(outcomes)`, `renderConfigSchema()`, defaults (`DEFAULT_NODE_VERSION`,
  `DEFAULT_TIMEOUT_MS`, `DEFAULT_CONTAINER_IMAGE`), config input types (`SmokeConfigInput`,
  `SmokeConfigFactory`).
- **Assertion and stub helpers:** `evaluateExpect`, `normalizeOutput`, `createTranscript`,
  `resolvePackages`, `mergeStubs`, `readPackageIdentity`.
- **Extension contracts (experimental):** implement `RunnerBackend` and pass a custom
  `BackendFactory` (or start from `createBackendFactory(options)`), plug an alternative
  `ContainerRuntime` via `backendOptions`, replace `NodeVersionManager` for preinstalled toolchains,
  or inject `RunDeps`/`RunnerDeps` seams (`WorkspaceFs`, `CommandRunner`, release indexes) for
  embedding and hermetic tests. `runSmoke(config, deps)` is the low-level seam behind the facade.
  Internal modules (workspace, session, reaper, run lifecycle, CLI wiring) are never re-exported.

## Packaging and requirements

Bundled ESM + CJS builds from the same package (Node.js `>= 22.12`): `import` resolves the ESM
bundle + `index.d.ts`, `require` resolves the CJS bundle + `index.d.cts`, with `main`/`module`/
`types` fallbacks for older tooling. Only the curated root entry is exported; deep imports into
internal modules are blocked. Imports are side-effect-free.

Programmatic runs share the CLI's trust and runtime requirements: [fnm](https://github.com/Schniz/fnm)
for the host backend, rootless [Podman](https://podman.io/) or [Docker](https://www.docker.com/)
for the container backend. Manifest semantics: [Manifest reference](manifest.md). Automating a CI
release around this API: [CI guide](../guides/ci.md).
