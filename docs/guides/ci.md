# CI

Smokehouse is one step in your pipeline, run **after** unit tests, typecheck, linters and static
packaging checks, **before** `npm publish`. It exits `0` only if every run passed and `1` otherwise;
a failed run never stops the remaining runs ([Philosophy](../philosophy.md#what-smokehouse-is-not)).

## What a CI step needs

1. Build the tarball (`npm pack --pack-destination smoke/artifacts`, or move the archive where
   `packages:` points).
2. Provide smokehouse and a backend:
   - `npm install -g smokehouse` with Node.js 22.12+ and [fnm](https://github.com/Schniz/fnm),
     `bash`, `tar` for the host backend; or
   - the prebuilt CLI image pinned to an exact version ([Docker guide](docker.md)); or
   - the container backend with a usable rootless [Podman](https://podman.io/) or
     [Docker](https://www.docker.com/) runtime ([Container backend guide](containers.md)).
3. Run `smokehouse` (or the programmatic API — see below).

Minimal GitHub Actions step using the Docker image:

```yaml
- name: Smoke test the packed tarball
  run: |
    npm pack --pack-destination smoke/artifacts
    docker run --rm \
      -v "$PWD:/mnt/smokehouse/src:ro" \
      -v "$PWD/out:/mnt/smokehouse/out" \
      -v smokehouse-fnm:/var/cache/smokehouse/fnm \
      -v smokehouse-npm:/var/cache/smokehouse/npm \
      -v smokehouse-cache:/var/cache/smokehouse/xdg \
      ghcr.io/primebitsorg/smokehouse:<version>
```

## Practical notes

- **Pin exact versions** (image tag `X.Y.Z`, npm version) so new releases do not change your gate
  silently. `:latest` is fine only if you want the newest stable release.
- **Cache downloads**: mount the cache volumes listed in
  [Docker guide → Cache volumes](docker.md#cache-volumes) (`/var/cache/smokehouse/{fnm,npm,xdg,pm,browsers}`).
  Workspaces under `/tmp/smokehouse` are intentionally ephemeral and never cached.
- **Keep artifacts**: declared `artifacts:` (reports, traces) and any failed run's `smokehouse.log`
  are copied to `$SMOKE_OUT/<run>/` on success and failure — upload `out/` when a step fails.
  `--no-output` skips persistent output entirely.
- **Prefer smokehouse's own matrix** (`node`, `pm`, `peers`, `matrix`) inside one invocation over
  fanning out CI jobs: it resolves versions once, reuses downloads and reports one summary. Use
  `--task <name>` to shard by task when needed.
- **Quiet logs**: set `log: quiet` at the manifest top level (or pass `--quiet` / `SMOKE_LOG=quiet`)
  for summary-only output; `--verbose` streams everything when debugging
  ([CLI reference → Output](../reference/cli.md#output-and-log-levels)).
- **Backend in CI**: the host backend needs `fnm` on the runner; the container backend needs
  rootless Podman or Docker and gives isolation and parallel runs — pick per runner capability,
  or rely on auto-selection.
- **Programmatic use**: `runSmokehouse` from the npm package lets a release script or CI job shard
  runs, emit custom annotations or inspect `{ outcomes, summary, ok }`
  ([API reference](../reference/api.md)).

## Where smokehouse stops

It does not publish your package, tag releases, or replace your other checks; it only answers
"does the archive a user installs actually work on the versions I claim?".
