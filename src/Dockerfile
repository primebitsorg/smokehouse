# syntax=docker/dockerfile:1

# smokehouse CLI image (ghcr.io/primebitsorg/smokehouse): the runner itself,
# rootless Podman for nested container-backend runs, and the Chromium system
# libraries needed by browser examples. No browser binaries are bundled: each
# example installs the browser matching its own @playwright/test version via
# its `pretest` hook into the cached PLAYWRIGHT_BROWSERS_PATH volume.
FROM node:26-trixie-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
	npm ci --no-audit --no-fund

COPY tsconfig.json tsdown.config.ts ./
COPY src ./src
COPY scripts ./scripts

# Build and pack the package; the runtime stage installs this tarball like a
# consumer would, so the image exercises the published artifact layout and bin.
RUN npm run build \
	&& mkdir -p /tmp/pack \
	&& npm pack --pack-destination /tmp/pack

FROM node:26-trixie-slim AS runtime

ARG FNM_VERSION=v1.39.0
ARG PLAYWRIGHT_VERSION=1.66.1

# Shell/tooling for the runner plus rootless Podman for nested runs: `passt`
# provides the `pasta` network backend, `netavark`/`aardvark-dns` the default
# network stack, `fuse-overlayfs` the rootless storage driver, `uidmap` the
# newuidmap/newgidmap helpers and `buildah` builds
# `environment.containerfile` environments.
RUN apt-get update \
	&& apt-get install -y --no-install-recommends \
		bash \
		ca-certificates \
		curl \
		git \
		procps \
		tar \
		xz-utils \
		unzip \
		podman \
		conmon \
		crun \
		netavark \
		aardvark-dns \
		buildah \
		catatonit \
		passt \
		fuse-overlayfs \
		uidmap \
		libcap2-bin \
		golang-github-containers-common \
	&& rm -rf /var/lib/apt/lists/* \
	&& curl -fsSL "https://github.com/Schniz/fnm/releases/download/${FNM_VERSION}/fnm-linux.zip" -o /tmp/fnm.zip \
	&& unzip -q /tmp/fnm.zip -d /usr/local/bin \
	&& chmod +x /usr/local/bin/fnm \
	&& rm /tmp/fnm.zip \
	&& fnm --version

ENV FNM_DIR=/var/cache/smokehouse/fnm \
	FNM_LOGLEVEL=error \
	SMOKE_PM_DIR=/var/cache/smokehouse/pm \
	SMOKE_SRC=/mnt/smokehouse/src \
	SMOKE_OUT=/mnt/smokehouse/out \
	SMOKE_RUNS=/tmp/smokehouse \
	npm_config_cache=/var/cache/smokehouse/npm \
	XDG_CACHE_HOME=/var/cache/smokehouse/xdg \
	PLAYWRIGHT_BROWSERS_PATH=/var/cache/smokehouse/browsers

# Chromium system libraries only, derived by Playwright itself (no browser
# binaries) so they stay in sync with the Playwright version the examples pin.
RUN --mount=type=cache,target=/var/cache/smokehouse/npm \
	DEBIAN_FRONTEND=noninteractive npx --yes playwright@${PLAYWRIGHT_VERSION} install-deps chromium \
	&& rm -rf /var/lib/apt/lists/*

# Nested-Podman readiness for the non-root `smoke` user (uid/gid 2000), which
# compose services opt into via `user: "2000:2000"` and `HOME=/home/smoke`.
# The cache directories are owned by that user so fresh named volumes inherit
# their ownership (a `.keep` marker makes the directory non-empty for volume
# population), letting the non-root CLI self-test use the toolchain caches.
# newuidmap/newgidmap get file capabilities because the setuid bit does not
# grant CAP_SETUID inside Docker; the user containers.conf disables cgroups
# without affecting the root default. Default USER stays root.
RUN chmod 0755 /usr/bin/newuidmap /usr/bin/newgidmap \
	&& setcap cap_setuid=ep /usr/bin/newuidmap \
	&& setcap cap_setgid=ep /usr/bin/newgidmap \
	&& ! getent passwd 2000 >/dev/null \
	&& ! getent group 2000 >/dev/null \
	&& useradd --create-home --uid 2000 --user-group --shell /bin/bash smoke \
	&& install -d -o smoke -g smoke \
		/home/smoke/.config/containers \
		/home/smoke/.local/share/containers \
	&& for dir in fnm npm xdg pm browsers; do \
		install -d -o smoke -g smoke "/var/cache/smokehouse/$dir"; \
		install -o smoke -g smoke /dev/null "/var/cache/smokehouse/$dir/.keep"; \
	done \
	&& printf '[containers]\ncgroups = "disabled"\n' > /home/smoke/.config/containers/containers.conf \
	&& chown -R smoke:smoke /home/smoke \
	&& test -z "$(find /home/smoke ! -user smoke -print -quit)"

WORKDIR /app

COPY --from=build /tmp/pack ./pack
RUN --mount=type=cache,target=/var/cache/smokehouse/npm \
	npm install --global --prefer-offline --no-audit --no-fund ./pack/smokehouse-*.tgz \
	&& rm -rf /app/pack

RUN smokehouse --help | grep -q 'Usage:' \
	&& smokehouse --version | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+' \
	&& smokehouse completion bash | grep -q 'complete -F _smokehouse smokehouse' \
	&& smokehouse schema | grep -q '"tasks"' \
	&& smokehouse init \
	&& test -f smoke.config.yml \
	&& grep -q 'yaml-language-server: $schema=https://unpkg.com/smokehouse@' smoke.config.yml \
	&& rm smoke.config.yml

ENTRYPOINT ["smokehouse"]

