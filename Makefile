SHELL := /usr/bin/env bash

ARTIFACTS_DIR := examples/artifacts
ANYLANG_VERSION := 5.0.3
NANOID_VERSION := 6.0.2
PRETTIER_VERSION := 3.10.3

ANYLANG_TARBALL := $(ARTIFACTS_DIR)/anylang-$(ANYLANG_VERSION).tgz
NANOID_TARBALL := $(ARTIFACTS_DIR)/nanoid-$(NANOID_VERSION).tgz
PRETTIER_TARBALL := $(ARTIFACTS_DIR)/prettier-$(PRETTIER_VERSION).tgz
SMOKEHOUSE_TARBALL := $(ARTIFACTS_DIR)/smokehouse.tgz

.PHONY: deps pack test e2e e2e-containers cli-test self-test matrix expect build clean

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
	docker compose build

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
	docker compose run --rm --build -T smoke --config /src/cli.yml

e2e: deps
	docker compose run --rm --build -T smoke

# Backend-selection demo in host mode inside the smokehouse container (Docker is
# the safety boundary; container backends themselves need a host/CI rootless runtime).
e2e-containers: deps
	docker compose run --rm --build -T smoke --config /src/containers.yml

self-test:
	docker compose run --rm --build -T smoke --config /src/self.yml

matrix:
	docker compose run --rm --build -T smoke --config /src/matrix.yml

expect:
	docker compose run --rm --build -T smoke --config /src/expect.yml

clean:
	rm -rf $(ARTIFACTS_DIR) out dist node_modules
