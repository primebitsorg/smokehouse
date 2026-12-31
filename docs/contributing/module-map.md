# Module map

Source lives in TypeScript under `src/`, grouped in entity directories (`config/`, `runner/`,
`container/`, `backends/`, `toolchain/`, `session/`, `system/`, `cli/`) with each module's tests
beside it; `facade.ts`, `index.ts`, `version.ts` and shared test helpers (`__tests__/`) stay at the
root alongside the Dockerfiles. Relative imports are extensionless; JSON imports keep `.json`.
Build entries are `src/index.ts`, `src/cli/cli.ts` and `src/session/reaper-entry.ts`.

| Module | Responsibility |
| --- | --- |
| `errors.ts` | `ConfigError` |
| `paths.ts` | Host directory guard: wraps `mkdirp` failures into an actionable `ConfigError` naming the path and its `--flag`/`SMOKE_*` override |
| `config.ts` | Parse YAML, validate/normalize with zod (backends/policy/overrides, env/envFile, structural template checks); `defineConfig`, config input types |
| `suggest.ts` | Nearest-name suggestions for mistyped manifest keys |
| `configloader.ts` | Config discovery order, explicit `--config`, YAML/JSON parsing, lazy jiti JS/TS loading/factories, ignored-candidate reporting |
| `containerdefaults.ts` | Default container image and cache paths shared by config and the built-in container backend |
| `envfile.ts` | Dotenv content parsing (path/line errors) and env-file reads through `WorkspaceFs` |
| `variables.ts` | Env source loading, precedence into per-task `vars`/`env`, template-name validation |
| `template.ts` | Shared mustache engine: token validation, multi-namespace checks + strict rendering, `$${{` escaping |
| `matrix.ts` | Custom matrix combinations; matrix template wrappers; labels/slugs/env |
| `nodeversions.ts` | Fetch Node release index/schedule; resolve `lts`/`latest`/numeric specs with dedupe |
| `packagemanagers.ts` | Fetch pnpm/Yarn metadata; resolve PM versions per Node against `engines.node`; binary paths |
| `peers.ts` | Fetch peer package versions; resolve ranges into peer combinations; labels/slugs |
| `registry.ts` | npm registry client: shared JSON fetch and validated packument `versions` lookup |
| `assertions.ts` | Evaluate `expect` trees (`exitCode`, `stream`); normalize per-stream output; transcript accumulation |
| `artifacts.ts` | Read stub identity from tarball bytes; resolve/merge stub sets |
| `nodevm.ts` | fnm wrapper: deduped `ensure(version)`, `exec(version, cmd, args, opts)` |
| `command.ts` | `SpawnCommandRunner` over `execa`: timeout, cancel, force-kill grace, descendant kill, output streaming |
| `fs.ts` | `WorkspaceFs` adapter over `node:fs` plus `copyDir` with include filter |
| `globs.ts` | `dir` copy-exclude matcher over `picomatch` and built-in `DEFAULT_COPY_EXCLUDE` |
| `workspace.ts` | Run env construction, stub materialization/injection, install/script/command runners, failure log, artifact collection, cleanup |
| `policy.ts` | Effective backend resolution (built-in configs, policy/task scopes, override merge, switch reset, implicit flag), validation, config keys |
| `backend.ts` | `RunnerBackend` contract, capabilities, availability, `RunRequest`/`RunResult`, provenance, factory types |
| `backendfactory.ts` | Default preference order, candidate selection + no-usable-backend error, backend construction |
| `hostbackend.ts` | Host backend: availability check (fnm/bash/tar), prepare and execute |
| `containerruntime.ts` | `ContainerRuntime` contract + Podman/Docker CLI adapter (probe, images, volumes, containers, exec, copy, labels) |
| `containerbackend.ts` | Container backend: runtime probe, image/cache/provisioning in `prepare`, per-run container execution, artifacts, `--keep`, abort |
| `session.ts` | Container session (UUID, lock, atomic journal, labels), stale session GC |
| `reaper.ts` / `reaper-entry.ts` | Parent-death reaper logic/launcher and its dedicated bundle entry |
| `runlifecycle.ts` | Run temp layout, run context/env creation, staged-file and step lifecycle helpers |
| `runner.ts` | Orchestration: resolve stubs, resolve effective backends, group/prepare/schedule runs with concurrency, outcomes, provenance, summary |
| `facade.ts` | `runSmokehouse(options)`: config input resolution, env/variables loading, task filter, real `RunnerDeps` wiring, result |
| `index.ts` | Curated public API exports for the package root entry |
| `clioptions.ts` | CLI option/command spec (flags, descriptions, completion hints, choices) and the `Commands:` help block |
| `completions.ts` | Render bash/zsh/fish completion scripts from the CLI spec |
| `schema.ts` | Render the manifest JSON Schema from `configSchema` via `z.toJSONSchema` |
| `schemafile.ts` | Schema directive targets: version-pinned unpkg URL, local path relative to the config, directive rendering/application |
| `configcommands.ts` | `update-schema` directive edit and `validate` loader/env validation |
| `init.ts` | Starter `smoke.config.yml` template and exclusive write (never overwrites) |
| `version.ts` | Package version inlined at build time |
| `cli.ts` | `yargs` setup, command dispatch, signal handling; delegates runs to `runSmokehouse` |
| `log.ts` / `color.ts` | `Logger` and colour styles |
| `reporter.ts` | Run header, step echo, verbose gutter streaming, result line, failure block, excerpt truncation |
| `failure.ts` | `RunFailureInfo` / `RunStepFailure` and location/reason formatting |

All external effects are injected through `RunnerDeps`: `WorkspaceFs`, `CommandRunner`,
`NodeVersionManager`, `NodeReleaseIndex`, `PackageManagerVersionIndex`, `PeerVersionIndex`,
`BackendFactory`, `availableParallelism`, `Logger`, `now`, `paths`, `baseEnv`, `keepRuns`. Real
implementations are wired in `facade.ts` (shared by the CLI and the programmatic API); unit tests
use `memfs`, fake runners, fake backends, fake release/package-manager/peer indexes and scripted
results — never the real filesystem, network, real spawns or a real browser.
