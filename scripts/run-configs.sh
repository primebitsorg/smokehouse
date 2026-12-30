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
#
# Images are built once before the loop (never per config), compose's own
# lifecycle output is suppressed, every config's output is kept under
# out/logs/<mode>/<config>.log (removed by `make clean`), and every config runs
# even after a failure so the aggregate can name each failing config.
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

service_for_mode() {
	case "$1" in
		host) printf '%s\n' smoke ;;
		unprivileged) printf '%s\n' unprivileged ;;
		*) printf '%s\n' nested ;;
	esac
}

summary_line() {
	grep -E '^Summary: [0-9]+ passed, [0-9]+ failed' "$1" | tail -n 1 || true
}

now_ms() {
	date +%s%3N
}

# Format milliseconds like the runner's aggregate durations (`41.2s`, `3m41s`, `1h05m`).
format_duration() {
	local ms="$1"
	if [ "$ms" -lt 60000 ]; then
		printf '%d.%ds' $((ms / 1000)) $(((ms % 1000) / 100))
	elif [ "$ms" -lt 3600000 ]; then
		printf '%dm%02ds' $((ms / 60000)) $(((ms % 60000) / 1000))
	else
		printf '%dh%02dm' $((ms / 3600000)) $(((ms % 3600000) / 60000))
	fi
}

# Failed count reported by a `Summary: N passed, M failed` line (0 when absent).
reported_failures() {
	if [[ "$1" =~ ^Summary:[[:space:]][0-9]+[[:space:]]passed,[[:space:]]([0-9]+)[[:space:]]failed ]]; then
		printf '%s\n' "${BASH_REMATCH[1]}"
	else
		printf '0\n'
	fi
}

# Validate every config before any container work so a typo fails fast.
configs=()
for config in "$@"; do
	rel="$(normalize "$config")"
	if [ ! -f "examples/$rel" ]; then
		echo "error: config not found: examples/$rel" >&2
		exit 2
	fi
	configs+=("$rel")
done

mkdir -p out

if [ "$mode" = "unprivileged" ]; then
	rm -rf out/unprivileged
	mkdir -p out/unprivileged
	chmod 0777 out/unprivileged
fi

# Host-owned per-config logs; `make clean` removes them with `out/`. In `host`
# mode this directory sits inside the `./out` mount, outside every `<runSlug>/`
# artifact dir, so smokehouse never touches it.
logs_dir="out/logs/$mode"
rm -rf "$logs_dir"
mkdir -p "$logs_dir"

# Build images once before the loop: `docker compose run --build` repeated the
# full BuildKit plan for every config.
if [ -z "${SKIP_IMAGE_BUILD:-}" ]; then
	case "$mode" in
		host) docker compose build --quiet smoke ;;
		unprivileged) docker compose build --quiet unprivileged ;;
		nested) docker compose build --quiet worker nested ;;
	esac
fi

if [ "$mode" = "nested" ]; then
	rm -rf out/nested
	mkdir -p out/nested
	chmod 0777 out/nested
	docker save localhost/smokehouse-worker:local |
		docker compose --progress quiet run --rm -T --entrypoint sh nested -c 'podman load >/dev/null'
fi

service="$(service_for_mode "$mode")"
failures=()
loop_start="$(now_ms)"
for rel in "${configs[@]}"; do
	container_config="/mnt/smokehouse/src/$rel"
	log_path="$logs_dir/$rel.log"
	mkdir -p "$(dirname "$log_path")"
	printf '▶ examples/%s\n' "$rel"
	# `--progress quiet` (a global compose option) drops compose's own
	# `[+] run 2/2` / `✔ Container … Created` lines; the container's stdout and
	# stderr keep streaming through `tee` into the per-config log.
	set +e
	docker compose --progress quiet run --rm -T "$service" --config "$container_config" 2>&1 |
		tee "$log_path"
	status=${PIPESTATUS[0]}
	set -e
	failed_here=0
	if [ "$status" -ne 0 ]; then
		failed_here=1
	else
		summary="$(summary_line "$log_path")"
		if [ -n "$summary" ] && [ "$(reported_failures "$summary")" != "0" ]; then
			failed_here=1
		fi
	fi
	if [ "$failed_here" -ne 0 ]; then
		failures+=("$rel")
	fi
done

total="${#configs[@]}"
failed="${#failures[@]}"
passed=$((total - failed))
loop_end="$(now_ms)"
loop_ms=$((loop_end - loop_start))
printf '\nConfigs: %d passed, %d failed (of %d) in %s\n' "$passed" "$failed" "$total" "$(format_duration "$loop_ms")"
if [ "$failed" -gt 0 ]; then
	printf '\nFailed configs:\n'
	for rel in "${failures[@]}"; do
		log_path="$logs_dir/$rel.log"
		summary="$(summary_line "$log_path")"
		if [ -n "$summary" ]; then
			printf '  examples/%s — %s — log: %s\n' "$rel" "$summary" "$log_path"
		else
			printf '  examples/%s — log: %s\n' "$rel" "$log_path"
		fi
	done
	exit 1
fi

