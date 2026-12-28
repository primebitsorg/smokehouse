SHELL := /usr/bin/env bash

ARTIFACTS_DIR := examples/artifacts
ANYLANG_VERSION := 5.0.3
NANOID_VERSION := 6.0.2
PRETTIER_VERSION := 3.10.3

ANYLANG_TARBALL := $(ARTIFACTS_DIR)/anylang-$(ANYLANG_VERSION).tgz
NANOID_TARBALL := $(ARTIFACTS_DIR)/nanoid-$(NANOID_VERSION).tgz
PRETTIER_TARBALL := $(ARTIFACTS_DIR)/prettier-$(PRETTIER_VERSION).tgz
SMOKEHOUSE_TARBALL := $(ARTIFACTS_DIR)/smokehouse.tgz

E2E_FEATURE_CONFIGS := $(sort $(wildcard examples/e2e/features/*.yml))
E2E_CONTAINER_CONFIGS := $(sort $(wildcard examples/e2e/container-backend/*.yml))

.PHONY: deps pack test build ci-images cli-test e2e e2e-config e2e-features e2e-container-config e2e-container-backend clean

# Pass SKIP_IMAGE_BUILD=1 when the CLI/worker images are already built and
# loaded (CI builds them with buildx and a shared cache), so targets reuse
# them instead of rebuilding through compose.
COMPOSE_BUILD := $(if $(SKIP_IMAGE_BUILD),,--build)

# Containers write into host-mounted `out/` as root (smoke service) or uid 2000
# (nested service), so the host user cannot delete those files. Clean such a
# directory from a root helper container and verify it is empty; any failure
# stops the target. Uses the locally built CLI image when present, otherwise
# the small Debian base image.
define clean_container_dir
@if [ -d "$(1)" ] && [ -n "$$(ls -A "$(1)")" ]; then image=localhost/smokehouse-cli:local; docker image inspect "$$image" >/dev/null 2>&1 || image=debian:trixie-slim; echo "==> cleaning $(1)"; docker run --rm --entrypoint sh -v "$(CURDIR)/$(1):/clean" "$$image" -c 'set -eu; rm -rf -- /clean/* /clean/.[!.]* /clean/..?*; test -z "$$(ls -A /clean)"; chmod 0777 /clean' || { echo "error: failed to clean $(1) via container helper" >&2; exit 1; }; fi
endef

# Policy: every example runs smokehouse inside Docker. Host-backend manifests
# run in the `smoke` compose service (the CLI container) and container-backend
# manifests run in `nested` (the CLI container with rootless Podman inside).
# Nothing from examples/ executes on the host, so a runner bug cannot touch
# the development machine.

deps: $(ANYLANG_TARBALL) $(NANOID_TARBALL) $(PRETTIER_TARBALL)

$(ANYLANG_TARBALL):
	mkdir -p $(ARTIFACTS_DIR)
	npm pack anylang@$(ANYLANG_VERSION) --pack-destination $(ARTIFACTS_DIR)

$(NANOID_TARBALL):
	mkdir -p $(ARTIFACTS_DIR)
	npm pack nanoid@$(NANOID_VERSION) --pack-destination $(ARTIFACTS_DIR)

$(PRETTIER_TARBALL):
	mkdir -p $(ARTIFACTS_DIR)
	npm pack prettier@$(PRETTIER_VERSION) --pack-destination $(ARTIFACTS_DIR)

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
	docker buildx build --load --file src/Dockerfile --tag localhost/smokehouse-cli:local --cache-from type=gha,scope=cli --cache-to type=gha,mode=max,scope=cli .
	docker buildx build --load --file src/Dockerfile.worker --tag localhost/smokehouse-worker:local --cache-from type=gha,scope=worker --cache-to type=gha,mode=max,scope=worker .

# Build and pack the smokehouse CLI tarball for the CLI self-test. The packed
# tarball uses a stable name so examples/e2e/cli/cli.yml does not hard-code the
# version.
pack: node_modules
	npm run build
	mkdir -p $(ARTIFACTS_DIR)
	rm -f $(ARTIFACTS_DIR)/smokehouse-*.tgz $(SMOKEHOUSE_TARBALL)
	npm pack --pack-destination $(ARTIFACTS_DIR) >/dev/null
	mv $(ARTIFACTS_DIR)/smokehouse-*.tgz $(SMOKEHOUSE_TARBALL)

# Self-document the CLI: install the packed tarball as a stub package and run
# the installed binary with expectations inside the smokehouse container.
cli-test: pack
	mkdir -p out
	docker compose run --rm $(COMPOSE_BUILD) -T smoke --config /mnt/smokehouse/src/e2e/cli/cli.yml

# User-facing showcase (examples/smokehouse.yml) in the CLI container.
e2e: deps
	mkdir -p out
	docker compose run --rm $(COMPOSE_BUILD) -T smoke

# Run a single host-backend manifest in the CLI container, e.g.
# `make e2e-config CONFIG=e2e/features/expect.yml`.
e2e-config: deps
	@test -n "$(CONFIG)" || { echo "Usage: make e2e-config CONFIG=e2e/features/<name>.yml" >&2; exit 2; }
	mkdir -p out
	docker compose run --rm $(COMPOSE_BUILD) -T smoke --config /mnt/smokehouse/src/$(CONFIG)

# Quick feature tests: one manifest per feature under examples/e2e/features/.
e2e-features: deps
	@set -euo pipefail; mkdir -p out; for config in $(E2E_FEATURE_CONFIGS); do \
		echo "==> $$config"; \
		docker compose run --rm $(COMPOSE_BUILD) -T smoke --config /mnt/smokehouse/src/$${config#examples/}; \
	done

# Container-backend manifests run in the `nested` compose service: the CLI
# container runs rootless Podman as a non-root user with only seccomp/AppArmor
# relaxed, /dev/fuse and /dev/net/tun exposed, and no Docker socket or added
# capabilities; every task runs in its own nested container. The worker image
# (the `container` backend's default task environment) is built locally and
# loaded into the nested Podman store, exactly as a user would load it.

# Run a single container-backend manifest, e.g.
# `make e2e-container-config CONFIG=e2e/container-backend/image.yml`.
e2e-container-config: deps
	@test -n "$(CONFIG)" || { echo "Usage: make e2e-container-config CONFIG=e2e/container-backend/<name>.yml" >&2; exit 2; }
	if [ -z "$(SKIP_IMAGE_BUILD)" ]; then docker compose build worker nested; fi
	mkdir -p out
	$(call clean_container_dir,out/nested)
	mkdir -p out/nested
	chmod 0777 out/nested
	set -o pipefail; docker save localhost/smokehouse-worker:local | docker compose run --rm -T --entrypoint sh nested -c 'podman load >/dev/null'
	docker compose run --rm -T nested --config /mnt/smokehouse/src/$(CONFIG)

e2e-container-backend: deps
	if [ -z "$(SKIP_IMAGE_BUILD)" ]; then docker compose build worker nested; fi
	mkdir -p out
	$(call clean_container_dir,out/nested)
	mkdir -p out/nested
	chmod 0777 out/nested
	set -o pipefail; docker save localhost/smokehouse-worker:local | docker compose run --rm -T --entrypoint sh nested -c 'podman load >/dev/null'
	@set -euo pipefail; for config in $(E2E_CONTAINER_CONFIGS); do \
		echo "==> $$config"; \
		docker compose run --rm -T nested --config /mnt/smokehouse/src/$${config#examples/}; \
	done
	test -n "$$(find out/nested -name out.txt -print -quit)"

clean:
	$(call clean_container_dir,out)
	rm -rf $(ARTIFACTS_DIR) dist node_modules out
