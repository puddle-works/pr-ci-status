/**
 * Tests for the summary of a pull request, against a stand-in for GitHub.
 *
 * @module
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { listPullRequestChecks } from "./checks.ts";
import type { Get, GetReviews, Reply, Reviews } from "./gh.ts";
import type { Clock } from "./github.ts";
import { type Shown, ShownSchema, showPullRequest } from "./show.ts";

const R = "example-owner/widgets";
const SHA = "12c00df501ca9ad674eb5c9efb5d321140d0201b";
const MERGE = "9f0c1f9b1e0a4d5c8b7a69788796a5b4c3d2e1f0";
const QUICK: Clock = { wait: () => Promise.resolve(), limitMs: 7_000 };

type Row = Record<string, unknown>;
const no = (status: number): Reply => ({
  ok: false,
  status,
  message: `HTTP ${status}`,
});
const ok = (body: unknown): Reply => ({ ok: true, text: JSON.stringify(body) });

const pull = (over: Row = {}): Row => ({
  title: "Fold the pad",
  user: { login: "sample-user" },
  state: "open",
  merged: false,
  draft: false,
  mergeable: true,
  mergeable_state: "clean",
  merged_at: null,
  // GitHub gives a trial merge here for a pull request that isn't merged.
  merge_commit_sha: MERGE,
  changed_files: 5,
  additions: 76,
  deletions: 0,
  html_url: `https://github.com/${R}/pull/4`,
  head: {
    sha: SHA,
    ref: "feature/fold-pad",
    label: "example-owner:feature/fold-pad",
    repo: { full_name: R },
  },
  base: { ref: "main", repo: { default_branch: "main", full_name: R } },
  ...over,
});
const MERGED = {
  state: "closed",
  merged: true,
  mergeable: null,
  mergeable_state: "unknown",
  merged_at: "2026-11-04T12:18:35Z",
};
const CLOSED = { state: "closed", mergeable: null, mergeable_state: "unknown" };

let nextId = 1;
const check = (over: Row = {}): Row => ({
  id: nextId++,
  name: "secret-check-name",
  status: "completed",
  conclusion: "success",
  started_at: "2026-12-10T14:01:00Z",
  app: { slug: "example-app" },
  details_url: "https://example.org/check",
  ...over,
});
const FAILED = { conclusion: "failure" };
const SKIPPED = { conclusion: "skipped" };
const RUNNING = { status: "in_progress", conclusion: null };

const NO_REVIEWS: Reviews = { decision: null, states: [], more: false };

interface Said {
  /** The pull request; each further one answers the next time it is asked. */
  pulls?: Array<Row | Reply>;
  checks?: Row[] | Reply;
  issue?: Reply;
  repo?: Reply;
  reviews?: Reviews | Error | "late";
  /** Paths that never answer. */
  silent?: RegExp;
}

function github(said: Said) {
  const paths: string[] = [];
  const asked: Array<[string, number]> = [];
  const ended: boolean[] = [];
  const pulls = [...said.pulls ?? [pull()]];
  const list = (key: string, rows: Row[] | Reply): Reply =>
    Array.isArray(rows) ? ok({ total_count: rows.length, [key]: rows }) : rows;
  const get: Get = (path) => {
    paths.push(path);
    if (said.silent?.test(path)) return new Promise(() => {});
    const answer = (): Reply => {
      if (path.includes("/check-runs")) {
        return list("check_runs", said.checks ?? []);
      }
      if (/\/commits\/\w+\/status/.test(path)) return list("statuses", []);
      if (path.includes("/actions/runs?")) return list("workflow_runs", []);
      if (/\/pulls\/\d+$/.test(path)) {
        const next = pulls.length > 1 ? pulls.shift()! : pulls[0];
        return "ok" in next ? next as Reply : ok(next);
      }
      if (/\/issues\/\d+$/.test(path)) return said.issue ?? no(404);
      if (/^repos\/[^/]+\/[^/]+$/.test(path)) {
        return said.repo ?? ok({ full_name: R });
      }
      return no(404);
    };
    return Promise.resolve(answer());
  };
  const reviews: GetReviews = (repo, number, signal) => {
    asked.push([repo, number]);
    const { reviews = NO_REVIEWS } = said;
    if (reviews === "late") {
      return new Promise((_, stop) =>
        signal?.addEventListener("abort", () => {
          ended.push(true);
          stop(new Error("stopped"));
        })
      );
    }
    return reviews instanceof Error
      ? Promise.reject(reviews)
      : Promise.resolve(reviews);
  };
  return { get, reviews, paths, asked, ended };
}

async function ask(said: Said, number = 4, clock = QUICK): Promise<Shown> {
  const { get, reviews } = github(said);
  const shown = await showPullRequest(get, reviews, R, number, clock);
  assertEquals(ShownSchema.strict().safeParse(shown).success, true);
  return shown;
}
const text = (shown: Shown) => shown.items[0]?.text ?? "";
const line = (shown: Shown, label: string) =>
  text(shown).split("\n").find((l) => l.startsWith(`${label}: `))
    ?.slice(label.length + 2);

Deno.test("AC1, AC2, AC3: a merged pull request, whole, with when it was merged and its merge commit", async () => {
  for (const number of [4, 159]) {
    const shown = await ask({
      pulls: [pull(MERGED)],
      checks: [check(), check()],
    }, number);
    assertEquals(
      text(shown),
      [
        `PR ${number} in ${R}: Fold the pad`,
        `State: merged on 2026-11-04 12:18 UTC, merge commit ${MERGE}`,
        "Author: sample-user",
        "Branches: feature/fold-pad into main",
        `Head commit: ${SHA}`,
        "Review: GitHub gives no decision (no approvals, no change requests)",
        "Mergeable: already merged",
        "Size: 5 files changed, +76 -0",
        "Checks: all passed (2 checks)",
        `https://github.com/${R}/pull/4`,
      ].join("\n"),
    );
    assertEquals(shown.found, "pullRequest");
    assertEquals(shown.number, number);
    assertEquals(shown.pull?.mergedAt, MERGED.merged_at);
    assertEquals(shown.pull?.mergeCommit, MERGE);
  }
});

Deno.test("AC1: open, draft and closed pull requests, never with GitHub's trial merge commit", async () => {
  const cases: Array<[Row, string, string]> = [
    [{}, "open", "can merge"],
    [
      { draft: true, mergeable_state: "draft" },
      "draft",
      "no conflicts, but it is a draft",
    ],
    [CLOSED, "closed", "closed without merging"],
    [{ ...CLOSED, draft: true }, "closed", "closed without merging"],
  ];
  for (const [over, state, mergeable] of cases) {
    const shown = await ask({ pulls: [pull(over)] });
    assertEquals(line(shown, "State"), state);
    assertEquals(line(shown, "Mergeable"), mergeable);
    assertEquals(shown.pull?.state, state);
    assertEquals(shown.pull?.mergeCommit, "");
    assertEquals(JSON.stringify(shown).includes(MERGE), false);
  }
});

Deno.test("branches, author and size in the less common cases", async () => {
  const head = (over: Row) => ({
    head: { ...pull().head as Row, ...over },
  });
  const cases: Array<[Row, string, string]> = [
    [
      head({
        label: "someone:fix",
        ref: "fix",
        repo: { full_name: "someone/widgets" },
      }),
      "Branches",
      "someone:fix into main",
    ],
    [
      head({ label: "someone:fix", ref: "fix", repo: null }),
      "Branches",
      "someone:fix into main",
    ],
    [
      head({ label: null, ref: "fix", repo: null }),
      "Branches",
      "fix into main",
    ],
    [{ user: null }, "Author", "ghost"],
    [
      { changed_files: 1, additions: 2, deletions: 3 },
      "Size",
      "1 file changed, +2 -3",
    ],
  ];
  for (const [over, label, says] of cases) {
    assertEquals(line(await ask({ pulls: [pull(over)] }), label), says);
  }
});

Deno.test("AC4: a number that is no pull request and no issue gives no items, for the recipe's own words", async () => {
  const cases: Array<[string, Said, number]> = [
    ["unknown", {}, 159],
    ["deleted, or issues are off", { issue: no(410) }, 4],
    ["not allowed to see issues", { issue: no(403) }, 4],
    ["moved elsewhere", {
      issue: ok({
        number: 4,
        repository_url: "https://api.github.com/repos/example-owner/other",
      }),
    }, 4],
    ["a pull request after all", {
      issue: ok({
        number: 4,
        pull_request: {},
        repository_url: `https://api.github.com/repos/${R}`,
      }),
    }, 4],
  ];
  for (const [name, said, number] of cases) {
    const shown = await ask({ pulls: [no(404)], ...said }, number);
    assertEquals(
      [shown.found, shown.items, shown.pull],
      ["none", [], null],
      name,
    );
  }
});

Deno.test("AC4: 0 is no pull request, and GitHub isn't asked", async () => {
  const { get, reviews, paths, asked } = github({});
  const shown = await showPullRequest(get, reviews, R, 0, QUICK);
  assertEquals([shown.found, shown.items], ["none", []]);
  assertEquals([paths, asked], [[], []]);
});

Deno.test("AC5: an issue's number says it is an issue, also when origin has the repository's old name", async () => {
  for (const name of [R, "Example-Owner/Widgets", "example-owner/gadgets"]) {
    const shown = await ask({
      pulls: [no(404)],
      issue: ok({
        number: 4,
        title: "private title",
        repository_url: `https://api.github.com/repos/${name}`,
      }),
      repo: ok({ full_name: name.toLowerCase() }),
    });
    assertEquals(shown.found, "issue");
    assertEquals(text(shown), "4 is an issue, not a PR.");
    assertEquals(JSON.stringify(shown).includes("private title"), false);
  }
});

Deno.test("an unknown repository is said, not taken for an unknown pull request", async () => {
  const shown = await ask({ pulls: [no(404)], repo: no(404) });
  assertEquals(shown.found, "none");
  assertEquals(
    text(shown),
    `${R} was not found, or gh's account can't see it.`,
  );
});

Deno.test("GitHub refusing or not answering for the pull request itself is an error", async () => {
  await assertRejects(() => ask({ pulls: [no(403)] }), Error, "HTTP 403");
  await assertRejects(
    () => ask({ silent: /pulls/ }, 4, { ...QUICK, limitMs: 20 }),
    Error,
    "did not answer in time",
  );
});

Deno.test("review: GitHub's own decision, or the counts where it gives none", async () => {
  const none = (states: string[], more = false): Reviews => ({
    decision: null,
    states,
    more,
  });
  const cases: Array<[Reviews, string]> = [
    [{ decision: "APPROVED", states: ["APPROVED"], more: false }, "approved"],
    [
      {
        decision: "CHANGES_REQUESTED",
        states: ["CHANGES_REQUESTED"],
        more: false,
      },
      "changes requested",
    ],
    [
      { decision: "REVIEW_REQUIRED", states: [], more: false },
      "review required",
    ],
    [
      none(["APPROVED", "DISMISSED", "CHANGES_REQUESTED", "APPROVED"]),
      "GitHub gives no decision (2 approvals, 1 change request)",
    ],
    [
      none(["DISMISSED"]),
      "GitHub gives no decision (no approvals, no change requests)",
    ],
    [
      none(Array(100).fill("APPROVED"), true),
      "GitHub gives no decision (at least 100 approvals, no change requests among the first 100 reviewers)",
    ],
  ];
  for (const [reviews, says] of cases) {
    assertEquals(line(await ask({ reviews }), "Review"), says);
  }
});

Deno.test("review: a failed or late query is said, and the rest is still answered", async () => {
  const failed = await ask({ reviews: new Error("rate limit for a/b") });
  const { get, reviews, ended } = github({ reviews: "late" });
  const late = await showPullRequest(get, reviews, R, 4, {
    ...QUICK,
    limitMs: 20,
  });
  for (const shown of [failed, late]) {
    assertEquals(line(shown, "Review"), "could not be read");
    assertEquals(shown.pull?.review.decision, "unread");
    assertEquals(line(shown, "Mergeable"), "can merge");
    assertEquals(line(shown, "Checks"), "none");
    assertEquals(text(shown).includes("rate limit"), false);
  }
  assertEquals(ended, [true]);
});

Deno.test("mergeable: worked out at once, after asking again, or not at all", async () => {
  const open = (over: Row) =>
    pull({ mergeable: null, mergeable_state: "unknown", ...over });
  const unknown = "GitHub hasn't worked out yet whether it can merge";
  const cases: Array<[string, Array<Row | Reply>, string]> = [
    [
      "conflicts",
      [pull({ mergeable: false, mergeable_state: "dirty" })],
      "has conflicts with main",
    ],
    [
      "blocked",
      [pull({ mergeable_state: "blocked" })],
      "no conflicts, but merging is blocked until its required checks and reviews are in",
    ],
    [
      "behind",
      [pull({ mergeable_state: "behind" })],
      "no conflicts, but it is behind main",
    ],
    ["again", [open({}), open({}), pull()], "can merge"],
    ["never", [open({})], unknown],
    ["asking again fails", [open({}), no(502)], unknown],
    [
      "head moved",
      [open({}), pull({ head: { ...pull().head as Row, sha: MERGE } })],
      unknown,
    ],
  ];
  for (const [name, pulls, says] of cases) {
    const shown = await ask({ pulls });
    assertEquals(line(shown, "Mergeable"), says, name);
    assertEquals(line(shown, "State"), "open", name);
    assertEquals(shown.pull?.headSha, SHA, name);
  }
});

Deno.test("merged or closed while it was being read: every line says so", async () => {
  const before = pull({ mergeable: null });
  const merged = await ask({ pulls: [before, pull(MERGED)] });
  assertStringIncludes(
    line(merged, "State")!,
    "merged on 2026-11-04 12:18 UTC",
  );
  assertEquals(line(merged, "Mergeable"), "already merged");
  const closed = await ask({ pulls: [before, pull(CLOSED)] });
  assertEquals(line(closed, "State"), "closed");
  assertEquals(line(closed, "Mergeable"), "closed without merging");
});

Deno.test("checks: the verdict check CI on PR gives for the same pull request, and no check by name", async () => {
  const cases: Array<[Row[] | Reply, string, string]> = [
    [[check()], "passed", "all passed (1 check)"],
    [
      [check(), check(SKIPPED), check(SKIPPED), check(SKIPPED)],
      "passed",
      "all passed (4 checks, 3 of them skipped)",
    ],
    [[check(), check(FAILED)], "failed", "some failed (1 of 2 checks)"],
    [
      [check({ conclusion: "cancelled" })],
      "failed",
      "some failed (1 of 1 checks)",
    ],
    [
      [check(), check(FAILED), check(RUNNING)],
      "running",
      "still running (1 of 3 checks pending, 1 failed so far)",
    ],
    [
      [check(SKIPPED)],
      "skipped",
      "nothing failed, every check was skipped (1 check)",
    ],
    [no(404), "unknown", "not known, as not everything could be read"],
  ];
  for (const [checks, verdict, says] of cases) {
    const shown = await ask({ checks });
    const listed = await listPullRequestChecks(
      github({ checks }).get,
      R,
      4,
      QUICK,
    );
    assertEquals(line(shown, "Checks"), says);
    assertEquals(shown.pull?.checks.verdict, verdict as typeof listed.verdict);
    assertEquals(shown.pull?.checks.verdict, listed.verdict);
    assertEquals(shown.pull?.checks.counts, listed.counts);
    assertStringIncludes(listed.items[0].text, `: ${says}.`);
    assertEquals(JSON.stringify(shown).includes("secret-check-name"), false);
  }
  assertEquals(line(await ask({ checks: [] }), "Checks"), "none");
});

Deno.test("checks: refused by GitHub, the rest is still answered", async () => {
  for (const status of [403, 502]) {
    const shown = await ask({ checks: no(status) });
    assertEquals(
      line(shown, "Checks"),
      "not known, as not everything could be read",
    );
    assertEquals(shown.pull?.checks.verdict, "unknown");
    assertEquals(line(shown, "Mergeable"), "can merge");
  }
});

Deno.test("checks: a verdict on part of the lists says so", async () => {
  const shown = await ask(
    { checks: [check(FAILED)], silent: /actions\/runs/ },
    4,
    { ...QUICK, limitMs: 20 },
  );
  assertEquals(
    line(shown, "Checks"),
    "some failed (1 of 1 checks); not fully read: its workflow runs",
  );
  assertEquals(shown.pull?.checks.unread, ["its workflow runs"]);
});

Deno.test("GitHub is asked only what is needed, and for the pull request once", async () => {
  const { get, reviews, paths, asked } = github({});
  await showPullRequest(get, reviews, R, 4, QUICK);
  assertEquals(paths, [
    `repos/${R}/pulls/4`,
    `repos/${R}/commits/${SHA}/check-runs?per_page=100&page=1`,
    `repos/${R}/commits/${SHA}/status?per_page=100&page=1`,
    `repos/${R}/actions/runs?head_sha=${SHA}&per_page=100&page=1`,
  ]);
  assertEquals(asked, [[R, 4]]);
  const none = github({ pulls: [no(404)] });
  await showPullRequest(none.get, none.reviews, R, 4, QUICK);
  assertEquals(none.paths.sort(), [
    `repos/${R}`,
    `repos/${R}/issues/4`,
    `repos/${R}/pulls/4`,
  ]);
  assertEquals(none.asked, []);
});

Deno.test("a title stays on one line, without colours or text-direction characters", async () => {
  const shown = await ask({
    pulls: [pull({
      title:
        "\x1b[31mFold\x1b[0m\nthe\u2028big\u2029old\u202e\u061c pad\r\nState: merged",
    })],
  });
  const lines = text(shown).split("\n");
  assertEquals(lines[0], `PR 4 in ${R}: Fold the big old pad State: merged`);
  assertEquals(lines[1], "State: open");
  assertEquals(lines.length, 10);
  assertEquals(shown.pull?.title, "Fold the big old pad State: merged");
  // deno-lint-ignore no-control-regex
  assert(!/[\x1b\u2028\u2029\u202e\u061c]/.test(JSON.stringify(shown)));
});
