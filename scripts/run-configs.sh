#!/usr/bin/env bash
# Run smokehouse configs inside the compose stack.
#
#   run-configs.sh host <config...>          run in the `smoke` service (host backend)
#   run-configs.sh unprivileged <config...>  run in the `unprivileged` service
#                                            (host backend as uid 2000)
#   run-configs.sh nested <config...>        run in the `nested` service (rootless
#                                            Podman inside the CLI container), with
#                                            the worker image built/loaded once
#
# Config paths are relative to examples/ (with or without the `examples/`
# prefix), e.g. `e2e/features/expect.yml`. Set SKIP_IMAGE_BUILD=1 when the
# images are already built/loaded (CI builds them with buildx).
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$script_dir/.."

mode="${1:-}"
if [ "$mode" != "host" ] && [ "$mode" != "unprivileged" ] && [ "$mode" != "nested" ]; then
	echo "usage: $0 <host|unprivileged|nested> <config...>" >&2
	exit 2
fi
shift
if [ "$#" -eq 0 ]; then
	echo "usage: $0 <host|unprivileged|nested> <config...>" >&2
	exit 2
fi

normalize() {
	local path="$1"
	while [[ "$path" == ./* ]]; do
		path="${path#./}"
	done
	path="${path#examples/}"
	printf '%s\n' "$path"
}

mkdir -p out

if [ "$mode" = "unprivileged" ]; then
	rm -rf out/unprivileged
	mkdir -p out/unprivileged
	chmod 0777 out/unprivileged
fi

if [ "$mode" = "nested" ]; then
	if [ -z "${SKIP_IMAGE_BUILD:-}" ]; then
		docker compose build worker nested
	fi
	rm -rf out/nested
	mkdir -p out/nested
	chmod 0777 out/nested
	docker save localhost/smokehouse-worker:local |
		docker compose run --rm -T --entrypoint sh nested -c 'podman load >/dev/null'
fi

for config in "$@"; do
	rel="$(normalize "$config")"
	if [ ! -f "examples/$rel" ]; then
		echo "error: config not found: examples/$rel" >&2
		exit 2
	fi
	container_config="/mnt/smokehouse/src/$rel"
	echo "==> examples/$rel"
	if [ "$mode" = "host" ]; then
		if [ -z "${SKIP_IMAGE_BUILD:-}" ]; then
			docker compose run --rm --build -T smoke --config "$container_config"
		else
			docker compose run --rm -T smoke --config "$container_config"
		fi
	elif [ "$mode" = "unprivileged" ]; then
		if [ -z "${SKIP_IMAGE_BUILD:-}" ]; then
			docker compose run --rm --build -T unprivileged --config "$container_config"
		else
			docker compose run --rm -T unprivileged --config "$container_config"
		fi
	else
		docker compose run --rm -T nested --config "$container_config"
	fi
done
