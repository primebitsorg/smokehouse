# CLI reference

## Options

| Flag / env | Default | Meaning |
| --- | --- | --- |
| `--config <path>` | discovered in `--src` | Explicit config file (JS/TS/YAML/JSON); skips discovery |
| `--src <dir>` / `SMOKE_SRC` | cwd | Repository root to test (read-only for runs) |
| `--out <dir>` / `SMOKE_OUT` | `<src>/.smokehouse/out` | Writable output directory (artifacts, failure logs) |
| `--no-output` | off | Skip artifact collection and persistent output; `$SMOKE_OUT` becomes a run-local throwaway dir; conflicts with `--out`, wins over `SMOKE_OUT` |
| `--runs <dir>` / `SMOKE_RUNS` | `<tmpdir>/smokehouse` | Workspace root |
| `--keep` | off | Keep run workspaces after runs |
| `--task <name>` | all | Run only this task |
| `--no-cache` | off | Do not attach container cache volumes |
| `--flush-cache` | off | Remove the environment's cache volumes first |
| `--env-files <path>` | — | Extra env file forwarded to runs (repeatable, CWD relative) |
| `--env <name[=value]>` | — | Set a run env var; without `=value` reads the ambient env (repeatable) |
| `--log <quiet\|compact\|verbose>` / `SMOKE_LOG` | manifest `log:` (default `compact`) | Run-log verbosity; overrides every manifest `log:` level |
| `--verbose` | off | Shortcut for `--log verbose` |
| `--quiet` | off | Shortcut for `--log quiet` |
| `--schema <remote\|local>` | `remote` | Target of the `yaml-language-server` directive for `update-schema`; rejected by other commands |
| `--debug` | off | Log every intermediate step with its duration (`debug: <label> (<n>ms)`) |
| `-v`, `--version` | — | Print the smokehouse version |
| `-h`, `--help` | — | Usage |

`--log`, `--verbose` and `--quiet` are mutually exclusive. Precedence for the log level, highest
first: CLI flag → `SMOKE_LOG` → step `log:` → task `log:` → global `log:` → `compact`.

## Commands

| Command | What it does |
| --- | --- |
| `smokehouse` (default) | Load the config, resolve variables, run the matrix, exit `0` only if every run passed |
| `init` | Write a starter `smoke.config.yml` (Node.js `lts` across npm and pnpm, one placeholder task, version-pinned schema directive); `--config` selects the path; never overwrites |
| `schema` | Print the draft-07 JSON Schema for `smoke.config.yml` ([Editor schema](../guides/editor-schema.md)) |
| `update-schema [file]` | Add or refresh the `yaml-language-server` schema directive in a YAML config; `[file]`/`--config` selects, otherwise discovered; `--schema remote\|local` picks the target |
| `validate [file]` | Load and validate a config — including env sources and templates — without running tasks |
| `completion <bash\|zsh\|fish>` | Print a static shell completion script (flags, path options, commands and their choices; task names are not completed) |
| `-v`, `--version` | Print the version |
| `-h`, `--help` | Print usage |

## Environment variables

| Variable | Purpose |
| --- | --- |
| `SMOKE_SRC`, `SMOKE_OUT`, `SMOKE_RUNS` | Path overrides (see table above) |
| `SMOKE_LOG` | Invocation-level default for the run-log level |
| `FNM_DIR` | Node runtime cache for [fnm](https://github.com/Schniz/fnm) (host default: fnm's own; image: `/var/cache/smokehouse/fnm`) |
| `SMOKE_PM_DIR` | pnpm/Yarn prefix directory (host default `${XDG_CACHE_HOME:-$HOME/.cache}/smokehouse/pm`; image: `/var/cache/smokehouse/pm`) |

Env sources for runs (`envFile`, `env`, `--env-files`, `--env`) and runner-provided per-run
variables are documented in the [Environment reference](environment.md).

## Paths and exit code

Defaults are host-neutral: `srcDir` is cwd, `outDir` is `<src>/.smokehouse/out`, `runsDir` is
`<tmpdir>/smokehouse`. Unwritable `out`/`runs` directories fail before planning with a config error
naming the path and its `--flag`/`SMOKE_*` override.

Exit code is `0` when every run passed and `1` otherwise. A failed run never stops the remaining
runs.

## Output and log levels

The default log is **compact**, one block per run:

```
backend: host (auto-selected)

==> tools @ node v22.20.0 (Jod) · npm@10.9.2
  $ node --version
    │ v22.20.0
    ✓ contains "v22.20.0"
PASS tools @ node v22.20.0 (Jod) · npm@10.9.2 (0.2s)

Summary: 1 passed, 0 failed (of 1) in 0.4s
```

- `==> <label>` header, a `  $ <command>` echo per step and one `PASS`/`FAIL` line.
- `    │ <line>` — a bounded preview of the step output: the first non-empty line (clipped at 160
  chars) plus `(+N lines)` when it printed more.
- `    ✓ <matchers>` — the rendered `expect` tree of a passing step, templates expanded to the
  run's values: `all` groups flatten into ` · `-joined items, `anyOf`/`not` stay as `any(…)` /
  `not(…)`, up to three matchers then `+N more`. A step without `expect` prints no `✓` line; a
  task-level `expect` prints `    ✓ task expect: …` after the last step.
- Informational one-liners (`backend:`, `SKIP`, `artifacts:`, `config: using`) follow the invocation
  level.

Three levels control the run log:

- **`compact`** (default) — the block above.
- **`verbose`** — streams every step's output in full, guttered `    │ <line>`, and keeps the `✓`
  checks; a pending last line is closed before the next `  $ ` echo so output without a trailing
  newline never bleeds into the next step.
- **`quiet`** — no per-run output at all: only the `Summary:` line and its `Failed:` index (warnings
  and `--debug` lines still print). A quiet run whose step explicitly escalates the level still
  prints its frame (`==>`, `PASS`/`FAIL`, failure block).

Levels resolve per scope: CLI/`SMOKE_LOG` → step `log:` → task `log:` → global `log:` → `compact`;
the invocation level overrides every manifest layer in both directions.

A failed run prints a failure block under its `FAIL` line instead of the step preview and `✓` line:
manifest location (`config: smoke.config.yml — tasks[react].scripts[1]`), `step:`, the failing
assertion or `exit code:`, a guttered excerpt of the relevant stream (head 7, `… N lines omitted`,
tail 7) and the `transcript:` path — the step's full normalized output lives in `smokehouse.log`
in the run `logs/` dir and `$SMOKE_OUT/<run>/`.

```
Summary: 11 passed, 1 failed (of 12) in 2m18s

Failed:
  react @ node v22.20.0 (Jod) · pnpm@12.31.0
    tasks[react].scripts[1] — scripts[1].expect.contains: output does not contain "ok"
    transcript: /out/react@node22.20.0-pnpm/smokehouse.log
```

`Summary:` carries the wall time of the run phase (and the summed run time in parentheses when runs
overlapped), then lists failures once under `Failed:`.

When runs can overlap (`concurrency > 1`, or several backend groups in one invocation) every
run-scoped line (`$`, `│`, `✓`) is prefixed with a padded `[<task>@node<version>]` column so
interleaved steps stay attributable; headers, `PASS`/`FAIL`, failure blocks and the summary keep the
full label, and serial invocations stay untagged.

Colours (`PASS`/`✓` green, `FAIL` red, header/step/gutter dim) appear only when stdout is a TTY and
`NO_COLOR` is unset; non-TTY output and custom `log` sinks stay plain text. `--debug` adds
`debug: <label> (<n>ms)` timing lines for every intermediate step (config load, index fetches,
backend probes, image pull/provisioning, container create/copy/start/remove, per-run
workspace/steps/artifacts).
