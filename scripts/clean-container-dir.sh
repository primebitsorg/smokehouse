#!/usr/bin/env bash
# Remove the contents of a host directory written by smokehouse containers.
#
# The `smoke` compose service writes as root and `nested` as uid 2000, so the
# host user cannot delete those files. Remove them from a root helper container
# and verify the directory is empty; any failure stops the caller.
set -euo pipefail

dir="${1:-}"
if [ -z "$dir" ]; then
	echo "usage: $0 <dir>" >&2
	exit 2
fi

if [ ! -d "$dir" ] || [ -z "$(ls -A "$dir")" ]; then
	exit 0
fi

image=localhost/smokehouse-cli:local
if ! docker image inspect "$image" >/dev/null 2>&1; then
	image=debian:trixie-slim
fi

echo "==> cleaning $dir"
docker run --rm --entrypoint sh -v "$(cd "$dir" && pwd):/clean" "$image" -c '
	set -eu
	rm -rf -- /clean/* /clean/.[!.]* /clean/..?*
	test -z "$(ls -A /clean)"
	chmod 0777 /clean
' || {
	echo "error: failed to clean $dir via container helper" >&2
	exit 1
}
