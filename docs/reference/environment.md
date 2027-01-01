# Environment and templates

How values reach a run: env sources and their precedence, the three template namespaces, and the
runner-provided variables. Field syntax (`envFile`, `env`, `matrix`) is in the
[Manifest reference](manifest.md).

## Sources and precedence

For each variable name, later sources win:

| # | Source | In `${{ vars.* }}` | Forwarded to runs |
| --- | --- | --- | --- |
| 1 | auto `<manifest dir>/.env` (optional, [dotenv](https://github.com/motdotla/dotenv) format) | yes | no |
| 2 | manifest `envFile:` files (relative to the **manifest directory**; global then task, later files win) | yes | yes |
| 3 | CLI `--env-files <path>` (repeatable, CWD relative, later wins) | yes | yes |
| 4 | manifest `env:` literals (global then task, per-name merge) | yes | yes |
| 5 | ambient CLI environment — overrides values of already-declared names only; ambient `SMOKE_*` values are runner defaults and never override declared env | yes | same value for forwarded keys |
| 6 | CLI `--env NAME=VALUE` / `--env NAME` (ambient lookup), repeatable | yes | yes |
| 7 | runner defaults `SMOKE_*`, `SMOKE_MATRIX_*` | no | injected into the child env first; declared values override them per name |
| 8 | unset markers (`env: { NAME: null }`) | no | remove the name from the child env and both namespaces, overriding files/ambient/defaults; an explicit `--env NAME=…` re-adds it |

Env files are parsed with dotenv (quotes and comments supported); malformed lines report
`env file <path>:<line>`, missing explicit files are errors, a missing auto `.env` is fine — and
the auto `.env` is **template-only**: it never enters the run environment unless declared elsewhere.

The child environment is composed as: base env → runner `SMOKE_*`/`SMOKE_MATRIX_*` defaults →
forwarded keys → manager defaults → unset markers → runner `PATH`/`npm_config_prefix`. Declared
values may override or unset `SMOKE_*` for the child and for `${{ env.* }}` templates, while the
runner's own copy/mount/artifact paths keep using its internal values.

## Template namespaces

Templates use [mustache](https://github.com/janl/mustache.js) with custom delimiters `${{` / `}}`,
raw output (no HTML escaping) and `$${{` for a literal `${{`. They work in every template slot:
`scripts`/`run` steps, step and task `expect` matcher strings, and `env:` literal values
(global and task). `matrix:` values themselves are literal strings — a tag there is a config error.

- `${{ matrix.<name> }}` — the current run's custom matrix values.
- `${{ env.NAME }}` — the **effective run environment**: forwarded keys plus runner defaults
  (`SMOKE_*`, `SMOKE_MATRIX_*`), i.e. what the task process receives (backend ambient inheritance is
  not part of this contract).
- `${{ vars.NAME }}` — **manifest-visible variables**: everything the CLI resolved for templating,
  including the auto `.env`.

`env:` values that reference `matrix` or `env` render **per run**. Inside an `env:` value the `env`
namespace is the environment without the `env:` literals themselves, so one literal cannot read
another (`${{ env.LITERAL }}` / `${{ vars.LITERAL }}` is a config error) — resolution stays
cycle-free. Literals using only `vars` or plain text render once per task.

Unknown names (any namespace) and malformed templates fail the config before any run, with
cross-namespace hints (e.g. a `vars` name referenced as `env.*`). Sections, partials, comments and
unescaped tags are rejected.

## Runner variables

Available in the run environment and to `${{ env.* }}`:

| Variable | Value |
| --- | --- |
| `SMOKE_SRC` | Read-only source root (host: your `--src`; container: `/tmp/smokehouse/work`) |
| `SMOKE_WORK` | The run's working copy of the example |
| `SMOKE_OUT` | Output directory for this run (`$SMOKE_OUT/<runSlug>/…`) |
| `SMOKE_NODE_VERSION` | Resolved Node version (without `v` prefix) |
| `SMOKE_PM` | Package manager name (`npm`, `pnpm`, `yarn`) |
| `SMOKE_PM_VERSION` | Concrete package manager version |
| `SMOKE_PM_BIN` | Path to the selected manager binary (or `npm`) |
| `SMOKE_PEERS` | Space-separated `name@version` list of resolved peer pins |
| `SMOKE_MATRIX_<name>` | One variable per declared custom matrix dimension |

The run `PATH` is prefixed with the workspace `node_modules/.bin`, the per-run global bin dir and
the selected manager's bin dir; `npm_config_prefix` points at the per-run global prefix so global
installs stay inside the run workspace (or container). Host-side path overrides (`SMOKE_SRC`,
`SMOKE_OUT`, `SMOKE_RUNS`, `FNM_DIR`, `SMOKE_PM_DIR`) are listed in the [CLI reference](cli.md).
