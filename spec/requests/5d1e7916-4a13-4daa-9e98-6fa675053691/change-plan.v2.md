# Change plan: pr-ci-status, for another request

Request: Recipe wanted: show me PR 4 (version 2)

http://127.0.0.1:3002/requests/5d1e7916-4a13-4daa-9e98-6fa675053691

pr-ci-status is already built. This request changes it; it does not replace it, and everything the app does for the requests before this one must keep working.

## What the request asks for

Problem: To see where a PR stands I run gh pr view by hand in the repo I am working in, or open it on GitHub, and piece together its state, branches, reviews and checks.

Desired outcome: A new method in @puddleworks/pr-ci-status that, for one PR in the current repo, summarises its title, author, state, branches, review decision, mergeability, size and overall check verdict. A recipe in the same extension answers "show me PR 4" without calling a model.

In scope:

- One PR by number in the GitHub repo of the working directory's origin remote
- Title, author, state (open, draft, merged, closed), head and base branch, head SHA, review decision, mergeability, files changed with additions and deletions, and link
- The review decision is GitHub's own: approved, changes requested or review required. Where GitHub gives none, the answer says so and counts the latest approvals and change requests
- A merged or closed PR says that in place of its mergeability
- The overall check verdict (passed, failed, running or none) as one line, by the same rules as "check CI on PR 9": a cancelled check counts as failed, and any pending check makes it running. It says so when every check was skipped or the checks could not all be read

Out of scope:

- Per-check detail (request #14 checks CI on a PR)
- The diff itself and review comments
- Merging, commenting or changing the PR (request #84 covers guarded merge)
- Any change to what @puddleworks/pr-ci-status already answers

Constraints:

- Read-only: it changes nothing but its own swamp data. The review decision comes from one fixed GitHub query that can only read
- Answered without calling any model
- GitHub access uses the existing gh login; no token value is ever recorded

Assumptions:

- The phrase is typed in a checkout whose origin remote is on GitHub

## Acceptance criteria

- AC1: Asked "show me PR 4", it answers PR 4's title, author, state, head and base branch, head SHA, review decision, mergeability, files changed with additions and deletions, overall check verdict and link
- AC2: Asked "show me PR 159", it does the same for PR 159
- AC3: A merged PR shows when it was merged and its merge commit
- AC4: When the PR number does not exist in the repo, the answer is "That PR was not found in this repo."
- AC5: When the number is an issue in the repo, not a PR, the answer says so: "4 is an issue, not a PR."

## Phrases to answer

- "show me PR 4": PR 4's title, author, state, branches, head SHA, review decision, mergeability, size, overall check verdict and link.
- "show me PR 159": The same summary for PR 159 in the current repo.

With nothing to show, the answer is: That PR was not found in this repo.

## The app as it is

Purpose: For a GitHub pull request, or a repository's default branch on its own, answer its state, each check with its result, and for each failed job the failed step, the error lines from its log and a likely cause from a fixed list, without calling a model or changing anything on GitHub.

Out of scope today:

- Rerunning jobs, retargeting, merging or commenting
- Waiting for checks to finish (polling)
- Diagnosing with a model

## What it affects

- Agree with the user any change to the purpose, inputs, settings, output, out of scope or delivery in spec/app-spec.json; do not guess. Something this request puts in scope may be on the app's out-of-scope list today: agree taking it off.
- Write a test (or a manual check) for each acceptance criterion first. The reviewer maps them in spec/requests/5d1e7916-4a13-4daa-9e98-6fa675053691/acceptance.json; the requests before this one keep their own maps.
- A phrase needs a recipe that answers it: a recipe workflow of its own for a new method, listed in the manifest, or a wider pattern on one that is there. Readiness checks this request's phrases, and its build result reports the recipes that answer them.
- Update the app's section of CLAUDE.md (purpose, inputs, settings, out of scope) and the README to match.
- Keep pr-ci-status.app-definition.json, at the repo's root, in step with the app's settings: it lists each one and whether it is secret, ships in the package (the manifest's additionalFiles), and readiness checks it against the type. An app built before app definitions has none: write it as docs/contracts/app-definition.md in the Factory says, and list it in additionalFiles.
- Bump the manifest's version.
- Change the finished code only where this request needs it; keep everything else as it is.
