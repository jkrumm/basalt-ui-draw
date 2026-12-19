#!/usr/bin/env bash
# L2 on Linux: the probe in a container, in a directory on the container's own file system (never a bind
# mount: host file events do not cross it). The Bun version is the root package.json's packageManager.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bun_version="$(sed -n 's/.*"packageManager": "bun@\([0-9.]*\)".*/\1/p' "$here/../../package.json")"
[ -n "$bun_version" ] || { echo "no bun version in the root package.json" >&2; exit 2; }

docker info >/dev/null 2>&1 || colima start

container="$(docker create --entrypoint sh "oven/bun:$bun_version" -c 'mkdir -p /tmp/watch && exec bun /probe.ts /tmp/watch')"
trap 'docker rm -f "$container" >/dev/null' EXIT
docker cp "$here/watch-probe.ts" "$container:/probe.ts"
docker start -a "$container"
