.PHONY: help install browser typegen check image release release-dry deploy verify version
.DEFAULT_GOAL := help

help: ## Show targets
	@awk 'BEGIN{FS=":.*##"; printf "Targets:\n"} /^[a-zA-Z_-]+:.*##/ {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## Install from the lockfile
	bun install --frozen-lockfile

# CI runs this beside a cache of the browser directory, keyed on playwright-core's version. The launch fails on a missing or partial browser.
browser: ## Install Playwright's headless shell for the installed playwright-core and launch it once. Needs make install first
	cd packages/basalt-ui-draw && ./node_modules/.bin/playwright-core install --only-shell chromium
	cd packages/basalt-ui-draw && bun -e "import { chromium } from 'playwright-core'; await (await chromium.launch()).close()"

typegen: install browser ## Install from the lockfile, install the browser and emit the gitignored artifacts typecheck needs: the package's dist and .d.ts
	bun run build

check: typegen ## Run all local validation: typegen, then fmt check, lint, typecheck and tests (bun run pre) and the server's doctor. Non-zero on failure
	bun packages/basalt-ui-draw/scripts/gen-library.ts --check
	bun packages/basalt-ui-draw/scripts/gen-dark-filter.ts --check
	bun scripts/licences.ts --check
	bun run pre
	bun run --cwd apps/web build
	bun run --cwd apps/server doctor

image: ## Build the server's container image as basalt-ui-draw:local
	docker build -f apps/server/Dockerfile -t basalt-ui-draw:local --build-arg GIT_SHA=$$(git rev-parse HEAD) .

# The public instance: CI deploys the web app (Worker) and the server (RollHook) on a push to master that touches them (docs/hosting.md).
SITE := https://draw.basalt-ui.com

deploy: ## Nothing to run by hand: CI deploys the web app and the server on a push to master
	@echo 'deployed by CI on push'

version: ## Print the commit the live server was built from, the version field of /api/health
	@curl -fsS --max-time 20 $(SITE)/api/health | jq -r .version

verify: ## Check the live app: / and a deep link answer, the web commit is current, /api is off or up (its commit current, deployed, /api/me 401)
	@bash scripts/verify-web.sh "$(SITE)"

# PKG has no default: a release names its package (docs/release.md).
release-dry: ## Preview the next release of PKG=<package> from origin/master; changes nothing
	@bash scripts/release.sh dry "$(PKG)"

release: ## Release PKG=<package>: preview, confirm the version, publish from CI, wait for npm
	@bash scripts/release.sh release "$(PKG)"
