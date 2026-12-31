# Run lifecycle

## Planning (before any run)

1. Parse and validate the manifest; resolve each task's custom matrix combinations; render its
   `scripts`/`run` templates (structural template checks happen at load). Fetch the Node release
   index and release schedule once per invocation and resolve each task's `node` specs to concrete
   versions, deduplicated per task in declaration order — a fetch failure or an unmatched spec
   aborts the whole invocation before any run starts.
2. Resolve package manager targets per `(task × node)`; targets with no compatible release become
   `SKIP` outcomes when `onIncompatible: skip` (otherwise planning fails).
3. Resolve peer ranges per task into concrete combinations (no match fails before installs).
4. Group runs by effective backend config; each group's `prepare` runs once before any of its
   runs (host: ensure every resolved Node version through `fnm install`, provision each required
   pnpm/Yarn prefix; container: runtime probe, environment image pull/build, cache provisioning).
5. Resolve global stub packages: read `name`/`version` from each tarball's
   `package/package.json`; missing or invalid tarballs fail before runs.
6. Plan runs in declaration order: `runs = Π(matrix) × nodes × pm targets × Π(peer choices)`
   (task outermost, peers innermost).

## Per-run steps

1. **Fresh run temp directory** — `<runsDir>/<slug(task)>@node<version>-<pm label>[-<peer slug>][-<matrix slug>]`
   is `rm -rf`'d and created with `workdir/`; `stubs/`, `global/` and `logs/` are created as needed.
2. **Copy example** — if `task.dir` is set, its contents are copied into `workdir/`, skipping
   entries matched by the resolved `copy.exclude` globs and pruning matched directories.
3. **Resolve stubs** — merge global and task stubs (task entries replace global entries with the
   same package name).
4. **Materialize and inject stubs** — tarballs are copied to `<runDir>/stubs/<name>/<version>.tgz`
   (the execution path may be remapped by the backend). *Local* stubs: write
   `dependencies[<name>]` and the manager override field to `"file:<exec stubs>/<name>/<version>.tgz"`
   in `workdir/package.json` (a minimal `{ name, private }` manifest is generated when the example
   has none). *Global* stubs: `npm install -g --no-audit --no-fund <exec stub>` with
   `npm_config_prefix=<exec global dir>`.
5. **Install** — if `workdir/` has a `package.json`, install with the selected package manager
   (npm: `npm install --no-audit --no-fund`) under the task's Node. A plain install is used so
   stub overrides apply even if the example ships a lockfile in the copy.
6. **Scripts** — for each `scripts` entry, `npm run <name>` in the workspace root. Its `expect` is
   evaluated immediately against that step's exit status and normalized per-stream output; failure
   fails the run and skips remaining steps.
7. **Commands** — for each `run` entry, `bash -c <line>` in the workspace root, with the same
   inline step `expect` evaluation. Ordering is deterministic: all `scripts` first, then all `run`
   lines. Execution stops at the first failing step. Timeout/cancel always fails the step without
   evaluating its `expect`.
8. **Task expectation** — after every declared step succeeded, evaluate task `expect` (if any)
   against the per-stream normalized output of the declared steps (output-only).
9. **Preserve failure log** — on failure, write the complete normalized transcript to
   `<runDir>/logs/smokehouse.log` and (unless `--no-output`)
   `<outDir>/<slug>/smokehouse.log` before cleanup, independent of `--keep`, and log the saved path.
10. **Collect artifacts** — for each `artifacts` entry that exists in the execution workdir, copy it
    to `<outDir>/<slug>/<entry>` (structure preserved). Missing paths are skipped with a log line;
    copy errors are warnings and never change the run result. Collection happens on success **and**
    failure, before cleanup. With `--no-output` collection is skipped (`artifacts: output disabled, skipped`)
    and `$SMOKE_OUT` points at a throwaway dir inside the run workspace. Everything copied into
    `$SMOKE_OUT` is normalized for host manageability (see invariants).
11. **Teardown and cleanup** — kill the run's process group, then delete the run temp directory
    unless `--keep`.

After all runs, the summary is printed in planned order and the CLI exits `0` only if every run
passed. `timeoutMs` caps each spawned command (`npm install`, each script, each `run` line): on
timeout the whole process group is SIGTERM'd, then SIGKILL'd after a grace period, and the run
fails. A failed run never stops the remaining runs.

## Environment and process contract

- Orchestrator spawns (availability probes, `fnm install`, package-manager provisioning) receive the
  full ambient environment of the CLI process plus required overrides — never a partial env (a child
  env without `PATH` cannot resolve [fnm](https://github.com/Schniz/fnm)). Run commands receive the
  environment composed by `createRunEnv`; the fnm wrapper does not merge the ambient env back, so
  unset names stay unset.
- Run env composition order and runner-provided variables are documented in the
  [Environment reference](../../reference/environment.md#runner-variables). Manager specifics: Yarn
  runs force `YARN_NODE_LINKER=node-modules`, the global cache, non-immutable installs and (with
  `ignoreScripts`) `YARN_ENABLE_SCRIPTS=false`; pnpm runs set `XDG_DATA_HOME` under the cache
  volume. Every command is spawned as `fnm exec --using=<resolved version> -- <cmd>` with
  `FNM_DIR` and `FNM_LOGLEVEL=error`.
- Commands run in their own process group; stdout and stderr are captured per stream for `expect`
  and the transcript. Timeout sends SIGTERM to the group, waits a grace period, then SIGKILL;
  leftover children are reaped on exit. The `AbortSignal` flows from `cli.ts` (SIGINT → 130,
  SIGTERM → 143) through `RunnerDeps.signal` into command options: the active group is terminated,
  remaining runs are skipped, the workspace is cleaned up and the CLI exits 130/143.
- No globals are injected into examples: no `smoke.done()`, no page objects, no browser contract.
  Browser tests are the example's own tooling; the images only ship Chromium system libraries.

## Console output internals

Formats, log levels and the failure block are user-facing and owned by the
[CLI reference](../../reference/cli.md#output-and-log-levels). Implementation notes:

- `src/runner/loglevel.ts` resolves levels per scope (CLI/`SMOKE_LOG` → step → task → global →
  `compact`); the invocation level overrides every manifest layer in both directions.
- `src/runner/reporter.ts` renders the header, step echo, bounded preview or verbose gutter (line
  buffered across chunks, pending line flushed at step boundaries), rendered `expect` checks,
  `PASS`/`FAIL`, the failure block and excerpt truncation. `reporter.info` gates informational
  one-liners (`backend:`, `SKIP`, `artifacts:`, `config: using`); warnings stay on the `Logger`.
  `Logger.line` stays one line per call — the reporter splits output. Colours appear only for the
  built-in console logger on a TTY without `NO_COLOR`.
- `RunStepFailure` (`src/runner/failure.ts`: config location, step kind/index/command, assertion
  path, stream, exit code, output buffers, transcript path) is thrown by step helpers →
  `RunResult.failure` → `RunOutcome.failure`, from which `RunFailureInfo` renders the failure block.
- A quiet run with an escalated step still prints its frame so elevated lines stay anchored. When
  runs can overlap (concurrency > 1 or several backend groups) every run-scoped line carries a
  padded `[<task>@node<version>]` prefix computed once in `runSmoke` and passed as
  `BackendExecuteOptions.runTag`.
- The failure transcript is saved regardless of `--keep`; write errors warn and never mask the run
  error.
