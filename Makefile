.PHONY: help typegen check release release-dry
.DEFAULT_GOAL := help

help: ## Show targets
	@awk 'BEGIN{FS=":.*##"; printf "Targets:\n"} /^[a-zA-Z_-]+:.*##/ {printf "  \033[36m%-12s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

typegen: ## Install from the lockfile and emit the gitignored artifacts typecheck needs: the package's dist and .d.ts
	bun install --frozen-lockfile
	bun run build

check: typegen ## Run all local validation: typegen, then fmt check, lint, typecheck and tests (bun run pre). Non-zero on failure
	bun run pre

# PKG has no default: a release names its package (docs/release.md).
release-dry: ## Preview the next release of PKG=<package> from origin/master; changes nothing
	@bash scripts/release.sh dry "$(PKG)"

release: ## Release PKG=<package>: preview, confirm the version, publish from CI, wait for npm
	@bash scripts/release.sh release "$(PKG)"
