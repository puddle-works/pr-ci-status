# The behaviour runs gh as a subprocess (see the quality-ignore comment).
ACCEPTED_WARNINGS = deno-command

include puddle.mk

.PHONY: test
test: ## Run every extension test
	$(DENO) test --allow-read extensions/models/
