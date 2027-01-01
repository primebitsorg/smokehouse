# Container backend

The `container` backend runs each run inside its own ephemeral rootless container with an isolated
filesystem, network namespace and PID/IPC/UTS namespaces. Use it when you want real isolation,
concurrent runs, or a clean Linux environment that does not depend on the host toolchain. The
model and the host-vs-container isolation comparison are in
[Concepts → Backends and isolation](../concepts.md#backends-and-isolation).

## Selecting it

```yaml
policy:
  backend: container        # or a declared backend name
```

Without any selection smokehouse auto-selects the first available backend (`host`, then
`container`) once per invocation and logs the choice; a task `backend:` overrides the policy for
that task. There is no fallback after selection.

## Declaring a backend

```yaml
backends:
  containers:
    type: container
    runtime: podman            # podman (default) | docker | auto
    concurrency: 4             # number >= 1 | auto (= availableParallelism); default 1
    environment:
      image: ghcr.io/primebitsorg/smokehouse-worker:latest
      # or build a local image:
      # containerfile: smoke/Containerfile
      # context: smoke
      # buildArgs:
      #   NODE_IMAGE: node:24
    network: pasta             # podman: pasta | none; docker: bridge | none
    limits:
      memory: 4g
      cpus: 2
      pids: 512
    cache:                     # default: enabled with these container paths
      fnm: /var/cache/smokehouse/fnm
      pm: /var/cache/smokehouse/pm
      npm: /var/cache/smokehouse/npm
      xdg: /var/cache/smokehouse/xdg
      browsers: /var/cache/smokehouse/browsers
    # cache: false
    mounts: []                 # extra volumes / --src-relative host binds

policy:
  backend: containers
  overrides: {}                # partial backend config, shallow top-level replacement
```

- `host` is a reserved backend name; `container` is the built-in container backend — declaring
  `backends.container` overrides its defaults for both explicit selection and auto-selection.
- `runtime`: `podman` requires rootless Podman; `docker` uses Docker; `auto` probes Podman then
  Docker. Podman rejects `network: bridge`, Docker rejects `network: pasta`.
- `environment`: either a registry image (pulled if missing) or `containerfile` + `context` +
  `buildArgs` (built once per effective config). Default image is the worker image. Pull/build
  failures name the image ref with remediation hints (registry login, image/containerfile,
  installing fnm to use the host backend).
- `limits` and non-default `network`/`mounts`/`concurrency` are validated per backend: host rejects
  container-only options and `concurrency > 1`; container path idioms must be absolute container
  paths under `/tmp`, `/var`, `/home`, `/root`, `/srv`, `/mnt`, `/opt`, `/etc`, `/usr` or `/run`
  and must not overlap each other or the workspace.

## What the container sees

- The run workspace is staged on the host, copied into the container as `/tmp/smokehouse/work`
  (`SMOKE_SRC` and `SMOKE_WORK` point there) with stubs under `/tmp/smokehouse/stubs`.
- Bind-mounted per-run directories: `/tmp/smokehouse/out` (`SMOKE_OUT`), `/tmp/smokehouse/global`
  and `/tmp/smokehouse/home` (`HOME`), plus cache volumes at their configured paths and your
  `mounts` (named volume or `--src`-relative host bind, optional `readOnly`).
- **Your source tree is not mounted.** An example that needs repo files outside its task directory
  must add a `mount:` for them. Declared artifacts and the failure transcript are copied out of the
  container after the run (missing paths skipped, copy errors warn).
- `network: none` isolates task containers; the cache-enabled provisioning container keeps the
  runtime default network to install Node.js and package managers. With `cache: false` provisioning
  happens in the task container, so a `network: none` task needs an image that already provides the
  requested toolchain.

## Cache

Container caches are named runtime volumes at the paths above, labeled and named from the
effective backend config and environment image, so identical setups reuse them. Disable with
`cache: false` or `--no-cache`; remove an environment's cache volumes first with `--flush-cache`.
With caching enabled, a short-lived provisioning container installs each requested Node version and
pnpm/Yarn prefix once per backend group before runs; with `cache: false` every run container
provisions itself.

## Lifecycle and safety

- Every container is removed after its run (`--keep` exports the workdir to the host run temp dir
  first; containers are never kept).
- A per-invocation session (lock, journal, labeled containers) plus a startup GC and a
  parent-death reaper clean up containers from dead or rebooted sessions; abort kills and removes
  active containers.
- Run output copied into `$SMOKE_OUT` is normalized so the host user can always delete it
  (chowned when smokehouse runs with privileges, world-writable directories under rootless Podman).

## Nested mode

To run the container backend *inside* the smokehouse Docker image (the repo's `nested` compose
service), the CLI image uses rootless Podman as a non-root user with only seccomp/AppArmor/
systempaths relaxations and `/dev/fuse` + `/dev/net/tun` — no Docker socket, no added capabilities,
no privileged mode. Requirements and limits:

- the host must allow unprivileged user namespaces and provide those device nodes (Linux host);
- cgroups are disabled inside that service, so `limits:` is unsupported there;
- the worker task image cannot run nested Podman by design (`--cap-drop=ALL` +
  `--security-opt=no-new-privileges` breaks rootless uid mapping).

See the [repo compose file](https://github.com/primebitsorg/smokehouse/blob/main/compose.yml) and
`examples/e2e/container-backend/` for working manifests covering images, Containerfiles, mounts,
network, matrix and concurrency.
