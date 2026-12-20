#!/usr/bin/env bash
# Checks the live web app (make verify). A served commit older than origin/master is fine while no web path changed since.
set -euo pipefail

site="${1:?usage: verify-web.sh <site url>}"
curl_ok() { curl -fsS --max-time 20 "$@"; }

curl_ok "$site/" | grep -q 'id="root"' || { echo "verify: $site/ has no id=\"root\"" >&2; exit 1; }
echo "ok  /"

curl_ok -o /dev/null "$site/d/anything" || { echo "verify: $site/d/anything does not answer 200" >&2; exit 1; }
echo "ok  /d/anything"

served="$(curl_ok "$site/commit.txt" | tr -d '[:space:]')"
if ! [[ "$served" =~ ^[0-9a-f]{40}$ ]]; then
  echo "verify: $site/commit.txt is not 40 hex characters: $served" >&2
  exit 1
fi
git fetch --quiet origin master
git cat-file -e "$served^{commit}" 2>/dev/null || { echo "verify: served commit $served is unknown here" >&2; exit 1; }
git merge-base --is-ancestor "$served" origin/master || { echo "verify: served commit $served is not on origin/master" >&2; exit 1; }
git diff --quiet "$served" origin/master -- apps/web packages/basalt-ui-draw infra bun.lock .github/workflows/deploy-web.yml || {
  echo "verify: web paths changed between served $served and origin/master" >&2
  exit 1
}
echo "ok  commit $served"

status="$(curl -s -o /dev/null -D - --max-time 20 "$site/api/health")"
code="$(printf '%s' "$status" | head -n1 | awk '{print $2}')"
if [ "$code" = 200 ]; then
  echo "ok  /api/health 200"
  # The server is on: it answers ok, runs a commit current for what its image holds, RollHook agrees and /api/me wants a sign-in.
  body="$(curl_ok "$site/api/health")"
  [ "$(printf '%s' "$body" | jq -r .status)" = ok ] || { echo "verify: /api/health status is not ok: $body" >&2; exit 1; }
  version="$(printf '%s' "$body" | jq -r .version)"
  # A push whose head touches none of the paths still stamps the image with that head: current means an ancestor with no server path changed since.
  git cat-file -e "$version^{commit}" 2>/dev/null || { echo "verify: the server's commit $version is unknown here" >&2; exit 1; }
  git merge-base --is-ancestor "$version" origin/master || { echo "verify: the server's commit $version is not on origin/master" >&2; exit 1; }
  git diff --quiet "$version" origin/master -- apps/server apps/web packages/basalt-ui-draw bun.lock package.json .github/workflows/deploy-server.yml || {
    echo "verify: server paths changed between the served $version and origin/master" >&2
    exit 1
  }
  echo "ok  server commit $version"
  rollhook verify basalt-ui-draw --sha "$version" >/dev/null || { echo "verify: rollhook verify basalt-ui-draw --sha $version failed" >&2; exit 1; }
  echo "ok  rollhook verify"
  me="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$site/api/me")"
  [ "$me" = 401 ] || { echo "verify: /api/me answered $me, not 401" >&2; exit 1; }
  echo "ok  /api/me 401"
elif [ "$code" = 404 ] && printf '%s' "$status" | grep -qi '^x-draw-api: off'; then
  echo "ok  /api/health 404 (x-draw-api: off)"
else
  echo "verify: /api/health answered $code without x-draw-api: off" >&2
  exit 1
fi
