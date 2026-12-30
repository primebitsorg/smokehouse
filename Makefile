SHELL := /usr/bin/env bash

# Optional local preferences (gitignored): `KEY=value` lines, e.g.
#   SMOKE_LOG=verbose
-include .env.dev

ARTIFACTS_DIR := examples/artifacts
ANYLANG_VERSION := 5.0.3
NANOID_VERSION := 6.0.2
PRETTIER_VERSION := 3.10.3

# Run-log verbosity for commands inside the containers: quiet | compact | verbose.
# Set it with `make e2e LOG=verbose` or in `.env.dev` (LOG or SMOKE_LOG); when
# unset the manifest's own `log:` levels decide (default compact).
LOG ?= $(SMOKE_LOG)
export SMOKE_LOG := $(LOG)

.PHONY: deps pack test build cli-test e2e e2e-config e2e-features e2e-container-config e2e-container-backend clean

# Every example runs smokehouse inside Docker: host-backend manifests in the
# `smoke` compose service, container-backend manifests in `nested` (rootless
# Podman inside the CLI container). Container lifecycle and config loops live
# in scripts/run-configs.sh.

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

# Build and pack the smokehouse CLI tarball for the CLI self-test (the stable
# name keeps examples/e2e/cli/cli.yml free of the package version).
pack: node_modules
	npm run build
	mkdir -p $(ARTIFACTS_DIR)
	rm -f $(ARTIFACTS_DIR)/smokehouse*.tgz
	npm pack --pack-destination $(ARTIFACTS_DIR) >/dev/null
	mv $(ARTIFACTS_DIR)/smokehouse-*.tgz $(ARTIFACTS_DIR)/smokehouse.tgz

# CLI self-test: install the packed tarball as a global stub and assert the
# installed binary as the unprivileged container user (uid 2000), so
# permission-dependent behavior is exercised without root.
cli-test: pack
	bash scripts/run-configs.sh unprivileged e2e/cli/cli.yml

# User-facing showcase (examples/smoke.config.yml) in the CLI container.
e2e: deps
	bash scripts/run-configs.sh host smoke.config.yml

# One host-backend manifest, e.g. CONFIG=e2e/features/expect.yml.
# Packs the smokehouse tarball first: self-tests may install it via `packages:`.
e2e-config: deps pack
	@test -n "$(CONFIG)" || { echo "usage: make e2e-config CONFIG=e2e/features/<name>.yml" >&2; exit 2; }
	bash scripts/run-configs.sh host "$(CONFIG)"

# Every quick feature manifest under examples/e2e/features/ (packs the
# smokehouse tarball for self-tests that install it via `packages:`).
e2e-features: deps pack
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
	rm -rf $(ARTIFACTS_DIR) dist node_modules out
