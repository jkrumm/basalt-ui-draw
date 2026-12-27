.PHONY: help install browser typegen check check-fast check-unwrapped check-cheap light browsers build image release release-dry deploy verify version dist
.DEFAULT_GOAL := help

help: ## Show targets
	@awk 'BEGIN{FS=":.*##"; printf "Targets:\n"} /^[a-zA-Z_-]+:.*##/ {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

# Run bare: a slot is for a step with work to size, and a wrapped install only queues for one.
install: check-unwrapped ## Install from the lockfile
	bun install --frozen-lockfile

# CI runs this beside a cache of the browser directory, keyed on playwright-core's version. The launch fails on a missing or partial browser.
browser: ## Install Playwright's headless shell for the installed playwright-core and launch it once. Needs make install first
	cd packages/basalt-ui-draw && ./node_modules/.bin/playwright-core install --only-shell chromium
	cd packages/basalt-ui-draw && bun -e "import { chromium } from 'playwright-core'; await (await chromium.launch()).close()"

# Each heavy part runs in its own host test slot when `factory` is installed (CI has none and runs the bare command), so run
# these targets bare: a slot run around them would swallow their step names. All three are declared in project.yaml `steps`,
# so the factory may run them on a step host. `build` runs `dist`, the package's dist that the other two read (their
# `carry`); a step host sends back only what the step `returns`.
has_factory := $(shell command -v factory 2>/dev/null)
slot = $(if $(has_factory),factory slot run --name "basalt-ui-draw $(1)" --,)

typegen: install browser build ## Install from the lockfile, install the browser and emit the gitignored artifacts typecheck needs: the package's dist and .d.ts

build: ## Build the package's dist and .d.ts. Needs make install first
	$(call slot,build) make --no-print-directory dist

# The `build` step itself. `make` by name, never $(MAKE), as for the two steps below.
dist:
	bun run build

# With slots the two steps run one after the other. Without factory they run side by side in one job, as release.yml needs that
# job's run; each step's output is printed whole when it ends, where make can (4.0 or later).
check: check-unwrapped typegen check-cheap ## Run all local validation: typegen, then the generated-file and fmt checks, the light step and the browser step. Non-zero on failure
ifeq ($(has_factory),)
	make --no-print-directory -j2 $(if $(filter output-sync,$(.FEATURES)),-Otarget) light browsers
else
	$(call slot,light) make --no-print-directory light
	$(call slot,browsers) make --no-print-directory browsers
endif

check-fast: check-unwrapped install build check-cheap ## check without the browser step, for a rerun after a rebase
	$(call slot,light) make --no-print-directory light

check-unwrapped:
	@if [ "$$FACTORY_SLOT_ACTIVE" = 1 ] && [ "$$FACTORY_ROLE" = lead ]; then \
		echo "make install, typegen, check and check-fast run bare, not under \`factory slot run\`: the heavy steps take their own slots and the install needs none" >&2; exit 2; fi

check-cheap:
	bun packages/basalt-ui-draw/scripts/gen-library.ts --check
	bun packages/basalt-ui-draw/scripts/gen-dark-filter.ts --check
	bun scripts/licences.ts --check
	bun run fmt:check

# `make` by name, never $(MAKE): that is this host's path to it, which a step host does not have.
# The two steps. Neither installs or builds: a step host has installed from the lockfile and carries dist.
light: ## Lint, typecheck, the tests that start no browser, the web build and the server's doctor
	bun run lint:basalt
	bun run typecheck
	bun run test:light
	bun run --cwd apps/web build
	bun run --cwd apps/server doctor

browsers: ## The tests that start a browser
	bun run test:browsers

image: ## Build the server's container image as basalt-ui-draw:local
	docker build -f apps/server/Dockerfile -t basalt-ui-draw:local --build-arg GIT_SHA=$$(git rev-parse HEAD) .

# The public instance: CI deploys the web app (Worker) and the server (RollHook) on a push to master that touches them (docs/hosting.md).
SITE := https://draw.basalt-ui.com

deploy: ## Nothing to run by hand: CI deploys the web app and the server on a push to master
	@echo 'deployed by CI on push'

version: ## Print the commit the live server was built from, the version field of /api/health
	@curl -fsS --max-time 20 $(SITE)/api/health | jq -r .version

verify: ## Check the live app: / and a deep link answer, the web commit is current, /api is up (its commit current, deployed, /api/me 401)
	@bash scripts/verify-web.sh "$(SITE)"

# PKG has no default: a release names its package (docs/release.md).
# The release tool is basalt-config's basalt-release; it installs nothing, so the frozen install comes first.
release-dry: install ## Preview the next release of PKG=<package> from origin/master; changes nothing
	@bun run basalt-release dry "$(PKG)"

release: install ## Release PKG=<package>: preview, confirm the version, publish from CI, wait for npm
	@bun run basalt-release release "$(PKG)" --after-publish "bash scripts/publish-readme.sh"
