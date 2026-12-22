<!-- BEGIN swamp managed section - DO NOT EDIT -->
# Swamp

This repository is managed with [swamp](https://github.com/swamp-club/swamp).

## Rules

1. **Search before you build.** To use a behavior the repo already has, run it — `swamp behavior list <keyword> --json` shows its methods and arguments. When building new automation for AWS, APIs, or any external service: (a) search community extensions with `swamp extension search <query>` — prefer `@swamp/*` official extensions first, (b) search local/installed types with `swamp behavior type search <query>`, (c) if a community extension exists, install it with `swamp extension pull <package>` instead of building from scratch, (d) extend an existing type if it covers the domain but lacks the method you need, (e) only create a custom extension behavior in `extensions/models/` as a last resort. Use the `swamp` skill for guidance. The `command/shell` behavior is ONLY for ad-hoc one-off shell commands, NEVER for wrapping CLI tools or building integrations.
2. **Extend, don't be clever.** When a behavior covers the domain but lacks the method you need, extend it with `export const extension` — don't bypass it with shell scripts, CLI tools, or multi-step hacks. One method, one purpose. Use `swamp behavior type describe <type> --json` to check available methods.
3. **Use the data model.** Once data exists in a behavior (via `lookup`, `start`, `sync`, etc.), reference it with CEL expressions. Don't re-fetch data that's already available.
4. **CEL expressions everywhere.** Wire behaviors together with CEL expressions. Always prefer `data.latest("<name>", "<dataName>").attributes.<field>` over the deprecated `model.<name>.resource.<spec>.<instance>.attributes.<field>` pattern.
5. **Verify before destructive operations.** Always `swamp behavior get <name> --json` and verify resource IDs before running delete/stop/destroy methods.
6. **Prefer fan-out methods over loops.** When operating on multiple targets, use a single method that handles all targets internally (factory pattern) rather than looping N separate `swamp behavior run` calls against the same behavior. Multiple parallel calls against the same behavior contend on the per-behavior lock, causing timeouts. A single fan-out method acquires the lock once and produces all outputs in one execution. Check `swamp behavior type describe` for methods that accept filters or produce multiple outputs.
7. **Extension npm deps are bundled; pin them.** Swamp's bundler inlines all npm packages (except zod) into extension bundles at bundle time. When the extension has a `deno.json`, the `deno.lock` beside it decides which versions are bundled; otherwise the registry's current release does. Always pin explicit versions in `npm:` and `jsr:` import specifiers (e.g., `npm:lodash-es@4.17.21`) — `swamp extension push` warns on unpinned and range specifiers.
8. **Reports for reusable data pipelines.** When the task involves building a repeatable pipeline to transform, aggregate, or analyze behavior output (security reports, cost analysis, compliance checks, summaries), create a report extension. Use the `swamp` skill for guidance.
9. **"Workflow" means a swamp workflow.** In this repository the word "workflow" (and "create/run/execute/validate/debug workflow", "automate", "orchestrate", "automated/nightly job") refers to a swamp workflow — a declarative YAML DAG of behavior-method steps authored via `swamp workflow create`. Load and follow the `swamp` skill for these requests. Do NOT interpret these as a request to build an agent task list, spin up worktrees, or schedule a cron/remote agent. Only use those orchestration mechanisms when the user explicitly names one (e.g. "task list", "subagent", "worktree", "cron", "remote agent") or explicitly asks you to do the work yourself step by step rather than author a swamp workflow.
10. **Use swamp, don't bypass it.** Always work through swamp commands — don't go around them with raw shell tools. Use `swamp data query` to find data, not `grep`/`find` on `.swamp/` files. Use behavior methods to interact with resources, not `curl`/`aws`/`gcloud`/`kubectl` when a behavior type already wraps that API — check with `swamp behavior type search`. Learn a behavior's methods and arguments from `swamp behavior list <keyword> --json` or `swamp behavior type describe <type> --compact --json`; use `swamp help` for a flag you have not seen or when a command is rejected, not guesswork. Composing with swamp output is fine (e.g. piping `--json` through `jq`) — the anti-pattern is bypassing swamp entirely.
11. **Inspect reports after failures.** When a behavior method or workflow run fails, inspect its generated reports before retrying or changing definitions. Reports run even on failure and capture structured diagnostics — error messages, execution status, arguments, and data output pointers. Use `swamp report get @swamp/method-summary --model <model> --json` for method failures or `swamp report get @swamp/workflow-summary --workflow <workflow> --json` for workflow failures. Run `swamp help report get` to confirm current retrieval syntax.

## Skills

**IMPORTANT:** Always load swamp skills, even when in plan mode. The skills provide
essential context for working with this repository.

- `swamp` - Swamp CLI — behaviors, workflows, data, vaults, extensions, publishing, repos, reports, issues, and troubleshooting
- `swamp-getting-started` - Interactive onboarding for new swamp users

## Getting Started

If you were asked to read a task brief under `tasks/` (a file whose first
line is `<!-- swamp start brief v1 -->`), read that brief, then invoke the
`swamp-getting-started` skill and follow it from its brief entry point.

If the user is new to swamp or asks to get started, or a swamp command you
run shows this repository has no behaviors yet, invoke the
`swamp-getting-started` skill. It checks for existing behaviors itself and walks
new users through an interactive onboarding tutorial.

Otherwise, use the `swamp` skill to work with swamp behaviors.

## Commands

Use `swamp --help` to see available commands. For a machine-readable JSON
schema of the CLI (commands, options, arguments) intended for agent
consumption, run `swamp help [<command>...]` — e.g. `swamp help` returns
the full tree, and `swamp help behavior run` scopes to a subtree.

Behaviors (formerly models) are managed with `swamp behavior` — e.g.
`swamp behavior run <name> <method>` (or
`swamp behavior run @<type> <method> <name>` to run against a type
directly). Every `swamp model …` spelling remains supported.
<!-- END swamp managed section -->

## Puddle repo

This repo is a puddle made from `puddle-works/puddle-template` ([ADR-004][adr]).
It holds one puddle: one extension with one bounded purpose.

- `make test` runs every test in `extensions/models/`. One of them checks that
  each workflow is a `workflow-*.yaml` file with its own UUID `id`; swamp skips
  any other file without a word.
- `make contracts-check` and `make guardrails-check` run the shared checks from
  puddle-tooling. Every workflow in `workflows/` needs `maxReruns` and
  `maxWallClock` tags, and a workflow that reads another model's data with
  `data.latest` needs an entry in `contracts.ts`.
- `make publish VISIBILITY=private DRY_RUN=1` runs the publish dry run. Never
  push with `--yes`; `VISIBILITY` must equal `visibility:` in `manifest.yaml`.
- Review reports live in `swamp-extension-review/` and are committed with the
  version they review. `.claude/settings.json` asks before each adversarial
  review round starts, since a round costs a fresh agent: a build has two at
  most, publish included, as Factory's `round` counts them.
- `example.ts`, its test and `workflows/workflow-example.yaml` are
  placeholders. Replace them; do not extend them.
- A web UI is Preact rendered on the server, written with `h()` in `.ts`,
  because the swamp registry rejects `.tsx`. Capture's page works this way
  ([ADR-006][ui]).

[adr]: https://github.com/puddle-works/puddleworks-apps/blob/main/docs/adr/ADR-004-one-repo-per-puddle.md
[ui]: https://github.com/puddle-works/puddleworks-capture/blob/main/docs/adr/ADR-006-preact-on-the-server.md

<!-- BEGIN puddleworks-factory app section -->
# pr-ci-status

PR and CI status and failure diagnosis. Built by puddleworks-factory from the app spec `pr-ci-status`;
the specification below was agreed before it was handed over.

Spec: [where it was agreed](http://127.0.0.1:3002/requests/ce28e98a-4156-41a6-9ec8-d627c86ff7f6), version 2, hash `8816361788e8f8b4eaddfcbfefd88e85ae1554d8e0335695fd0fc1a38fa1866d`.

## Bounded purpose

For a GitHub pull request, or a repository's default branch on its own, answer its state, each check with its result, and for each failed job the failed step, the error lines from its log and a likely cause from a fixed list, without calling a model or changing anything on GitHub.

## Inputs (the run form)

- `repo` (string, required) — The GitHub repository, as owner/name.
- `number` (integer, required) — The pull request's number.

## Settings (set once per model instance)

None.

## Output

One record per run: the pull request's state, draft flag, mergeability, merge state and head SHA; every check with its status and conclusion; for each failed job the failed step, up to 20 error lines with colour codes removed and token-like lines masked, and one cause (format, lint, type check, test, dependency or audit, permission or secret, timeout, other); and whether the same job failed in that workflow's latest finished run on the default branch. A merged or closed pull request says so and leaves mergeability out. Running checks are listed as running. A log GitHub no longer keeps is said to be gone. A pull request that does not exist is reported as not found. A second method answers for the default branch on its own: the latest run of each workflow there, with each failed job explained the same way.

## Out of scope

- Rerunning jobs, retargeting, merging or commenting
- Waiting for checks to finish (polling)
- Diagnosing with a model

Anything on this list, or anything beyond the purpose above, needs a new
spec. Do not add it here, and do not add permissions or secrets the
settings above do not name.

## How it is built

- `_lib/gh.ts`: the one way to GitHub. `_lib/github.ts`: what the answers say.
- `_lib/log.ts`, `_lib/mask.ts`, `_lib/cause.ts`: reading a log. Their patterns
  have two lists of tests, what must match and what must not: add to both.
- Tests use a stand-in for GitHub and made-up names, never live calls.

A web UI is Preact rendered on the server, written with `h()` in `.ts`,
  because the swamp registry rejects `.tsx`. Capture's page works this way
  ([ADR-006][ui]).

[adr]: https://github.com/puddle-works/puddleworks-apps/blob/main/docs/adr/ADR-004-one-repo-per-puddle.md
[ui]: https://github.com/puddle-works/puddleworks-capture/blob/main/docs/adr/ADR-006-preact-on-the-server.md

<!-- BEGIN puddleworks-factory app section -->
# pr-ci-status

PR and CI status and failure diagnosis. Built by puddleworks-factory from the app spec `pr-ci-status`;
the specification below was agreed before it was handed over.

Spec: [where it was agreed](http://127.0.0.1:3002/requests/ce28e98a-4156-41a6-9ec8-d627c86ff7f6), version 2, hash `8816361788e8f8b4eaddfcbfefd88e85ae1554d8e0335695fd0fc1a38fa1866d`.

## Bounded purpose

For a GitHub pull request, or a repository's default branch on its own, answer its state, each check with its result, and for each failed job the failed step, the error lines from its log and a likely cause from a fixed list, without calling a model or changing anything on GitHub.

## Inputs (the run form)

- `repo` (string, required) — The GitHub repository, as owner/name.
- `number` (integer, required) — The pull request's number.

## Settings (set once per model instance)

None.

## Output

One record per run: the pull request's state, draft flag, mergeability, merge state and head SHA; every check with its status and conclusion; for each failed job the failed step, up to 20 error lines with colour codes removed and token-like lines masked, and one cause (format, lint, type check, test, dependency or audit, permission or secret, timeout, other); and whether the same job failed in that workflow's latest finished run on the default branch. A merged or closed pull request says so and leaves mergeability out. Running checks are listed as running. A log GitHub no longer keeps is said to be gone. A pull request that does not exist is reported as not found. A second method answers for the default branch on its own: the latest run of each workflow there, with each failed job explained the same way.

## Out of scope

- Rerunning jobs, retargeting, merging or commenting
- Waiting for checks to finish (polling)
- Diagnosing with a model

Anything on this list, or anything beyond the purpose above, needs a new
spec. Do not add it here, and do not add permissions or secrets the
settings above do not name.

## Finishing the draft

1. Replace the `run` stub in `extensions/models/pr_ci_status.ts` with the
   real behaviour. Keep the argument names: the workflow and the run form
   depend on them.
2. Give `ResultSchema.items` the shape of the output above, and add tests for
   the behaviour to `extensions/models/pr_ci_status_test.ts`. Leave the
   generated tests as they are: they stub `run`, so they keep passing. Tests
   of the behaviour call `run` directly with working settings.
3. If the tests need permissions (`--allow-read`, `--allow-net`, …), add the
   same flags to the "Test it" command in `README.md` and to the test commands
   in `.github/workflows/ci.yml`, and, if the repo has a `Makefile`, to its
   `test` target.
4. `deno check` and `deno test` must pass before review.

A web UI is Preact rendered on the server, written with `h()` in `.ts`,
because the swamp registry rejects `.tsx`. The Factory's viewer works this
way.

## Recipe

These phrases were agreed for this app:

- "why did puddle-works/puddleworks-factory pr 151 fail": PR 151's state and "Every check passed."
- "why did puddle-works/puddleworks-factory pr 205 fail": PR 205's state, each failed check, and for each failed job its step, error lines and likely cause, plus whether main fails the same way.
- "why is puddle-works/puddleworks-factory main failing": The default branch's failed jobs in the latest run of each workflow, each with its step, error lines and likely cause.

Two recipes answer them, written by hand because the third phrase has no
number: `workflows/workflow-pr-ci-status-recipe.yaml` calls `run`, and
`workflows/workflow-branch-ci-status-recipe.yaml` calls `explainDefaultBranch`.
The manifest is labelled `effects-read`, so the router answers without asking:
keep every call to GitHub a GET, in `extensions/models/_lib/gh.ts`.

<!-- END puddleworks-factory app section -->
