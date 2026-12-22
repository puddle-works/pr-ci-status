# PR and CI status and failure diagnosis

For a GitHub pull request, or a repository's default branch on its own, answer its state, each check with its result, and for each failed job the failed step, the error lines from its log and a likely cause from a fixed list, without calling a model or changing anything on GitHub.

## For the user

Your builder will give you a one-line command to run it. It asks for the values below.

| What to enter | Kind | Default |
|---|---|---|
| The GitHub repository, as owner/name. | string | required |
| The pull request's number. | integer | required |

**You get:**

- **The pull request**: open, closed or merged, and for an open one whether it
  can merge.
- **Each failed job**: the step that failed, up to 20 error lines from its log,
  a likely cause (format, lint, type check, test, dependency or audit,
  permission or secret, timeout, or other), and whether the default branch's
  latest run failed the same job.
- **The rest**: checks still running, cancelled, or waiting for someone. When
  all passed: "Every check passed."

You can also ask about the default branch on its own: the failed jobs in the
latest run of each workflow there.

Or list the checks of a pull request in the repository of the folder you are in:
every check with its state (failed, pending, passed or skipped) and link, failed
first, and whether all passed, some failed or it is still running. This reads no
logs. A cancelled check counts as failed; one that waits for someone is pending.

Or show a pull request in the repository of the folder you are in: title,
author, state, branches, head commit, review decision, whether it can merge,
size, the overall verdict on its checks and the link. A merged one says when it
was merged and its merge commit.

With [puddlerouter](https://swamp-club.com/extensions/@puddleworks/puddlerouter),
type one of these instead ("main" means the default branch, whatever its name):

- `why did OWNER/NAME pr 205 fail`
- `why is OWNER/NAME main failing`
- `check CI on PR 9` (in a checkout of the repository)
- `show me PR 4` (in a checkout of the repository)

### Good to know

- It only reads. Every call is `gh api --method GET`, but for one fixed query for
  a pull request's review decision: GitHub takes that only as a POST, and it can
  only read. It never reruns, comments or merges, and it doesn't wait for checks
  to finish.
- The cause is a guess from fixed patterns, so read the error lines too.
- A line that looks like it holds a password or token is replaced by "(line
  hidden: it looks like it holds a secret)". That is by its shape, so an unusual
  secret that GitHub itself didn't mask can still show.
- It answers within about 7 seconds, for puddlerouter. In a very large
  repository some of it may not be read by then; the answer names what is
  missing.
- GitHub deletes logs after a while (90 days unless the repository says
  otherwise). The failed step is still given.
- Workflows GitHub runs by itself, such as Dependabot's, count like any other.

For `check CI on PR`:

- It looks only at the folder's `origin`, on github.com: in a fork's checkout,
  that is the fork. An ssh host alias is not recognised.
- The answer is as of now; it doesn't wait for pending checks.
- When a newer run of a workflow replaces an older one, the older one's failed
  check is left out once the newer run passed or skipped the check of the same
  name, as `gh pr checks` does. If the older run is started again and passes
  after the newer one failed, the answer stays "some failed".
- An older run that still waits for an approval keeps it "still running".
- `why did … fail` leaves out every check of a replaced run, so when two runs
  overlap it can say "Every check passed." while `check CI on PR` doesn't.

For `show me PR`:

- It looks only at the folder's `origin`, as `check CI on PR` does, and gives the
  same verdict on the checks.
- GitHub gives a review decision only where the branch requires reviews.
  Elsewhere it says so, and counts each reviewer's latest approval or change
  request, whichever commit they looked at.
- What GitHub doesn't give in time, or refuses, is said to be unread; the rest is
  still answered.
- An issue's number gives "4 is an issue, not a PR."

## For the builder

Needs [gh](https://cli.github.com), signed in (`gh auth login`) with access to the
repositories you ask about. Built from the app spec `pr-ci-status`.
See [CLAUDE.md](CLAUDE.md) for the bounded purpose and what is out of scope.

Spec: [where it was agreed](http://127.0.0.1:3002/requests/ce28e98a-4156-41a6-9ec8-d627c86ff7f6), version 2, hash `8816361788e8f8b4eaddfcbfefd88e85ae1554d8e0335695fd0fc1a38fa1866d`.

- Extension: `@puddleworks/pr-ci-status` in `extensions/models/pr_ci_status.ts`
- Entry point: workflow `@puddleworks/pr-ci-status` in
  `workflows/workflow-pr-ci-status.yaml`
- Delivery method: `packaged_script`

Create the model instance the workflow runs:

```bash
swamp model create @puddleworks/pr-ci-status pr-ci-status-model
```

Run it:

```bash
swamp workflow run @puddleworks/pr-ci-status --input repo=<repo> --input number=<number>
```

Ask about the default branch:

```bash
swamp behavior run pr-ci-status-model explainDefaultBranch --input repo=<repo>
```

List the checks of a pull request, in a checkout of its repository (add
`--repo-dir` with the folder swamp runs in):

```bash
swamp behavior run pr-ci-status-model listChecks --input number=<number>
```

Show a pull request, in a checkout of its repository:

```bash
swamp behavior run pr-ci-status-model showPullRequest --input number=<number>
```

Test it:

```bash
DENO=$(swamp doctor extensions --json | jq -r '.denoPath')
$DENO check extensions/models/pr_ci_status.ts
$DENO test --allow-read extensions/models/
```

CI (`.github/workflows/ci.yml`) runs the tests and a publish dry run. The
dry run needs two repository secrets, `SWAMP_API_KEY` and
`SWAMP_SIGNIN_TOKEN`: `swamp auth token create` prints both.
