# Manifest reference

`smokehouse` reads a manifest (`smoke.config.*`) that declares global defaults and a non-empty list
of `tasks`.

## File formats and discovery

Without `--config`, smokehouse discovers a config file in `--src` (default cwd) probing in exact
order (first existing wins):

1. TypeScript: `smoke.config.mts` → `smoke.config.ts` → `smoke.config.cts`
2. JavaScript: `smoke.config.mjs` → `smoke.config.js` → `smoke.config.cjs`
3. YAML: `smoke.config.yml`
4. JSON: `smoke.config.json`

Other matching candidates are reported as ignored; if none exists the error lists the searched
names in order. The compound basename never collides with the `smokehouse` package specifier under
a `tsconfig` `baseUrl`. `--config <path>` skips discovery (the extension chooses the loader;
`.yaml` is not a supported extension). Every format produces the same manifest object through the
same strict validation.

- **YAML / JSON**: the shape below; JSON is parsed strictly.
- **JavaScript / TypeScript**: the default export is a config object or a synchronous/asynchronous
  factory `(env) => config`, called once before planning with the process environment.
  `.mjs`/`.cjs`/`.js` follow Node module rules; `.mts`/`.ts`/`.cts` load without a compile step via
  [jiti](https://github.com/unjs/jiti), including local helper imports and `tsconfig` paths.
- **`defineConfig`**: a typing-only identity helper exported from the package root for editor
  completion and type checking; it performs no validation.

```ts
// smoke.config.ts
import { defineConfig } from 'smokehouse';

export default defineConfig({
  node: 'lts',
  tasks: [{ name: 'cli', run: ['my-cli --version'] }],
});
```

```js
// dynamic config: smoke.config.mjs
export default async (env) => ({
  node: env.CI ? 'lts' : 22,
  tasks: [{ name: 'cli', run: ['my-cli --version'] }],
});
```

`import { defineConfig } from 'smokehouse'` resolves to the running smokehouse package, so configs
work from Docker images, global installs and `npx` without a local `node_modules`; relative
imports from the config file resolve normally. Note: JS/TS configs execute arbitrary project code
inside the smokehouse CLI process — the same trust boundary as YAML in a trusted source directory;
task execution isolation and backends are unaffected.

## Example manifest

```yaml
node:
  - lts
  - 22
packages:
  - smoke/artifacts/my-lib-1.2.3.tgz
  - file: smoke/artifacts/my-cli-1.0.0.tgz
    install: global
pm:
  - npm
  - pnpm
  - yarn
peers:
  react:
    - "^18"
    - "^19"
matrix:
  bundler:
    - vite
    - esbuild
envFile:
  - smoke.env
env:
  API_URL: "http://127.0.0.1:3000"
backends:
  containers:
    type: container
    runtime: podman
    concurrency: 4
    environment:
      image: ghcr.io/primebitsorg/smokehouse-worker:latest
policy:
  backend: containers
log: compact
timeoutMs: 120000

tasks:
  - name: cli
    dir: smoke/cli
    packages:
      - smoke/artifacts/my-cli-1.0.0.tgz
    scripts:
      - build
      - test
    run:
      - command: my-cli --version
        expect:
          contains: "1.0.0"
    artifacts:
      - test-results
    node: 24
    backend: containers
    timeoutMs: 60000
```

## Top-level fields

| Field | Default | Meaning |
| --- | --- | --- |
| `node` | `22` | Node specs: numeric (`22`, `22.12.3`), `latest`, or `lts` (newest patch of every active LTS line); resolved and deduped. Details: [npm packages guide](../guides/npm-packages.md#node-versions) |
| `packages` | `[]` | Stub tarballs installed into every run: path string or `{ file, install: 'local' \| 'global' }` ([Packages](#packages)) |
| `pm` | `[npm]` | Package manager targets: shorthands or `{ name, version?, label?, args?, ignoreScripts?, onIncompatible? }` ([npm packages guide](../guides/npm-packages.md#package-managers)) |
| `peers` | `{}` | Peer matrix `packageName -> semverRange \| semverRange[]` ([npm packages guide](../guides/npm-packages.md#peer-dependencies)) |
| `matrix` | `{}` | Custom dimensions `name -> scalar \| scalar[]` ([npm packages guide](../guides/npm-packages.md#custom-matrix-dimensions)) |
| `envFile` | `[]` | Env file(s) relative to the manifest directory; task files append after the global list ([Environment](environment.md#sources-and-precedence)) |
| `env` | `{}` | Literal env vars forwarded to runs; task entries override by name; `null` unsets ([Environment](environment.md)) |
| `copy` | see below | `{ exclude: string[] }` globs skipped when copying `tasks[].dir` |
| `backends` | `{}` | Named execution backends ([Backends and policy](#backends-and-policy), [Container backend guide](../guides/containers.md)) |
| `policy` | none | Global backend selection `{ backend?, overrides? }` |
| `log` | `compact` | Run-log level `quiet \| compact \| verbose`; task and step entries override it ([CLI](cli.md#output-and-log-levels)) |
| `timeoutMs` | `120000` | Per-command timeout cap (each install, script and `run` line) |
| `tasks` | required | Non-empty list; declaration order is run order |

## Task fields

| Field | Default | Meaning |
| --- | --- | --- |
| `name` | required | Unique task name used in labels and run directories |
| `dir` | none | Example project directory relative to the source root; copied into each run workspace with `copy.exclude` filtering (matched directories are pruned) |
| `packages` | `[]` | Per-task stub overrides (by package name) |
| `scripts` | `[]` | `npm run <name>` steps, strings or `{ script, expect?, log? }` objects, in order |
| `run` | `[]` | `bash -c` lines, strings or `{ command, expect?, log? }` objects, in order |
| `expect` | none | Task-level assertion on the output of all declared steps ([Expect](expect.md)) |
| `artifacts` | `[]` | Paths relative to the run workspace, copied to `$SMOKE_OUT/<run>/` on success and failure; the failure transcript is saved as `smokehouse.log` |
| `node`, `pm`, `peers`, `matrix` | inherited | Per-task overrides replacing the global list/map (`{}` clears `peers`/`matrix`) |
| `backend`, `overrides` | inherited | Per-task backend selection / partial backend config |
| `timeoutMs` | inherited (`120000`) | Per-command timeout override |
| `log` | inherited | Task-level run-log level; step objects accept `log:` too |

Notes:

- A task must define `scripts` or `run`. Steps run in order: all `scripts` first, then all `run`
  lines; the first failing step fails the run and skips the rest.
- `copy`: `{ exclude: string[] }` globs (`*`, `?`, `**`; patterns without `/` match names at any
  depth; trailing `/` matches directories only; no leading `/` or `..`). Built-in defaults are
  `node_modules`, `.git`, `.hg`, `.svn`, `.smokehouse`; a global `copy` replaces the defaults, a
  task `copy` replaces the global list, and `[]` copies everything.
- `dir`, `artifacts`, `packages[].file` are relative POSIX paths without `..` or a leading `/`;
  `artifacts` entries cannot be `.`.

## Packages

- A path string is shorthand for `{ file, install: 'local' }`; the package identity (`name`,
  `version`) is read from the tarball's `package/package.json`.
- Global `packages:` apply to every task; a task's entries replace global entries with the same
  package name; duplicate names inside one list are an error.
- Local install injects `dependencies[<name>]` plus the selected manager's override field pointing
  at a materialized copy of the tarball (a minimal manifest is generated when the example has
  none). Global install exposes the package's `bin` on `PATH` (npm, per-run prefix) and is not
  importable.
- Guidance and scenarios: [npm packages guide](../guides/npm-packages.md); model in
  [Concepts](../concepts.md#stub-packages).

## Backends and policy

- `backends` maps backend names (`[A-Za-z0-9._-]+`, not `.`/`..`; `host` is reserved; `container` is
  the built-in container backend and may be declared to override its defaults) to `{ type: host }`
  or `{ type: container, runtime?, concurrency?, environment?, network?, limits?, cache?, mounts? }`.
  Unknown keys are rejected.
- `policy` is `{ backend?, overrides? }`; a task may set `backend` and `overrides` (a partial
  backend config without `type`). `backend` accepts `host`, `container` or a declared name.
- Overrides shallow-replace top-level backend keys (nested objects such as `environment`, `limits`
  and `cache` are replaced wholesale). Naming a different backend at a scope starts from that
  definition and drops inherited overrides; naming the same backend keeps them.
- Container defaults when not declared: `runtime: podman`, `concurrency: 1`, `environment.image` =
  the worker image `ghcr.io/primebitsorg/smokehouse-worker:latest`, runtime-default network, no
  limits, cache enabled with `/var/cache/smokehouse/{fnm,pm,npm,xdg,browsers}`, mounts `[]`. The
  built-in `container` backend uses `runtime: auto` with these defaults.
- Validation runs per scope, so an invalid policy override fails even if tasks switch away: `host`
  rejects container options and `concurrency > 1`; `podman` rejects `network: bridge`, `docker`
  rejects `network: pasta`; cache and mount paths must be idiomatic absolute container paths outside
  the workspace and must not overlap each other.
- Without any selection or overrides, smokehouse auto-selects once per invocation (`host`, then
  `container`) and never falls back after a selection ([Concepts](../concepts.md#backends-and-isolation)).
  Usage and nested mode: [Container backend guide](../guides/containers.md).

## Validation rules

- The schema is strict: unknown keys are rejected; pre-validation keeps targeted errors with the
  config path prefix, zod issue paths (`tasks[0].run[1]`), typo suggestions and rewrite hints.
- Task names are non-empty and unique; a task needs `scripts` or `run`.
- `node` entries are numeric specs, `lts` or `latest`; `pm` entries have unique labels and a valid
  `name`; `peers` package names must be valid npm names with valid semver ranges; `matrix` names
  are identifier-like and duplicate values in one list are rejected. Template placeholders must
  reference an effective matrix/environment/variables name.
- `env` variable names match `[A-Za-z_][A-Za-z0-9_]*`; `SMOKE_*` names are allowed (they override
  the runner defaults for that run); values are strings or `null`.
- `expect` structure is validated at load; template/range rules that need resolved context are
  checked before any run ([Expect](expect.md), [Environment](environment.md)).

## Machine-readable schema

`smokehouse schema` and the shipped `smokehouse.schema.json` describe this manifest as draft-07 JSON
Schema. Wiring it into your editor and keeping it version-paired: [Editor schema](../guides/editor-schema.md).
