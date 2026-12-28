SHELL := /usr/bin/env bash

ARTIFACTS_DIR := examples/artifacts
ANYLANG_VERSION := 5.0.3
NANOID_VERSION := 6.0.2
PRETTIER_VERSION := 3.10.3

.PHONY: deps pack test build ci-images cli-test e2e e2e-config e2e-features e2e-container-config e2e-container-backend clean

# Every example runs smokehouse inside Docker: host-backend manifests in the
# `smoke` compose service, container-backend manifests in `nested` (rootless
# Podman inside the CLI container). Container lifecycle and config loops live
# in scripts/run-configs.sh and scripts/clean-container-dir.sh.

deps:
	@set -euo pipefail; mkdir -p $(ARTIFACTS_DIR); \
	for spec in anylang@$(ANYLANG_VERSION) nanoid@$(NANOID_VERSION) prettier@$(PRETTIER_VERSION); do \
		npm pack "$$spec" --pack-destination $(ARTIFACTS_DIR); \
	done

node_modules: package.json
	npm install --no-audit --no-fund

test: node_modules
	npm test

build:
	docker compose build smoke nested worker

# CI: build both images with buildx and the GitHub Actions layer cache, then
# load them locally for the targets run with SKIP_IMAGE_BUILD=1. Not needed
# for local use (compose builds the images on demand).
ci-images:
	docker buildx build --load --file src/Dockerfile --tag localhost/smokehouse-cli:local \
		--cache-from type=gha,scope=cli --cache-to type=gha,mode=max,scope=cli .
	docker buildx build --load --file src/Dockerfile.worker --tag localhost/smokehouse-worker:local \
		--cache-from type=gha,scope=worker --cache-to type=gha,mode=max,scope=worker .

# Build and pack the smokehouse CLI tarball for the CLI self-test (the stable
# name keeps examples/e2e/cli/cli.yml free of the package version).
pack: node_modules
	npm run build
	mkdir -p $(ARTIFACTS_DIR)
	rm -f $(ARTIFACTS_DIR)/smokehouse*.tgz
	npm pack --pack-destination $(ARTIFACTS_DIR) >/dev/null
	mv $(ARTIFACTS_DIR)/smokehouse-*.tgz $(ARTIFACTS_DIR)/smokehouse.tgz

# CLI self-test: install the packed tarball as a global stub and assert the
# installed binary inside the smokehouse container.
cli-test: pack
	bash scripts/run-configs.sh host e2e/cli/cli.yml

# User-facing showcase (examples/smokehouse.yml) in the CLI container.
e2e: deps
	bash scripts/run-configs.sh host smokehouse.yml

# One host-backend manifest, e.g. CONFIG=e2e/features/expect.yml.
e2e-config: deps
	@test -n "$(CONFIG)" || { echo "usage: make e2e-config CONFIG=e2e/features/<name>.yml" >&2; exit 2; }
	bash scripts/run-configs.sh host "$(CONFIG)"

# Every quick feature manifest under examples/e2e/features/.
e2e-features: deps
	bash scripts/run-configs.sh host examples/e2e/features/*.yml

# One container-backend manifest, e.g. CONFIG=e2e/container-backend/image.yml.
e2e-container-config: deps
	@test -n "$(CONFIG)" || { echo "usage: make e2e-container-config CONFIG=e2e/container-backend/<name>.yml" >&2; exit 2; }
	bash scripts/run-configs.sh nested "$(CONFIG)"

# Every container-backend manifest in the nested compose service; the worker
# image is built/loaded once and artifact copy-out is verified.
e2e-container-backend: deps
	bash scripts/run-configs.sh nested examples/e2e/container-backend/*.yml
	@test -n "$$(find out/nested -name out.txt -print -quit)"

clean:
	bash scripts/clean-container-dir.sh out
	rm -rf $(ARTIFACTS_DIR) dist node_modules out
