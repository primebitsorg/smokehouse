# Help

## FAQ

**Does smokehouse replace my tests, typecheck or linters?**
No. Keep unit tests, typecheck, linters, [publint](https://publint.dev/) and
[arethetypeswrong](https://github.com/arethetypeswrong/arethetypeswrong.github.io); run smokehouse
after them, on the artifact you are about to publish. See [Philosophy](philosophy.md#what-smokehouse-is-not).

**Why not just Docker and a Makefile?**
You can approximate it; the difference is what a run can see (the installed tarball in a fresh
consumer workspace) and not maintaining a release harness per repository. See
[Philosophy](philosophy.md#the-gap-smokehouse-closes) and [Docker guide](guides/docker.md).

**Do I have to install a container runtime?**
No. The host backend needs Node.js 22.12+ with `fnm`, `bash` and `tar`; otherwise use the Docker
image ([Docker guide](guides/docker.md)) or the container backend
([Container backend guide](guides/containers.md)).

**Do I have to publish a prerelease to the registry?**
No. Smokehouse installs your local `npm pack` archive as a `file:` dependency (or a global prefix).

**Which backend is used when I configure nothing?**
The first available built-in one: `host`, then `container` — chosen once per invocation and logged.
See [Concepts → Backends and isolation](concepts.md#backends-and-isolation).

**Why did a task run twice?**
The manifest expands runs over `matrix × node × pm × peers`; each combination is one run. Check the
run labels and the manifest's `node`/`pm`/`peers`/`matrix` values.

**Does it work on Windows?**
No — the images and the container backend are Linux containers; the host backend needs `bash` and
`fnm`.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `no usable execution backend (checked: host, container)` | Neither backend is available. Install [fnm](https://github.com/Schniz/fnm) (`bash` and `tar` are also required) for the host backend, or a rootless [Podman](https://podman.io/)/[Docker](https://www.docker.com/) runtime; the error lists each candidate's reason and install hint |
| Config error naming `out` or `runs` path | The output/workspace directory is not writable. Point `--out`/`--runs` (or `SMOKE_OUT`/`SMOKE_RUNS`) at a writable location |
| Image pull or build failure | The error names the image reference with fixes: `podman login`/`docker login`, set `environment.image` or `containerfile`, or install `fnm` to use the host backend |
| `network: none` run fails to install Node.js or pnpm | With `cache: false`, provisioning happens inside the task container and needs network; enable cache (provisioning container keeps the default network) or use an image that already provides the toolchain |
| Fixed port already in use | The host backend runs on your machine serially; use the container backend (`concurrency` > 1 is safe there because each run has its own network namespace) |
| Example cannot find a repo file in a container run | Only the task's `dir` and explicit `mounts` are visible; add a mount or move the file into the example |
| Artifact missing from `$SMOKE_OUT` | `artifacts` paths are relative to the run workspace (the copy of `dir`, not your repo); missing paths are skipped with a log line. Use `--no-output` only when you do not need artifacts |
| A run timed out | `timeoutMs` (default 120000) caps every command individually — install, each script and each `run` line. Raise it for heavy installs or browser downloads |
| Need the full output of a failure | It is saved untruncated as `smokehouse.log` in the run `logs/` dir and `$SMOKE_OUT/<run>/`; the failure block prints its path |
| Editor rejects a manifest key that exists | The JSON Schema is strict and version-paired; refresh the directive to your smokehouse version ([Editor schema](guides/editor-schema.md)) |

## Limitations

- The Docker images and the container backend are Linux containers only. The host backend runs
  wherever Node.js 22+, `fnm`, `bash` and `tar` are available.
- The container backend requires a rootless runtime: rootless Podman (or explicit `runtime: docker`)
  on the host/CI runner, or the nested compose setup — where cgroups are disabled and `limits:` is
  unsupported.
- Steps inside one run are sequential (`scripts`, then `run`); concurrency is per backend — `host`
  is serial (`concurrency: 1`), `container` supports a number or `auto`.
- Services (databases, queues) are out of scope: background processes belong to the example's own
  scripts; run real services in your own compose if a scenario needs them.
- No task types, page contract or services DSL; the example project owns how it builds, serves and
  drives a browser.
- JS/TS configs execute project code inside the smokehouse CLI process (trusted source directory).
