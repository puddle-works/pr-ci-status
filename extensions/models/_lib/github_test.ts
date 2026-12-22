/**
 * Tests for the answers, against a stand-in for GitHub.
 *
 * @module
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import type { Get, Reply } from "./gh.ts";
import {
  type Clock,
  explainBranch,
  explainPullRequest,
  until,
} from "./github.ts";

const R = "example-owner/widgets";
const SHA = "12c00df501ca9ad674eb5c9efb5d321140d0201b";

type Page = unknown | Reply | (() => Promise<Reply>);

/** A GitHub that knows these paths; a query it isn't given is ignored. */
function github(pages: Record<string, Page>): { get: Get; paths: string[] } {
  const paths: string[] = [];
  const get: Get = async (path) => {
    paths.push(path);
    const page = pages[path] ?? pages[path.split("?")[0]];
    if (typeof page === "function") return await page();
    if (page === undefined) {
      return { ok: false, status: 404, message: "gh: Not Found (HTTP 404)" };
    }
    if (typeof page === "object" && page !== null && "ok" in page) {
      return page as Reply;
    }
    return {
      ok: true,
      text: typeof page === "string" ? page : JSON.stringify(page),
    };
  };
  return { get, paths };
}

/** A clock that doesn't wait. */
const QUICK: Clock = { wait: () => Promise.resolve(), limitMs: 7_000 };

const pull = (over: Record<string, unknown> = {}) => ({
  state: "open",
  merged: false,
  draft: false,
  mergeable: true,
  mergeable_state: "clean",
  html_url: `https://github.com/${R}/pull/7`,
  head: { sha: SHA },
  base: { ref: "main", repo: { default_branch: "main" } },
  ...over,
});

const run = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  name: "ci",
  workflow_id: 1,
  event: "pull_request",
  status: "completed",
  conclusion: "success",
  created_at: "2026-12-10T14:59:00Z",
  html_url: `https://github.com/${R}/actions/runs/${id}`,
  head_sha: SHA,
  head_repository: { full_name: R },
  ...over,
});

const check = (
  id: number,
  runId: number,
  over: Record<string, unknown> = {},
) => ({
  id,
  name: "check",
  status: "completed",
  conclusion: "success",
  app: { slug: "github-actions" },
  details_url: `https://github.com/${R}/actions/runs/${runId}/job/${id}`,
  ...over,
});

const FAILED = { conclusion: "failure" };

const job = (id: number, over: Record<string, unknown> = {}) => ({
  id,
  name: "check",
  status: "completed",
  conclusion: "failure",
  html_url: `https://github.com/${R}/actions/runs/10/job/${id}`,
  steps: [
    {
      name: "Set up job",
      conclusion: "success",
      started_at: "2026-12-10T14:59:14Z",
      completed_at: "2026-12-10T14:59:15Z",
    },
    {
      name: "Format",
      conclusion: "failure",
      started_at: "2026-12-10T14:59:19Z",
      completed_at: "2026-12-10T14:59:20Z",
    },
  ],
  ...over,
});

const LOG = [
  "2026-12-10T14:59:19.8406476Z ##[group]Run deno fmt --check",
  "2026-12-10T14:59:19.8407039Z deno fmt --check",
  "2026-12-10T14:59:19.8456024Z ##[endgroup]",
  "2026-12-10T14:59:20.1656100Z error: Found 1 not formatted file in 143 files",
  "2026-12-10T14:59:20.1832474Z ##[error]Process completed with exit code 1.",
].join("\n");

const checks = (...list: unknown[]) => ({
  total_count: list.length,
  check_runs: list,
});
const runs = (...list: unknown[]) => ({
  total_count: list.length,
  workflow_runs: list,
});
const jobs = (...list: unknown[]) => ({ total_count: list.length, jobs: list });
/** What GitHub gives when there are no older-style statuses. */
const NO_STATUSES = { state: "pending", total_count: 0, statuses: [] };

/** A pull request with these checks from run 10, and nothing on main. */
function withChecks(
  list: unknown[],
  more: Record<string, Page> = {},
): Record<string, Page> {
  return {
    [`repos/${R}/pulls/7`]: pull(),
    [`repos/${R}/commits/${SHA}/check-runs`]: checks(...list),
    [`repos/${R}/commits/${SHA}/status`]: NO_STATUSES,
    [`repos/${R}/actions/runs`]: runs(run(10)),
    [`repos/${R}/actions/workflows/1/runs`]: runs(),
    ...more,
  };
}

/** One failed job, its log, and main's latest run of the workflow. */
const oneFailure = (more: Record<string, Page> = {}) =>
  withChecks([check(100, 10, FAILED)], {
    [`repos/${R}/actions/runs/10/jobs`]: jobs(job(100)),
    [`repos/${R}/actions/jobs/100/logs`]: LOG,
    ...more,
  });

const ask = async (pages: Record<string, Page>, clock = QUICK) => {
  const { get, paths } = github(pages);
  const items = await explainPullRequest(get, R, 7, clock);
  return { items, paths, text: items.map((i) => i.text).join("\n") };
};
const askBranch = async (pages: Record<string, Page>, clock = QUICK) => {
  const { get } = github(pages);
  const items = await explainBranch(get, R, clock);
  return { items, text: items.map((i) => i.text).join("\n") };
};

Deno.test("AC1: a failed job is given with its step, error lines and cause", async () => {
  const { items, text } = await ask(oneFailure({
    [`repos/${R}/pulls/7`]: pull({
      state: "closed",
      merged: true,
      mergeable: null,
      mergeable_state: "unknown",
    }),
  }));
  const failed = items.find((i) => i.kind === "failedJob");
  assert(failed?.kind === "failedJob");
  assertEquals(failed.step, "Format");
  assertEquals(failed.cause, "format");
  assertEquals(failed.lines, [
    "error: Found 1 not formatted file in 143 files",
  ]);
  assertEquals(failed.log, "read");
  assertStringIncludes(text, `PR 7 in ${R}: merged`);
  assertStringIncludes(text, "1 of 1 checks failed");
  assertStringIncludes(text, `check (ci) failed at step "Format"`);
  assertStringIncludes(text, "Likely cause: format");
  assertStringIncludes(text, "Found 1 not formatted file");
  assertEquals(/unknown|mergeab/i.test(text), false, text);
});

Deno.test("AC1: whether an open pull request can merge", async () => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{}, "can merge"],
    [{ mergeable: false, mergeable_state: "dirty" }, "has conflicts with main"],
    [{ mergeable_state: "blocked" }, "merging is blocked"],
    [{ mergeable_state: "behind" }, "behind main"],
    [
      { mergeable_state: "unstable" },
      "can merge, though not every check passed",
    ],
    [{ draft: true, mergeable_state: "draft" }, "draft"],
  ];
  for (const [over, says] of cases) {
    const { text } = await ask(withChecks([check(1, 10)], {
      [`repos/${R}/pulls/7`]: pull(over),
    }));
    assertStringIncludes(text, "open");
    assertStringIncludes(text, says);
  }
});

Deno.test("AC1: GitHub is asked again when it hasn't worked out whether it can merge", async () => {
  let asked = 0;
  const unknown = pull({ mergeable: null, mergeable_state: "unknown" });
  const answer = (after: number) => (): Promise<Reply> => {
    asked++;
    return Promise.resolve({
      ok: true,
      text: JSON.stringify(asked > after ? pull() : unknown),
    });
  };
  const second = await ask(
    withChecks([check(1, 10)], { [`repos/${R}/pulls/7`]: answer(2) }),
  );
  assertStringIncludes(second.text, "can merge");
  assertEquals(asked, 3);
  asked = 0;
  const never = await ask(
    withChecks([check(1, 10)], { [`repos/${R}/pulls/7`]: answer(99) }),
  );
  assertStringIncludes(
    never.text,
    "GitHub hasn't worked out yet whether it can merge",
  );
  assertEquals(asked, 4);
});

Deno.test("AC1: several failed jobs are each explained", async () => {
  const { items } = await ask(withChecks(
    [
      check(100, 10, FAILED),
      check(101, 10, { ...FAILED, name: "lint" }),
      check(102, 10, { name: "build" }),
    ],
    {
      [`repos/${R}/actions/runs/10/jobs`]: jobs(
        job(100),
        job(101, { name: "lint" }),
        job(102, { name: "build", conclusion: "success" }),
      ),
      [`repos/${R}/actions/jobs/100/logs`]: LOG,
      [`repos/${R}/actions/jobs/101/logs`]: LOG,
    },
  ));
  assertEquals(
    items.filter((i) => i.kind === "failedJob").map((i) =>
      i.kind === "failedJob" && i.name
    ),
    ["check", "lint"],
  );
});

Deno.test("AC1: a log GitHub no longer keeps, or can't give, still leaves the job", async () => {
  for (
    const [status, log, says] of [
      [404, "gone", "GitHub no longer keeps its log"],
      [410, "gone", "GitHub no longer keeps its log"],
      [500, "unreadable", "Its log could not be read"],
    ] as const
  ) {
    const { items, text } = await ask(oneFailure({
      [`repos/${R}/actions/jobs/100/logs`]: { ok: false, status, message: "x" },
    }));
    const failed = items.find((i) => i.kind === "failedJob");
    assert(failed?.kind === "failedJob");
    assertEquals(failed.log, log);
    assertEquals(failed.lines, []);
    assertEquals(failed.cause, "format");
    assertStringIncludes(text, says);
  }
});

Deno.test("AC1: what isn't back in time is given up, and the rest is answered", async () => {
  const never = () => new Promise<Reply>(() => {});
  const { items, text } = await ask(
    oneFailure({
      [`repos/${R}/actions/jobs/100/logs`]: never,
      [`repos/${R}/actions/workflows/1/runs`]: never,
    }),
    { ...QUICK, limitMs: 20 },
  );
  const failed = items.find((i) => i.kind === "failedJob");
  assert(failed?.kind === "failedJob");
  assertEquals(failed.log, "late");
  assertStringIncludes(text, `failed at step "Format"`);
  assertStringIncludes(text, "not read in time");
});

Deno.test("AC1: a job stopped at its time limit is a timeout, at the step it was in", async () => {
  const { items, text } = await ask(withChecks(
    [check(100, 10, { conclusion: "timed_out" })],
    {
      [`repos/${R}/actions/runs/10/jobs`]: jobs(job(100, {
        conclusion: "timed_out",
        steps: [
          {
            name: "Build",
            conclusion: "success",
            started_at: null,
            completed_at: null,
          },
          {
            name: "Test",
            conclusion: "cancelled",
            started_at: null,
            completed_at: null,
          },
          {
            name: "Post",
            conclusion: "skipped",
            started_at: null,
            completed_at: null,
          },
        ],
      })),
      [`repos/${R}/actions/jobs/100/logs`]: "",
    },
  ));
  const failed = items.find((i) => i.kind === "failedJob");
  assert(failed?.kind === "failedJob");
  assertEquals([failed.step, failed.cause], ["Test", "timeout"]);
  assertStringIncludes(text, `failed at step "Test"`);
});

Deno.test("AC1: a failed check from elsewhere is listed without a log", async () => {
  const pages = withChecks([
    check(1, 10),
    check(2, 0, {
      ...FAILED,
      name: "review bot",
      app: { slug: "some-app" },
      details_url: "https://example.com/2",
    }),
  ], {
    [`repos/${R}/commits/${SHA}/status`]: {
      state: "failure",
      total_count: 2,
      statuses: [
        {
          context: "old ci",
          state: "error",
          target_url: "https://example.com/3",
        },
        { context: "coverage", state: "success", target_url: null },
      ],
    },
  });
  const { items, text } = await ask(pages);
  assertEquals(items.filter((i) => i.kind === "failedCheck").length, 2);
  assertStringIncludes(text, "2 of 4 checks failed");
  assertStringIncludes(text, "review bot failed");
  assertStringIncludes(text, "old ci failed");
  assertStringIncludes(text, "no log to read");
});

Deno.test("AC1: a workflow that never started is a failure, though it has no check", async () => {
  const { items, text } = await ask(withChecks([check(1, 10)], {
    [`repos/${R}/actions/runs`]: runs(
      run(10),
      run(11, {
        name: "release",
        workflow_id: 2,
        conclusion: "startup_failure",
      }),
    ),
  }));
  assertEquals(items.some((i) => i.kind === "failedCheck"), true);
  assertStringIncludes(text, "release never started");
  assertEquals(text.includes("Every check passed."), false);
});

Deno.test("AC2: when every check passed it says so, with the state", async () => {
  const { text } = await ask(withChecks([
    check(1, 10),
    check(2, 10, { name: "optional", conclusion: "skipped" }),
    check(3, 10, { name: "advice", conclusion: "neutral" }),
  ], {
    [`repos/${R}/pulls/7`]: pull({ state: "closed", merged: true }),
  }));
  assertStringIncludes(text, `PR 7 in ${R}: merged`);
  assertStringIncludes(text, "\nEvery check passed.");
});

Deno.test("AC2: only the newest run of a workflow counts", async () => {
  for (const conclusion of ["cancelled", "failure"]) {
    const { text } = await ask(withChecks(
      [check(1, 9, { conclusion }), check(2, 10)],
      {
        [`repos/${R}/actions/runs`]: runs(
          run(9, { conclusion, created_at: "2026-12-10T14:58:00Z" }),
          run(10),
        ),
      },
    ));
    assertStringIncludes(text, "Every check passed.", conclusion);
  }
});

Deno.test("AC2: the same workflow run for another event counts too", async () => {
  const { text } = await ask(withChecks(
    [check(1, 9, FAILED), check(2, 10)],
    {
      [`repos/${R}/actions/runs`]: runs(
        run(9, { event: "push", conclusion: "failure" }),
        run(10),
      ),
      [`repos/${R}/actions/runs/9/jobs`]: jobs(job(1)),
      [`repos/${R}/actions/jobs/1/logs`]: LOG,
    },
  ));
  assertStringIncludes(text, "1 of 2 checks failed");
});

Deno.test("AC2: no checks, cancelled ones or skipped ones are not a pass", async () => {
  const cases: Array<[unknown[], string]> = [
    [[], "No checks have run on it."],
    [
      [check(1, 10), check(2, 10, { name: "b", conclusion: "cancelled" })],
      "Cancelled: b",
    ],
    [[check(1, 10, { conclusion: "skipped" })], "Every check was skipped."],
    [
      [check(1, 10, { conclusion: "action_required" })],
      "Waiting for someone: check",
    ],
  ];
  for (const [list, says] of cases) {
    const pages = withChecks(list);
    if (list.length === 0) pages[`repos/${R}/actions/runs`] = runs();
    const { text } = await ask(pages);
    assertStringIncludes(text, says);
    assertEquals(text.includes("Every check passed."), false, says);
  }
});

Deno.test("AC2: checks on a second page are read", async () => {
  const page = (n: number) =>
    `repos/${R}/commits/${SHA}/check-runs?per_page=100&page=${n}`;
  const many = Array.from(
    { length: 100 },
    (_, i) => check(i + 1, 10, { name: `c${i}` }),
  );
  const pages = withChecks([]);
  delete pages[`repos/${R}/commits/${SHA}/check-runs`];
  pages[page(1)] = { total_count: 101, check_runs: many };
  pages[page(2)] = {
    total_count: 101,
    check_runs: [
      check(101, 10, { name: "last", status: "queued", conclusion: null }),
    ],
  };
  const { text } = await ask(pages);
  assertStringIncludes(text, "last");
  assertEquals(text.includes("Every check passed."), false);
});

Deno.test("AC3: running checks are listed as running, not failed", async () => {
  const running = [
    check(1, 10, { name: "slow", status: "in_progress", conclusion: null }),
    check(2, 10, { name: "later", status: "queued", conclusion: null }),
    check(3, 10, { name: "done" }),
  ];
  const alone = await ask(withChecks(running));
  assertStringIncludes(
    alone.text,
    "Still running: slow, later (not started yet)",
  );
  assertStringIncludes(alone.text, "No check has failed so far");
  assertEquals(/\d checks? failed|Every check passed/.test(alone.text), false);

  const beside = await ask(withChecks([...running, check(100, 10, FAILED)], {
    [`repos/${R}/actions/runs/10/jobs`]: jobs(job(100)),
    [`repos/${R}/actions/jobs/100/logs`]: LOG,
  }));
  assertStringIncludes(beside.text, "1 of 4 checks failed");
  assertStringIncludes(beside.text, "Still running: slow");
});

Deno.test("AC3: a status still pending is running", async () => {
  const { text } = await ask(withChecks([check(1, 10)], {
    [`repos/${R}/commits/${SHA}/status`]: {
      state: "pending",
      total_count: 1,
      statuses: [{ context: "old ci", state: "pending", target_url: null }],
    },
  }));
  assertStringIncludes(text, "Still running: old ci");
});

const MAIN = `repos/${R}/actions/workflows/1/runs`;
const onMain = (over: Record<string, unknown> = {}) =>
  run(20, {
    event: "push",
    conclusion: "failure",
    created_at: "2026-12-22T12:50:42Z",
    ...over,
  });

Deno.test("AC4: whether main's latest run failed the same job", async () => {
  const cases: Array<[unknown[], string]> = [
    [[job(200)], "failed the same job at the same step"],
    [
      [job(200, {
        steps: [{
          name: "Quality",
          conclusion: "failure",
          started_at: null,
          completed_at: null,
        }],
      })],
      `failed the same job, at another step: "Quality"`,
    ],
    [[job(200, { conclusion: "success" })], "passed the same job"],
    [[job(200, { conclusion: "skipped" })], "skipped the same job"],
    [[job(200, { name: "other" })], "has no job of that name"],
  ];
  for (const [list, says] of cases) {
    const { text } = await ask(oneFailure({
      [MAIN]: runs(onMain()),
      [`repos/${R}/actions/runs/20/jobs`]: jobs(...list),
    }));
    assertStringIncludes(text, `main's latest run (2026-12-22) ${says}`);
  }
});

Deno.test("AC4: a workflow with no finished run on main", async () => {
  const { text } = await ask(oneFailure());
  assertStringIncludes(text, "main has no finished run of this workflow");
});

Deno.test("AC4: a pull request's or a fork's run on a branch called main is not main's", async () => {
  const { text } = await ask(oneFailure({
    [MAIN]: runs(
      run(21, { event: "pull_request" }),
      run(22, { event: "pull_request_target" }),
      run(23, {
        event: "push",
        head_repository: { full_name: "alex/widgets" },
      }),
      run(24, { event: "push", head_repository: null }),
      onMain(),
    ),
    [`repos/${R}/actions/runs/20/jobs`]: jobs(job(200)),
  }));
  assertStringIncludes(text, "failed the same job at the same step");
});

Deno.test("AC4: only finished runs of the default branch are asked for", async () => {
  const { paths } = await ask(oneFailure({
    [`repos/${R}/pulls/7`]: pull({
      base: { ref: "release", repo: { default_branch: "trunk/a b" } },
    }),
  }));
  const asked = paths.find((p) => p.includes("/workflows/1/runs"));
  assertStringIncludes(asked ?? "", "branch=trunk%2Fa%20b");
  assertStringIncludes(asked ?? "", "status=completed");
});

Deno.test("AC4: when main can't be read, that is said", async () => {
  const { text } = await ask(oneFailure({
    [MAIN]: { ok: false, status: 500, message: "x" },
  }));
  assertStringIncludes(text, "main's runs could not be read");
});

Deno.test("AC5: a pull request that doesn't exist is not found", async () => {
  const missing = await ask({ [`repos/${R}`]: { default_branch: "main" } });
  assertEquals(missing.items.map((i) => i.kind), ["notFound"]);
  assertEquals(missing.text, `Pull request 7 was not found in ${R}.`);
  const repo = await ask({});
  assertEquals(
    repo.text,
    `${R} was not found, or gh's account can't see it.`,
  );
  assertEquals((await askBranch({})).text, repo.text);
});

Deno.test("AC5: a malformed name or number is an error before anything is read", async () => {
  const { get, paths } = github({});
  for (
    const repo of ["widgets", "a/b/c", "a/..", "./b", "a b/c", "a/b?x=1", ""]
  ) {
    await assertRejects(
      () => explainPullRequest(get, repo, 7, QUICK),
      Error,
      "owner/name",
    );
    await assertRejects(
      () => explainBranch(get, repo, QUICK),
      Error,
      "owner/name",
    );
  }
  for (const number of [0, -1]) {
    await assertRejects(
      () => explainPullRequest(get, R, number, QUICK),
      Error,
      "number",
    );
  }
  assertEquals(paths, []);
});

Deno.test("a repository GitHub refuses to show is an error, not a missing one", async () => {
  await assertRejects(
    () =>
      ask({
        [`repos/${R}/pulls/7`]: { ok: false, status: 403, message: "SAML" },
      }),
    Error,
    "403",
  );
});

/** A repository whose workflows have these runs on main, newest first. */
function branch(
  workflows: Record<string, unknown[]>,
  more: Record<string, Page> = {},
): Record<string, Page> {
  const names = Object.keys(workflows);
  return {
    [`repos/${R}`]: {
      default_branch: "main",
      html_url: `https://github.com/${R}`,
    },
    [`repos/${R}/actions/workflows`]: {
      total_count: names.length,
      workflows: names.map((name, i) => ({ id: i + 1, name, state: "active" })),
    },
    ...Object.fromEntries(
      names.map((name, i) => [
        `repos/${R}/actions/workflows/${i + 1}/runs`,
        runs(...workflows[name]),
      ]),
    ),
    ...more,
  };
}

const passing = (id: number, over: Record<string, unknown> = {}) =>
  run(id, { event: "push", ...over });

Deno.test("AC7: the failed jobs of each workflow's latest run are explained", async () => {
  const { items, text } = await askBranch(branch({
    ci: [onMain({ id: 10 }), passing(9)],
    release: [passing(11, { name: "release", conclusion: "startup_failure" })],
    nightly: [
      passing(12, { name: "nightly", status: "in_progress", conclusion: null }),
    ],
    pages: [passing(13, { name: "pages" })],
  }, {
    [`repos/${R}/actions/runs/10/jobs`]: jobs(
      job(100),
      job(101, { name: "build", conclusion: "success" }),
    ),
    [`repos/${R}/actions/runs/11/jobs`]: jobs(),
    [`repos/${R}/actions/runs/12/jobs`]: jobs(
      job(120, { name: "slow", status: "in_progress", conclusion: null }),
    ),
    [`repos/${R}/actions/runs/13/jobs`]: jobs(
      job(130, { name: "deploy", conclusion: "success" }),
    ),
    [`repos/${R}/actions/jobs/100/logs`]: LOG,
  }));
  assertStringIncludes(text, `main of ${R}`);
  assertStringIncludes(text, "2 of 4 workflows failed");
  assertStringIncludes(text, `check (ci) failed at step "Format"`);
  assertStringIncludes(text, "Likely cause: format");
  assertStringIncludes(text, "release never started");
  assertStringIncludes(text, "Still running: slow");
  assertEquals(items.filter((i) => i.kind === "failedJob").length, 1);
  assertEquals(text.includes("main's latest run"), false);
});

Deno.test("AC7: an older failure than the latest run doesn't count", async () => {
  const { text } = await askBranch(branch({ ci: [passing(11), onMain()] }, {
    [`repos/${R}/actions/runs/11/jobs`]: jobs(
      job(1, { conclusion: "success" }),
    ),
  }));
  assertStringIncludes(text, "Every check passed.");
});

Deno.test("AC7: a workflow started by another counts, a pull request's run doesn't", async () => {
  const failed = {
    [`repos/${R}/actions/runs/10/jobs`]: jobs(job(100)),
    [`repos/${R}/actions/jobs/100/logs`]: LOG,
  };
  const started = await askBranch(
    branch({ ci: [onMain({ id: 10, event: "workflow_run" })] }, failed),
  );
  assertStringIncludes(started.text, "1 of 1 workflows failed");
  const fork = await askBranch(
    branch({ ci: [onMain({ id: 10, event: "pull_request" })] }, failed),
  );
  assertStringIncludes(fork.text, "No workflow has run on main yet.");
});

Deno.test("AC7: a branch with no runs, only running or only cancelled ones is not a pass", async () => {
  const none = await askBranch(branch({}));
  assertStringIncludes(none.text, "No workflow has run on main yet.");
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ status: "in_progress", conclusion: null }, "Still running: check"],
    [{ conclusion: "cancelled" }, "Cancelled: check"],
  ];
  for (const [over, says] of cases) {
    const { items, text } = await askBranch(
      branch({ ci: [passing(10, over)] }, {
        [`repos/${R}/actions/runs/10/jobs`]: jobs(job(1, over)),
      }),
    );
    assert(items.length > 0);
    assertStringIncludes(text, says);
    assertEquals(text.includes("Every check passed."), false);
  }
});

Deno.test("AC7: a workflow that is switched off doesn't count", async () => {
  const pages = branch({ ci: [onMain({ id: 10 })] });
  pages[`repos/${R}/actions/workflows`] = {
    total_count: 1,
    workflows: [{ id: 1, name: "ci", state: "disabled_manually" }],
  };
  assertStringIncludes(
    (await askBranch(pages)).text,
    "No workflow has run on main yet.",
  );
});

Deno.test("names from GitHub can't bring control characters into the answer", async () => {
  const { text } = await ask(withChecks([
    check(1, 10, { name: "a\x1b[31m\nb", status: "queued", conclusion: null }),
  ]));
  // deno-lint-ignore no-control-regex
  assertEquals(/\x1b/.test(text), false);
  assertStringIncludes(text, "Still running: a b");
});

Deno.test("AC2: one commit pushed to two branches keeps both runs", async () => {
  const { text } = await ask(withChecks(
    [check(1, 9, FAILED), check(2, 10)],
    {
      [`repos/${R}/actions/runs`]: runs(
        run(9, { event: "push", head_branch: "a", conclusion: "failure" }),
        run(10, { event: "push", head_branch: "b" }),
      ),
      [`repos/${R}/actions/runs/9/jobs`]: jobs(job(1)),
      [`repos/${R}/actions/jobs/1/logs`]: LOG,
    },
  ));
  assertStringIncludes(text, "1 of 2 checks failed");
});

Deno.test("AC4: a job cancelled on main is not said to pass there", async () => {
  const { text } = await ask(oneFailure({
    [MAIN]: runs(onMain({ conclusion: "cancelled" })),
    [`repos/${R}/actions/runs/20/jobs`]: jobs(
      job(200, { conclusion: "cancelled" }),
    ),
  }));
  assertStringIncludes(text, "was cancelled before it finished the same job");
});

const HANGS = () => new Promise<Reply>(() => {});
const SHORT: Clock = { ...QUICK, limitMs: 20 };

Deno.test("in time: a list that isn't back is named, and nothing is called passed", async () => {
  for (
    const [path, says] of [
      [`repos/${R}/commits/${SHA}/check-runs`, "its checks"],
      [`repos/${R}/commits/${SHA}/status`, "its older-style statuses"],
      [`repos/${R}/actions/runs`, "its workflow runs"],
    ]
  ) {
    const { text } = await ask(
      withChecks([check(1, 10)], { [path]: HANGS }),
      SHORT,
    );
    assertStringIncludes(text, `PR 7 in ${R}: open`);
    assertStringIncludes(text, `Not fully read: ${says}`);
    assertEquals(/Every check|No checks have run/.test(text), false, text);
  }
});

Deno.test("in time: a failed job whose steps aren't back is still listed", async () => {
  const { text } = await ask(
    oneFailure({ [`repos/${R}/actions/runs/10/jobs`]: HANGS }),
    SHORT,
  );
  assertStringIncludes(text, "check (ci) failed");
});

Deno.test("in time: a workflow whose run isn't back is named, and nothing is called passed", async () => {
  const pages = branch({ ci: [passing(10)], nightly: [] }, {
    [`repos/${R}/actions/runs/10/jobs`]: jobs(
      job(1, { conclusion: "success" }),
    ),
    [`repos/${R}/actions/workflows/2/runs`]: HANGS,
  });
  const { text } = await askBranch(pages, SHORT);
  assertStringIncludes(text, "Not fully read: nightly");
  assertEquals(text.includes("Every check passed."), false);
});

Deno.test("in time: with nothing back at all it is an error", async () => {
  await assertRejects(
    () => ask({ [`repos/${R}/pulls/7`]: HANGS }, SHORT),
    Error,
    "did not answer in time",
  );
  await assertRejects(
    () => askBranch({ [`repos/${R}`]: HANGS }, SHORT),
    Error,
    "did not answer in time",
  );
});

Deno.test("one question reads the same page of GitHub once", async () => {
  const { paths } = await ask(withChecks(
    [check(100, 10, FAILED), check(101, 10, { ...FAILED, name: "lint" })],
    {
      [`repos/${R}/actions/runs/10/jobs`]: jobs(
        job(100),
        job(101, { name: "lint" }),
      ),
      [`repos/${R}/actions/jobs/100/logs`]: LOG,
      [`repos/${R}/actions/jobs/101/logs`]: LOG,
      [MAIN]: runs(onMain()),
      [`repos/${R}/actions/runs/20/jobs`]: jobs(job(200)),
    },
  ));
  assertEquals(paths.length, new Set(paths).size, paths.join("\n"));
});

Deno.test("AC7: the jobs of a workflow that passed are not read", async () => {
  const { get, paths } = github(
    branch({ ci: [passing(10)], nightly: [passing(11)] }),
  );
  const items = await explainBranch(get, R, QUICK);
  assertStringIncludes(items[0].text, "Every check passed.");
  assertEquals(paths.filter((p) => p.includes("/jobs")), []);
});

const NEW = "example-owner/gadgets";

Deno.test("a renamed repository: its runs count under the new name", async () => {
  const about = { default_branch: "main", html_url: "", full_name: NEW };
  const renamed = (r: Record<string, unknown>) => ({
    ...r,
    head_repository: { full_name: NEW },
  });
  const both = (path: string, page: Page): Record<string, Page> => ({
    [`repos/${R}${path}`]: page,
    [`repos/${NEW}${path}`]: page,
  });
  const main = runs(renamed(onMain({ conclusion: "failure" })));
  const mainJobs = jobs(job(200));
  const branchPages = {
    ...both("", about),
    ...both("/actions/workflows", {
      total_count: 1,
      workflows: [{ id: 1, name: "ci", state: "active" }],
    }),
    ...both("/actions/workflows/1/runs", main),
    ...both("/actions/runs/20/jobs", mainJobs),
    ...both("/actions/jobs/200/logs", LOG),
  };
  const { text } = await askBranch(branchPages);
  assertStringIncludes(text, "1 of 1 workflows failed");

  const pages = {
    ...both(
      "/pulls/7",
      pull({
        base: { ref: "main", repo: { default_branch: "main", full_name: NEW } },
      }),
    ),
    ...both(`/commits/${SHA}/check-runs`, checks(check(1, 10, FAILED))),
    ...both(`/commits/${SHA}/status`, NO_STATUSES),
    ...both("/actions/runs", runs(run(10, { conclusion: "failure" }))),
    ...both("/actions/runs/10/jobs", jobs(job(1))),
    ...both("/actions/jobs/1/logs", LOG),
    ...both("/actions/workflows/1/runs", main),
    ...both("/actions/runs/20/jobs", mainJobs),
  };
  assertStringIncludes(
    (await ask(pages)).text,
    "failed the same job at the same step",
  );
});

Deno.test("more checks than are read: it says so, and nothing is called passed", async () => {
  const { text } = await ask(withChecks([], {
    [`repos/${R}/commits/${SHA}/check-runs`]: {
      total_count: 1_100,
      check_runs: [check(1, 10)],
    },
  }));
  assertStringIncludes(text, "Not fully read: its checks");
  assertEquals(text.includes("Every check passed."), false);
});

Deno.test("in time: a failed run is not said to have never started when the checks aren't back", async () => {
  const { text } = await ask(
    withChecks([], {
      [`repos/${R}/commits/${SHA}/check-runs`]: HANGS,
      [`repos/${R}/actions/runs`]: runs(run(10, { conclusion: "failure" })),
    }),
    SHORT,
  );
  assertStringIncludes(text, "ci failed. Its jobs were not read.");
  assertEquals(text.includes("never started"), false);
});

Deno.test("AC7: pull requests from forks that fill the list don't hide the branch's own run", async () => {
  const others = Array.from(
    { length: 30 },
    (_, i) => run(1_000 + i, { event: "pull_request", head_branch: "main" }),
  );
  const at = `repos/${R}/actions/workflows/1/runs`;
  const more = (page: Page) => ({
    ...branch({ ci: [] }),
    [`${at}?branch=main&per_page=30`]: runs(...others),
    [`${at}?branch=main&per_page=100`]: page,
    [`repos/${R}/actions/runs/20/jobs`]: jobs(job(1)),
    [`repos/${R}/actions/jobs/1/logs`]: LOG,
  });
  const found = await askBranch(
    more(runs(...others, onMain({ conclusion: "failure" }))),
  );
  assertStringIncludes(found.text, "1 of 1 workflows failed");

  const full = Array.from({ length: 100 }, (_, i) => run(2_000 + i));
  const unread = await askBranch(more(runs(...full)));
  assertStringIncludes(unread.text, "Not fully read: ci");
  assertEquals(/No workflow has run|Every check/.test(unread.text), false);
});

Deno.test("in time: what is still under way is told to stop", async () => {
  const signals: AbortSignal[] = [];
  const get: Get = (_, signal) => {
    signals.push(signal!);
    return new Promise(() => {});
  };
  await assertRejects(() => explainPullRequest(get, R, 7, SHORT));
  assertEquals(signals.map((s) => s.aborted), [true]);
});

Deno.test("two commands that failed in the step's time are mentioned", async () => {
  const twice = LOG.replaceAll("14:59:20", "14:59:19") + "\n" + LOG;
  const { text } = await ask(
    oneFailure({ [`repos/${R}/actions/jobs/100/logs`]: twice }),
  );
  assertStringIncludes(text, "More than one command failed here");
});

Deno.test("in time: calls under way stop at the limit, and when the question is done", async () => {
  const hang = () => {
    const signals: AbortSignal[] = [];
    const get: Get = (_, signal) => {
      signals.push(signal!);
      return new Promise(() => {});
    };
    return { get, signals };
  };
  const atLimit = hang();
  const late = until(atLimit.get, 5);
  await assertRejects(() => late.get("x"), Error, "did not answer in time");
  assertEquals(atLimit.signals.map((s) => s.aborted), [true]);
  late.clear();

  const done = hang();
  const time = until(done.get, 60_000);
  time.get("x").catch(() => {});
  assertEquals(done.signals.map((s) => s.aborted), [false]);
  time.clear();
  assertEquals(done.signals.map((s) => s.aborted), [true]);
});

Deno.test("a later page that is missing is not passed over", async () => {
  const at = `repos/${R}/commits/${SHA}/check-runs`;
  const { text } = await ask(withChecks([], {
    [`${at}?per_page=100&page=1`]: {
      total_count: 150,
      check_runs: [check(1, 10)],
    },
    [`${at}?per_page=100&page=2`]: { ok: false, status: 404, message: "x" },
  }));
  assertStringIncludes(text, "Not fully read: its checks");
});

Deno.test("AC4: when pull requests' runs fill main's list, it says so", async () => {
  const full = Array.from({ length: 100 }, (_, i) => run(3_000 + i));
  const { text } = await ask(oneFailure({ [MAIN]: runs(...full) }));
  assertStringIncludes(text, "could not be told from pull requests'");
});
