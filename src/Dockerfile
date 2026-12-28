# syntax=docker/dockerfile:1

FROM mcr.microsoft.com/playwright:v1.52.0-noble AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm \
	npm ci --no-audit --no-fund

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src

# Build and pack the package; the runtime stage installs this tarball like a
# consumer would, so the image exercises the published artifact layout and bin.
RUN npm run build \
	&& mkdir -p /tmp/pack \
	&& npm pack --pack-destination /tmp/pack

FROM mcr.microsoft.com/playwright:v1.52.0-noble AS runtime

ARG FNM_VERSION=v1.39.0

RUN apt-get update \
	&& apt-get install -y --no-install-recommends curl unzip \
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

WORKDIR /app

COPY --from=build /tmp/pack ./pack
RUN --mount=type=cache,target=/var/cache/smokehouse/npm \
	npm install --global --prefer-offline --no-audit --no-fund ./pack/smokehouse-*.tgz \
	&& rm -rf /app/pack

RUN smokehouse --help | grep -q 'Usage:' \
	&& smokehouse completion bash | grep -q 'complete -F _smokehouse smokehouse' \
	&& smokehouse schema | grep -q '"tasks"' \
	&& smokehouse init \
	&& test -f smokehouse.yml \
	&& rm smokehouse.yml

ENTRYPOINT ["smokehouse"]

