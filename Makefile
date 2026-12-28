SHELL := /usr/bin/env bash

ARTIFACTS_DIR := examples/artifacts
ANYLANG_VERSION := 5.0.3
NANOID_VERSION := 6.0.2
PRETTIER_VERSION := 3.10.3

ANYLANG_TARBALL := $(ARTIFACTS_DIR)/anylang-$(ANYLANG_VERSION).tgz
NANOID_TARBALL := $(ARTIFACTS_DIR)/nanoid-$(NANOID_VERSION).tgz
PRETTIER_TARBALL := $(ARTIFACTS_DIR)/prettier-$(PRETTIER_VERSION).tgz
SMOKEHOUSE_TARBALL := $(ARTIFACTS_DIR)/smokehouse.tgz

.PHONY: deps pack test e2e e2e-containers e2e-container-backend cli-test self-test matrix expect build clean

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

# Build and pack the smokehouse CLI tarball for the CLI self-test. The packed
# tarball uses a stable name so examples/cli.yml does not hard-code the version.
pack: node_modules
	npm run build
	mkdir -p $(ARTIFACTS_DIR)
	rm -f $(ARTIFACTS_DIR)/smokehouse-*.tgz $(SMOKEHOUSE_TARBALL)
	npm pack --pack-destination $(ARTIFACTS_DIR) >/dev/null
	mv $(ARTIFACTS_DIR)/smokehouse-*.tgz $(SMOKEHOUSE_TARBALL)

# Self-document the CLI: install the packed tarball as a stub package and run
# the installed binary with expectations inside the smokehouse container.
cli-test: pack
	docker compose run --rm --build -T smoke --config /mnt/smokehouse/src/cli.yml

e2e: deps
	docker compose run --rm --build -T smoke

# Backend-selection demo in host mode inside the smokehouse container (Docker is
# the isolation boundary; the container backend itself runs via the `nested`
# service below).
e2e-containers: deps
	docker compose run --rm --build -T smoke --config /mnt/smokehouse/src/containers.yml

# Container backend inside the smokehouse container: the `nested` compose
# service runs rootless Podman as a non-root user with only seccomp/AppArmor
# relaxed, /dev/fuse and /dev/net/tun exposed, and no Docker socket or added
# capabilities; every task runs in its own nested container. The worker image
# (the `container` backend's default task environment) is built locally and
# loaded into the nested Podman store, exactly as a user would load it.
e2e-container-backend: deps
	mkdir -p out/nested
	chmod 0777 out/nested
	docker compose build worker nested
	docker save localhost/smokehouse-worker:local | docker compose run --rm -T --entrypoint podman nested load
	docker compose run --rm -T nested --config /mnt/smokehouse/src/nested.yml
	test -n "$$(find out/nested -name nested.txt -print -quit)"

self-test:
	docker compose run --rm --build -T smoke --config /mnt/smokehouse/src/self.yml

matrix:
	docker compose run --rm --build -T smoke --config /mnt/smokehouse/src/matrix.yml

expect:
	docker compose run --rm --build -T smoke --config /mnt/smokehouse/src/expect.yml

clean:
	rm -rf $(ARTIFACTS_DIR) out dist node_modules
