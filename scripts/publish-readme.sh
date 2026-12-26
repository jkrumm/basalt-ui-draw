#!/usr/bin/env bash
# The command after the publish (make release): master's README names the release. Runs in the repository, after the
# publish run succeeded, from a throwaway worktree of origin/master (never the local tree); a push the remote refused
# because master moved is fetched and tried again. Nothing to commit when the README already names the version.
#
# usage: scripts/publish-readme.sh <x.y.z>
set -uo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
version="${1:?usage: publish-readme.sh <x.y.z>}"
rc=1
dir=$(mktemp -d)
for _ in 1 2 3; do
  git fetch --quiet origin master || break
  git worktree add --quiet --detach "$dir/tree" origin/master || break
  if (
    cd "$dir/tree" || exit 1
    # In an if-condition errexit is off: every step names its own exit.
    bun "$script_dir/readme-release.ts" "$version" README.md || exit 1
    git diff --quiet -- README.md && exit 0
    git commit --quiet -m "docs: the README runs $version" -- README.md || exit 1
    git push --quiet origin HEAD:master || exit 1
  ); then
    rc=0
    git worktree remove --force "$dir/tree"
    break
  fi
  git worktree remove --force "$dir/tree"
done
rm -rf "$dir"
exit "$rc"
