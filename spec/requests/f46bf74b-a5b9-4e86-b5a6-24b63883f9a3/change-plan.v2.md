# Change plan: pr-ci-status, for another request

Request: Recipe wanted: check CI on PR 9 (version 2)

http://127.0.0.1:3002/requests/f46bf74b-a5b9-4e86-b5a6-24b63883f9a3

pr-ci-status is already built. This request changes it; it does not replace it, and everything the app does for the requests before this one must keep working.

## What the request asks for

Problem: To see whether a PR's CI has passed I open it on GitHub or run gh pr checks by hand in the repo I am working in, then read through the list to find what failed.

Desired outcome: A new method in @puddleworks/pr-ci-status that, for one PR in the current repo, lists each CI check with its state, failing ones first, and gives an overall verdict. A recipe in the same extension answers "check CI on PR 9" without calling a model.

In scope:

- One PR by number in the GitHub repo of the working directory's origin remote
- Each check run and status on the PR's head commit: name, state (passed, failed, pending, skipped) and link. A cancelled check counts as failed and is marked cancelled; one waiting for someone counts as pending
- An overall verdict: all passed, some failed, or still running, with the head commit SHA. While any check is pending the verdict is still running, and it says how many have failed so far

Out of scope:

- Reading failure logs or diagnosing why a check failed, waiting for checks, and merging (request #84 covers guarded merge with CI diagnosis)
- Re-running checks
- PR details beyond checks (request #22 shows a PR)
- Any change to what @puddleworks/pr-ci-status already answers

Constraints:

- Read-only: it changes nothing but its own swamp data
- Answered without calling any model
- GitHub access uses the existing gh login; no token value is ever recorded

Assumptions:

- The phrase is typed in a checkout whose origin remote is on GitHub

## Acceptance criteria

- AC1: Asked "check CI on PR 9", it answers each check on PR 9's head commit with its state, failing first, and an overall verdict
- AC2: Asked "check CI on PR 159", it does the same for PR 159
- AC3: A pending check makes the verdict "still running", never "passed"
- AC4: When the PR has no checks, the answer is "That PR has no CI checks."
- AC5: A PR number that does not exist is reported as not found, not as an error trace

## Phrases to answer

- "check CI on PR 9": Each CI check on PR 9's head commit with its state and link, failing ones first, and whether all passed, some failed or some are still running.
- "check CI on PR 159": The same for PR 159 in the current repo.

With nothing to show, the answer is: That PR has no CI checks.

## The app as it is

Purpose: For a GitHub pull request, or a repository's default branch on its own, answer its state, each check with its result, and for each failed job the failed step, the error lines from its log and a likely cause from a fixed list, without calling a model or changing anything on GitHub.

Out of scope today:

- Rerunning jobs, retargeting, merging or commenting
- Waiting for checks to finish (polling)
- Diagnosing with a model

## What it affects

- Agree with the user any change to the purpose, inputs, settings, output, out of scope or delivery in spec/app-spec.json; do not guess. Something this request puts in scope may be on the app's out-of-scope list today: agree taking it off.
- Write a test (or a manual check) for each acceptance criterion first. The reviewer maps them in spec/requests/f46bf74b-a5b9-4e86-b5a6-24b63883f9a3/acceptance.json; the requests before this one keep their own maps.
- A phrase needs a recipe that answers it: a recipe workflow of its own for a new method, listed in the manifest, or a wider pattern on one that is there. Readiness checks this request's phrases, and its build result reports the recipes that answer them.
- Update the app's section of CLAUDE.md (purpose, inputs, settings, out of scope) and the README to match.
- Keep pr-ci-status.app-definition.json, at the repo's root, in step with the app's settings: it lists each one and whether it is secret, ships in the package (the manifest's additionalFiles), and readiness checks it against the type. An app built before app definitions has none: write it as docs/contracts/app-definition.md in the Factory says, and list it in additionalFiles.
- Bump the manifest's version.
- Change the finished code only where this request needs it; keep everything else as it is.
