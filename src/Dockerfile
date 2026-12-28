# syntax=docker/dockerfile:1

FROM mcr.microsoft.com/playwright:v1.52.0-noble AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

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

ENV FNM_DIR=/opt/fnm \
	FNM_LOGLEVEL=error \
	SMOKE_SRC=/src \
	SMOKE_OUT=/out

WORKDIR /app

COPY --from=build /tmp/pack ./pack
RUN npm install --global --no-audit --no-fund ./pack/smokehouse-*.tgz \
	&& rm -rf /app/pack \
	&& smokehouse --help | grep -q 'Usage:' \
	&& smokehouse completion bash | grep -q 'complete -F _smokehouse smokehouse' \
	&& smokehouse schema | grep -q '"tasks"' \
	&& smokehouse init \
	&& test -f smokehouse.yml \
	&& rm smokehouse.yml

ENTRYPOINT ["smokehouse"]

