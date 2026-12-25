# Hosting the web app

One origin, `draw.basalt-ui.com`: a Cloudflare Worker (`draw-web`) serves `apps/web/dist` as static assets with an SPA
fallback and runs its own code first only for `/api/*`. That code proxies `/api/*` to the server (`API_ORIGIN`) with
`x-draw-edge` set to `EDGE_SECRET` and `x-client-ip` set from `cf-connecting-ip`, so a session cookie is same-site and
server-sent events stream through. With `API_ORIGIN` empty the Worker answers 404 `application/problem+json` with
`x-draw-api: off`.

## Deploy

`.github/workflows/deploy-web.yml` runs `bun run alchemy deploy infra/alchemy.run.ts --stage prod --force --yes` on a push
to master that touches the app, the package, `infra`, `bun.lock` or the workflow, and on dispatch. Stage `prod` only: no
previews. Alchemy's state is in the account's Secrets Store (`alchemy state bootstrap --config infra/alchemy.run.ts`,
once per account).

| Name | Kind | Holds |
|-|-|-|
| `CLOUDFLARE_API_TOKEN` | secret | the deploy token (1Password `common/cloudflare`, `DEPLOY_API_TOKEN`), with Secrets Store edit |
| `CLOUDFLARE_ACCOUNT_ID` | secret | the account id |
| `EDGE_SECRET` | secret | the value the server expects in `x-draw-edge` (1Password `vps/basalt-ui-draw`) |
| `API_ORIGIN` | repository variable | the server's origin; empty switches the API off |
| `ROLLHOOK_URL` | repository variable | the RollHook address `deploy-server.yml` deploys through |

## The server

`.github/workflows/deploy-server.yml` runs `jkrumm/rollhook-action` on a push to master that touches the server, the web app, the package, `bun.lock` or `package.json`, and on dispatch: the action builds `apps/server/Dockerfile` with `GIT_SHA`, pushes the image and has RollHook roll it out, proving itself with the run's OIDC token. `rollhook verify basalt-ui-draw --sha <sha>` exits 0 when that commit runs healthy; `rollhook jobs --app basalt-ui-draw --limit 1` and `rollhook logs <job id>` say why a deploy was refused.

The origin sits on a public name (`ORIGIN_HOST` in 1Password, a CNAME on the VPS tunnel), so `EDGE_SECRET` is required in hosted mode: the server answers 403 `edge_required` to every path but `/health` (the container's probe) unless `x-draw-edge` matches. The Worker sets it; a client's own header never reaches the origin. `/api/health` is the public health path through the Worker.

## Legal links

The server's optional `IMPRINT_URL` and `PRIVACY_URL` (https, else the boot fails) reach the app through
`/api/config`: it links each one that is set in the shell's foot and the sign-in dialog. Both are empty by default, and
the browser-only instance has no server to name them.

## Domain

The hostname is attached once, not by the stack: `PUT /accounts/{account_id}/workers/domains` with hostname
`draw.basalt-ui.com`, service `draw-web`, environment `production` and the zone id of `basalt-ui.com`. A custom domain needs
a hostname with no DNS record. The deploy token has no DNS permission; use the cloudflare skill's manage token.

## Restore

The sweeps (03:10 and 03:20 UTC) run inside the server and have no switch of their own. Before restoring an older
Postgres dump, copy the bucket prefix (`S3_PREFIX`): the next runs delete every object older than a day that the
restored rows do not name. A table with no row at all (revisions, or shares) deletes nothing and fails that sweep.

## Roll back

Run `gh workflow run deploy-web.yml --ref <previous commit sha>`. A workflow dispatch needs a branch or tag, so first push a
branch at that commit (`git push origin <sha>:refs/heads/rollback`), dispatch with `--ref rollback`, then delete the
branch. Then fix forward on master.
