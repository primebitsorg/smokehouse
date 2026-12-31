# Docker

Two images are published to GitHub Container Registry with the same tag scheme: the **CLI** image
runs smokehouse; the **worker** image is the default task environment for the `container` backend.

## Run the CLI image

The CLI image bundles Node.js, [fnm](https://github.com/Schniz/fnm), rootless
[Podman](https://podman.io/) (for nested container-backend runs) and Chromium system libraries
(browser binaries are installed by browser examples on demand). It exports
`SMOKE_SRC=/mnt/smokehouse/src`, `SMOKE_OUT=/mnt/smokehouse/out` and `SMOKE_RUNS=/tmp/smokehouse`
for its mounts:

```sh
docker run --rm \
  -v "$PWD:/mnt/smokehouse/src:ro" \
  -v "$PWD/out:/mnt/smokehouse/out" \
  -v smokehouse-fnm:/var/cache/smokehouse/fnm \
  -v smokehouse-npm:/var/cache/smokehouse/npm \
  -v smokehouse-cache:/var/cache/smokehouse/xdg \
  ghcr.io/primebitsorg/smokehouse:<version>
```

Pin an exact version in CI; use `:latest` to always get the newest stable release.

## Compose recipe

Put this `compose.yml` next to your `smoke.config.yml`:

```yaml
services:
  smoke:
    image: ghcr.io/primebitsorg/smokehouse:<version>
    volumes:
      - .:/mnt/smokehouse/src:ro
      - ./out:/mnt/smokehouse/out
      - smoke-fnm:/var/cache/smokehouse/fnm
      - smoke-npm:/var/cache/smokehouse/npm
      - smoke-cache:/var/cache/smokehouse/xdg

volumes:
  smoke-fnm:
  smoke-npm:
  smoke-cache:
```

```sh
docker compose run --rm smoke
```

The command exits with the runner's exit code (`0` when every run passed).

## Cache volumes

Mount these named volumes to keep repeat runs fast:

| Container path | Holds |
| --- | --- |
| `/var/cache/smokehouse/fnm` | Installed Node.js versions (`FNM_DIR`) |
| `/var/cache/smokehouse/npm` | npm download cache (`npm_config_cache`) |
| `/var/cache/smokehouse/xdg` | Misc XDG cache (`XDG_CACHE_HOME`) |
| `/var/cache/smokehouse/pm` | pnpm/Yarn prefixes (`SMOKE_PM_DIR`) |
| `/var/cache/smokehouse/browsers` | Playwright browsers (`PLAYWRIGHT_BROWSERS_PATH`) |

Run temp directories (`/tmp/smokehouse/<run>` with `workdir/`, `stubs/`, `global/`, `logs/`) are
**not** cached — they are created and deleted for every run on purpose. The source mount is
read-only; `/mnt/smokehouse/out` receives declared artifacts and failure logs. See
[Concepts → Runs are ephemeral](../concepts.md#runs-are-ephemeral) for the workspace model.

## Image tags

| Tag | Meaning | Moves? |
| --- | --- | --- |
| `latest` | Newest stable release — never a PR build | on each release |
| `X.Y.Z` (e.g. `1.0.0`) | Exact release version — pin this in CI | never |
| `X.Y`, `X` | Floating minor / major release lines | on each release |
| `dev` | Newest published image of any kind, including PR previews — do not pin | every publish |
| `pr-<number>` | Preview built from that pull request | on each push to the PR |
| `pr-<number>-<sha>` | Preview pinned to one commit of that PR | never |

Tags apply to both `ghcr.io/primebitsorg/smokehouse` (CLI) and
`ghcr.io/primebitsorg/smokehouse-worker` (worker).

## Images at a glance

| Image | Repository | Contents and role |
| --- | --- | --- |
| CLI | `ghcr.io/primebitsorg/smokehouse` | `smokehouse`, Node.js, fnm, rootless Podman, Chromium system libraries. Used by `docker run`, CI and end users |
| Worker | `ghcr.io/primebitsorg/smokehouse-worker` | Default task environment for the `container` backend: Debian slim, fnm, Chromium system libraries. No Node.js, no smokehouse, no Podman — the CLI drives it via `exec` |

## Running the container backend inside Docker

The CLI image already carries rootless Podman; the repo's `nested` compose service demonstrates
running the container backend inside a container (non-root user, no Docker socket, only seccomp /
AppArmor relaxations and `/dev/fuse` + `/dev/net/tun`). Limitations there (cgroups disabled, so
`limits:` is unsupported) are described in the [Container backend guide](containers.md#nested-mode).
