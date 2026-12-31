# Backends and containers

User-level behavior — the two built-in backends, auto-selection order and the isolation comparison —
is owned by [Concepts → Backends and isolation](../../concepts.md#backends-and-isolation);
configuration syntax is in the [Container backend guide](../../guides/containers.md) and the
[Manifest reference](../../reference/manifest.md#backends-and-policy). This page covers how those
rules are implemented.

## Policy resolution

`src/policy.ts` builds effective backend configs from scopes: built-in defaults (`host` and
`container`; a declared `backends.container` overrides the built-in container config) → global
`policy` → task `backend`/`overrides`.

- Overrides shallow-replace top-level keys (nested `environment`, `limits`, `cache` are replaced
  wholesale). Selecting the same backend keeps inherited overrides; switching to a different
  backend starts from that definition and drops them.
- Every scope is validated, so an invalid policy override fails even when tasks switch away.
- The effective backend is identified by a config key derived from its name and normalized config —
  runs are grouped by that key.
- Tasks with no backend selection and no overrides are marked implicit; explicit selections skip
  auto-selection.

## Auto-selection and availability

- `src/backends/backendfactory.ts` holds `DEFAULT_BACKEND_PREFERENCE` (`['host', 'container']`).
  For implicit tasks the runner asks each candidate through `RunnerBackend.checkAvailability` once
  per invocation and uses the first available one, logged as `backend: <name> (auto-selected)`; the
  built-in `container` backend uses `runtime: auto`.
- Availability is owned by each backend: `host` checks `fnm`, `bash` and `tar` on `PATH` (Node.js
  itself comes from the CLI runtime); `container` reuses the runtime probe (usable rootless Podman,
  or Docker, per `runtime`). Both `prepare` methods gate on the same check, so explicitly selected
  backends get the same remediation text.
- With no usable candidate the run fails before any task with a `ConfigError` listing every
  candidate's reason and `Install:` guidance. There is no fallback after selection.
- Skipped candidates log `backend: host unavailable: …` before the selection line.

## Scheduling

`src/runner/runner.ts` groups runs by effective backend config, creates one backend instance per
group, calls `prepare` once per group, then runs a worker pool bounded by that config's
`concurrency` (`auto` = `availableParallelism()`). Outcomes are stored at their planned index so the
summary stays in declaration order regardless of completion order. Failures are isolated; abort
broadcasts to all backends and `dispose` always runs. Provenance (name, kind, runtime, config key,
image data) is recorded on `RunOutcome.provenance`; the `backend: backend <name>, kind …` line is
emitted only for explicit backend config.

## Host backend

`src/backends/hostbackend.ts` executes the shared lifecycle directly in the CLI environment:
availability check, `prepare` (deduped `fnm install` for resolved Node versions, pnpm/Yarn prefix
provisioning), per-run lifecycle, artifacts and cleanup. It is serial-only (`concurrency: 1`) and
rejects container-only options. Runs get a fresh workspace, but share the CLI user's filesystem,
network and processes (see [Concepts](../../concepts.md#isolation-what-a-run-can-actually-see)).

## Container backend internals

`src/containerbackend.ts` with `src/containerruntime.ts`, `src/containerdefaults.ts`,
`src/session/session.ts`, `src/session/reaper.ts` and `src/session/reaper-entry.ts`.

### Runtime adapter

- `ContainerRuntime` contract plus a Podman/Docker CLI adapter: probe (`info --format json`), images,
  volumes, containers, exec, copy, labels.
- `runtime: podman` requires rootless Podman; `docker` uses Docker; `auto` probes Podman then Docker
  for real usability and never falls back to the host. Network defaults are `pasta` (Podman) and
  `bridge` (Docker); Podman rejects `network: bridge`, Docker rejects `network: pasta`.
- Environment: `environment.image` is pulled when missing; `containerfile` + `context` +
  `buildArgs` is built once per effective config into a local
  `localhost/smokehouse-env:<configKey>` tag (fully qualified because Podman prefixes unqualified
  local build tags with `localhost/`). Resolved image id/digest go into provenance.

### Per-run flow

1. Host stages `<runDir>/container/{work,stubs}` mirroring the container workspace (with `file:`
   refs pointing at container paths).
2. Create a container: `/bin/sleep infinity`, read-write ephemeral layer, `--cap-drop=ALL`,
   `--security-opt=no-new-privileges`, `shm-size 1g`, configured limits, labels.
3. Copy `<runDir>/container` to `/tmp/smokehouse` in one `cp` before start (Podman cannot create a
   missing nested destination parent; `/tmp` always exists).
4. Start it and run lifecycle steps through `exec` (`fnm exec --using=<node> -- <cmd>`) with a
   constructed container env allowlist: `PATH` = image's `PATH` plus workspace bins,
   `HOME=/tmp/smokehouse/home`, `FNM_DIR`, `XDG_CACHE_HOME`, `npm_config_cache`,
   `PLAYWRIGHT_BROWSERS_PATH`, manager vars and `SMOKE_*`; `SMOKE_WORK` = `SMOKE_SRC` =
   `/tmp/smokehouse/work`, `SMOKE_OUT` = `/tmp/smokehouse/out`.
5. Stream output into the host transcript, evaluate `expect` on the host, write the failure log on
   the host, copy declared artifacts out of the container (missing skipped, copy errors warn).
6. Always remove the container: `kill` → `rm -f` (PID 1 is `/bin/sleep infinity`, which ignores
   SIGTERM, so a graceful `stop` would only burn its grace period). `--keep` exports the container
   workdir to the host run temp dir first; containers are never kept.

### Mounts and cache

- Only the per-run host dirs at `/tmp/smokehouse/{out,global,home}`, named cache volumes at their
  configured container paths, and user `mounts` (named volume or `--src`-relative host bind, optional
  `readOnly`). No source, workspace, CLI, socket or host-home mounts.
- Cache volumes are named runtime volumes labeled `io.smokehouse.cache*`/`managed`, named from the
  effective config key plus an image key per cache kind (`fnm`, `pm`, `npm`, `xdg`, `browsers`). The
  image key is the image id/digest for registry images and a hash of Containerfile, build args and
  context for locally built environments, so identical builds keep the same cache volumes.
- With caching enabled, a short-lived provisioning container runs `fnm install <version>` per unique
  Node version and pnpm/Yarn prefix installs into the cache volumes once per group before runs; with
  `cache: false` (`--no-cache`) each run container provisions its own toolchain. `--flush-cache`
  removes the environment's labeled cache volumes first.

### Session, GC and reaper

- Each invocation creates a session UUID, a `0700` session directory under
  `$XDG_RUNTIME_DIR/smokehouse-sessions` (or tmpdir) with an exclusive lock and an atomically
  rewritten journal. Container names and labels carry session, owner pid, boot id and run slug.
- Startup GC removes only smokehouse-labeled containers from dead, rebooted or lockless sessions.
- A detached reaper process — launched from the dedicated `dist/reaper.js` bundle — cleans session
  containers if the parent dies. Abort kills and removes active containers.
- Output copied to `$SMOKE_OUT` is normalized for host manageability: chowned to the `out` directory
  owner when smokehouse has privileges, otherwise directories are made world-writable (rootless
  nested Podman, uid 2000).

### Nested mode

The repo's `nested` compose service runs the CLI image as the non-root `smoke` user (uid/gid 2000)
with only `seccomp=unconfined`, `apparmor=unconfined`, `systempaths=unconfined` and `/dev/fuse` +
`/dev/net/tun` exposed — no Docker socket, no added capabilities, no privileged mode. The CLI image
carries rootless Podman (`uidmap` with file capabilities, `fuse-overlayfs`, `passt`, `buildah`) and
Chromium system libraries. Cgroups are disabled there, so `limits:` is unsupported, and the worker
task image cannot run nested Podman by design.
