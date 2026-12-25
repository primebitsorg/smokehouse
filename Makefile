SHELL := /usr/bin/env bash

ARTIFACTS_DIR := examples/artifacts
ANYLANG_VERSION := 5.0.3
NANOID_VERSION := 6.0.2

ANYLANG_TARBALL := $(ARTIFACTS_DIR)/anylang-$(ANYLANG_VERSION).tgz
NANOID_TARBALL := $(ARTIFACTS_DIR)/nanoid-$(NANOID_VERSION).tgz

.PHONY: deps test e2e build clean

deps: $(ANYLANG_TARBALL) $(NANOID_TARBALL)

$(ANYLANG_TARBALL):
	mkdir -p $(ARTIFACTS_DIR)
	npm pack anylang@$(ANYLANG_VERSION) --pack-destination $(ARTIFACTS_DIR)

$(NANOID_TARBALL):
	mkdir -p $(ARTIFACTS_DIR)
	npm pack nanoid@$(NANOID_VERSION) --pack-destination $(ARTIFACTS_DIR)

node_modules: package.json
	npm install --no-audit --no-fund

test: node_modules
	npm test

build:
	docker compose build

e2e: deps
	docker compose up --build --abort-on-container-exit --exit-code-from smoke

clean:
	rm -rf $(ARTIFACTS_DIR) out dist node_modules
