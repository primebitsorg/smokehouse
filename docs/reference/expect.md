# Expect reference

`expect:` asserts on the output and exit status of a step or a task. It is available on step
objects (`{ command, expect }`, `{ script, expect }`) and at task level (output of all declared
steps). It never needs shell `grep` plumbing.

## Grammar

One node is a strict object with **exactly one assertion key** plus an optional leaf modifier:

- Groups: `all: [<expr>, ...]`, `anyOf: [<expr>, ...]` (non-empty lists), `not: <expr>`. Groups nest
  arbitrarily.
- Output leaves: `contains`, `notContains` (literal substrings) and `matches`, `notMatches` (a regex
  string or `{ pattern, flags? }`). Each accepts `stream: stdout | stderr | combined` (default
  `combined`).
- Step-only leaf: `exitCode: <code>` where `<code>` is a non-negative integer or `nonZero` (any
  status `>= 1`). Not allowed at task level.

Regex flags are `i`, `m`, `s`, `u`, `v`; duplicates and `g`/`y`/`d` are rejected, as is combining
`u` and `v`. Matcher strings support `${{ env.NAME }}`, `${{ vars.NAME }}` and
`${{ matrix.NAME }}` templates plus the `$${{` escape
([Environment reference](environment.md#template-namespaces)).

```yaml
tasks:
  - name: tools
    expect:                       # task-level: output-only, after every step succeeded
      all:
        - contains: "v${{ env.SMOKE_NODE_VERSION }}"
        - anyOf:
            - contains: "${{ env.SMOKE_PM_VERSION }}"
            - matches:
                pattern: "^node v"
                flags: i
    run:
      - command: node --version
        expect:
          matches:
            pattern: "^v${{ env.SMOKE_NODE_VERSION }}$"
            flags: m
      - command: my-cli check
        expect:
          all:
            - exitCode: 1            # expects a failure without failing the run
            - contains: "invalid"
              stream: stderr
```

## Evaluation and streams

- Every command's stdout and stderr are captured separately and combined in arrival order, then
  normalized per stream (ANSI escapes stripped, `\r\n` → `\n`).
- **Step `expect`** is evaluated immediately after the step against that step's buffers and exit
  status. Failure fails the run and skips the remaining steps.
- **Task `expect`** runs after every declared step succeeded and sees the per-stream concatenation
  of all declared steps (`scripts` then `run`). Install output is not part of task `expect`, and
  task-level `exitCode` leaves are invalid by construction.
- **Exit code rule:** a tree with no `exitCode` leaf requires the step to exit `0` (implicit check
  reported at `<root>.exitCode`). A tree with any `exitCode` leaf defines the exit expectation and a
  non-zero exit can pass.
- Timeout or cancel always fails the step without evaluating `expect`.

## Failure messages

Assertion failures are ordinary run failures; the failure block prints the failing path and
constraint, for example:

- `Assertion failed at expect.all[0].contains: output does not contain "v22.20.0"`
- stream-scoped: `stderr does not contain "Warning"`, `stdout matches …`
- exit: `exit code is 1, expected 0`, `expected a non-zero status`

Paths are rooted at `expect`, `scripts[i].expect` or `run[i].expect`. Config errors include
nearest-name suggestions (`Did you mean "contains"?`) and rewrite hints: wrap multiple assertion keys
in an `all` group, move `stream` onto an output leaf, attach `exitCode` to a step. The same grammar
backing types and the generated JSON Schema is described in
[Editor schema](../guides/editor-schema.md#what-the-schema-covers).

## What you see on success

The compact log renders the step's `expect` tree after the step (`✓ contains "v22.20.0"`,
`all` flattened, `anyOf`/`not` nested, max 3 items + `+N more`); task-level `expect` prints
`✓ task expect: …` after the last step. Output shapes and log levels: [CLI reference](cli.md#output-and-log-levels).
