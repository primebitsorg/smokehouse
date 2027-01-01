# Getting started

## Install and requirements

```sh
npm install --save-dev smokehouse   # or install globally: npm install -g smokehouse
```

- The CLI needs Node.js 22.12+.
- The **host** backend additionally needs [fnm](https://github.com/Schniz/fnm), `bash` and `tar` on
  `PATH`. It runs examples directly in your environment — fresh temp directory, but your OS user,
  filesystem and network (see [Concepts](concepts.md#isolation-what-a-run-can-actually-see)).
- The **container** backend needs a usable rootless [Podman](https://podman.io/) (or explicit
  `runtime: docker`, or `runtime: auto` — see [Container backend guide](guides/containers.md)).
- Or skip both: run the prebuilt image with Node.js, fnm, Podman and Chromium system libraries
  ([Docker guide](guides/docker.md)).

Smokehouse picks the first available built-in backend automatically (`host`, then `container`) and
logs the choice. For the concepts behind this, read [Concepts](concepts.md).

## 1. Create a manifest

```sh
npx smokehouse init
```

This writes a commented starter `smoke.config.yml` — Node.js `lts` across `npm` and `pnpm`, one
placeholder task (`node --version`) and a version-pinned `# yaml-language-server: $schema=…`
directive so editors validate and autocomplete the manifest. It never overwrites an existing file;
`--config <path>` writes it somewhere else.

## 2. Build the tarball you will publish

```sh
npm pack                       # → my-lib-1.2.3.tgz
mkdir -p smoke/artifacts
mv my-lib-1.2.3.tgz smoke/artifacts/
```

Keep the `npm pack` step in your release script: smokehouse installs this exact archive, so it must
be rebuilt before a run. `packages[].file` is a path relative to the source root (`--src`).

## 3. Write a first example

An example is a normal project that consumes your package like a user would. A minimal one is just
a directory with a script:

```
.
├── smoke.config.yml
└── smoke/
    ├── artifacts/my-lib-1.2.3.tgz
    └── project/
        ├── package.json
        └── tests/
            ├── esm.mjs        # `node tests/esm.mjs`
            └── legacy.cjs     # `node tests/legacy.cjs`
```

```json
{
  "private": true,
  "type": "module",
  "scripts": { "esm": "node tests/esm.mjs", "cjs": "node tests/legacy.cjs" }
}
```

Declare the task in `smoke.config.yml`:

```yaml
node:                          # Node specs: numeric, 'lts' (all active LTS lines) or 'latest'
  - lts
  - 22

packages:                      # stub tarballs installed into every run
  - smoke/artifacts/my-lib-1.2.3.tgz

tasks:
  - name: modules
    dir: smoke/project         # copied into a fresh workspace for every run
    scripts:                   # npm run <name> steps, in order
      - esm
      - cjs
    run:
      - command: node tests/esm.mjs
        expect:
          contains: "ok"
    artifacts:                 # copied to $SMOKE_OUT/<run>/ on success and failure
      - test-results
```

Notes:

- `scripts` are `npm run <name>` steps; `run` are `bash -c` lines after them. At least one is
  required. Steps stop at the first failure.
- `expect:` asserts on captured output and exit codes; a step without `exitCode` must exit `0`.
  Grammar: [Expect reference](reference/expect.md).
- The package is installed into the example's `package.json` automatically (dependencies +
  package-manager overrides). An `install: global` package instead exposes its `bin` on `PATH`.
  Details: [npm packages guide](guides/npm-packages.md).

## 4. Run it

```sh
npx smokehouse
```

Without flags smokehouse tests the current directory: the manifest is discovered there, runs read
your repo through `$SMOKE_SRC`, and output lands in `.smokehouse/out` — add `.smokehouse/` to
`.gitignore`. Run workspaces live under the OS temp directory (`<tmpdir>/smokehouse`) and are
removed after each run (`--keep` retains them).

Useful flags while starting out (full list: [CLI reference](reference/cli.md)):

- `--task <name>` runs a single task;
- `--verbose` / `--quiet` / `--log <level>` choose how much of each run is printed;
- `--debug` prints every intermediate step with its duration;
- `--src`, `--out`, `--runs` (or `SMOKE_SRC`, `SMOKE_OUT`, `SMOKE_RUNS`) override paths;
- `--no-output` skips artifact collection and creates no persistent output directory.

A compact run looks like this (one block per run, then a summary):

```
backend: host (auto-selected)

==> modules @ node v22.20.0 (Jod) · npm@10.9.2
  $ node tests/esm.mjs
    │ ok: my-lib works
    ✓ contains "ok"
PASS modules @ node v22.20.0 (Jod) · npm@10.9.2 (0.3s)

Summary: 1 passed, 0 failed (of 1) in 0.4s
```

Failed runs print a failure block (config location, step, failing assertion or exit code, an
excerpt and the `transcript:` path) and the summary lists them under `Failed:`. Output shapes and
log-level precedence: [CLI reference](reference/cli.md#output-and-log-levels).

## Next steps

- [npm packages guide](guides/npm-packages.md) — install modes, multiple tarballs, Node/pm/peer/matrix
  combinations, and which scenarios are worth testing.
- [Concepts](concepts.md) — how runs, workspaces, backends and isolation work.
- [Guides](guides/docker.md) — Docker, containers, HTTP servers, browsers, CI, editor schema.
- [Reference](reference/manifest.md) — every manifest field and default.
