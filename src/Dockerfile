# syntax=docker/dockerfile:1

FROM mcr.microsoft.com/playwright:v1.52.0-noble AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src

RUN npm run build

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

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY --from=build /app/dist ./dist

ENTRYPOINT ["node", "/app/dist/cli.js"]
