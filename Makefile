SHELL := /usr/bin/env bash

ARTIFACTS_DIR := examples/artifacts
ANYLANG_VERSION := 5.0.3
NANOID_VERSION := 6.0.2
PRETTIER_VERSION := 3.10.3

ANYLANG_TARBALL := $(ARTIFACTS_DIR)/anylang-$(ANYLANG_VERSION).tgz
NANOID_TARBALL := $(ARTIFACTS_DIR)/nanoid-$(NANOID_VERSION).tgz
PRETTIER_TARBALL := $(ARTIFACTS_DIR)/prettier-$(PRETTIER_VERSION).tgz

.PHONY: deps test e2e self-test matrix expect build clean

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

e2e: deps
	docker compose run --rm --build -T smoke

self-test:
	docker compose run --rm --build -T smoke --config /src/self.yml

matrix:
	docker compose run --rm --build -T smoke --config /src/matrix.yml

expect:
	docker compose run --rm --build -T smoke --config /src/expect.yml

clean:
	rm -rf $(ARTIFACTS_DIR) out dist node_modules
