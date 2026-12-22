/**
 * Tests for the list of a pull request's checks, against a stand-in for
 * GitHub.
 *
 * @module
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { type ChecksAnswer, listPullRequestChecks } from "./checks.ts";
import type { Get, Reply } from "./gh.ts";
import { type Clock, explainPullRequest } from "./github.ts";

const R = "example-owner/widgets";
const SHA = "12c00df501ca9ad674eb5c9efb5d321140d0201b";
const QUICK: Clock = { wait: () => Promise.resolve(), limitMs: 7_000 };

type Row = Record<string, unknown>;
const NOT_FOUND: Reply = { ok: false, status: 404, message: "Not Found" };
const at = (minute: number) =>
  `2026-12-10T14:${String(minute).padStart(2, "0")}:00Z`;

const run = (id: number, over: Row = {}): Row => ({
  id,
  name: "ci",
  workflow_id: 1,
  event: "pull_request",
  head_branch: "fix",
  status: "completed",
  conclusion: "success",
  created_at: at(id),
  html_url: `https://github.com/${R}/actions/runs/${id}`,
  head_sha: SHA,
  head_repository: { full_name: R },
  ...over,
});
let nextId = 100;
const check = (runId: number, name: string, over: Row = {}): Row => {
  const id = nextId++;
  return {
    id,
    name,
    status: "completed",
    conclusion: "success",
    started_at: at(runId),
    app: { slug: "github-actions" },
    details_url: `https://github.com/${R}/actions/runs/${runId}/job/${id}`,
    ...over,
  };
};
/** A check of another app, tied to no workflow run. */
const other = (name: string, over: Row = {}): Row => ({
  ...check(0, name),
  app: { slug: "example-app" },
  details_url: `https://example.org/${name}`,
  ...over,
});
const FAILED = { conclusion: "failure" };
const CANCELLED = { conclusion: "cancelled" };
const SKIPPED = { conclusion: "skipped" };
const RUNNING = { status: "in_progress", conclusion: null };
const QUEUED = { status: "queued", conclusion: null, started_at: null };

interface Said {
  checks?: Row[] | Reply;
  statuses?: Row[] | Reply;
  runs?: Row[] | Reply;
  pull?: Row | Reply;
  repo?: Reply;
  /** Lists that never answer. */
  silent?: RegExp;
}

function github(said: Said) {
  const paths: string[] = [];
  const list = (path: string, key: string, rows: Row[] | Reply): Reply => {
    if (!Array.isArray(rows)) return rows;
    const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1);
    return {
      ok: true,
      text: JSON.stringify({
        total_count: rows.length,
        [key]: rows.slice((page - 1) * 100, page * 100),
      }),
    };
  };
  const get: Get = (path) => {
    paths.push(path);
    if (said.silent?.test(path)) return new Promise(() => {});
    const answer = (): Reply => {
      if (path.includes("/check-runs")) {
        return list(path, "check_runs", said.checks ?? []);
      }
      if (/\/commits\/\w+\/status/.test(path)) {
        return list(path, "statuses", said.statuses ?? []);
      }
      if (path.includes("/actions/runs?")) {
        return list(path, "workflow_runs", said.runs ?? []);
      }
      if (/\/pulls\/\d+$/.test(path)) {
        const pull = said.pull ?? {
          state: "open",
          merged: false,
          draft: false,
          mergeable: true,
          mergeable_state: "clean",
          html_url: `https://github.com/${R}/pull/9`,
          head: { sha: SHA },
          base: { ref: "main", repo: { default_branch: "main", full_name: R } },
        };
        return "ok" in pull
          ? pull as Reply
          : { ok: true, text: JSON.stringify(pull) };
      }
      if (path === `repos/${R}`) return said.repo ?? { ok: true, text: "{}" };
      return NOT_FOUND;
    };
    return Promise.resolve(answer());
  };
  return { get, paths };
}

const ask = (said: Said, number = 9, clock = QUICK): Promise<ChecksAnswer> =>
  listPullRequestChecks(github(said).get, R, number, clock);
const text = (answer: ChecksAnswer) => answer.items[0]?.text ?? "";
const shown = (answer: ChecksAnswer) =>
  answer.items[0]?.checks.map((c) =>
    `${c.state}${c.detail ? ` (${c.detail})` : ""} ${c.name}`
  );

Deno.test("AC1, AC2: every check with its state and link, failed first, with the verdict and the full SHA", async () => {
  for (const number of [9, 159]) {
    const checks = [
      check(1, "a-pass", { id: 1, details_url: "https://github.com/x/1" }),
      other("b-skip", SKIPPED),
      other("c-cancel", CANCELLED),
      other("d-fail", FAILED),
    ];
    const answer = await ask({ checks }, number);
    assertEquals(
      text(answer),
      [
        `PR ${number} in ${R}: some failed (2 of 4 checks).`,
        `Head commit ${SHA}`,
        "failed (cancelled)  c-cancel  https://example.org/c-cancel",
        "failed              d-fail  https://example.org/d-fail",
        "passed              a-pass  https://github.com/x/1",
        "skipped             b-skip  https://example.org/b-skip",
      ].join("\n"),
    );
    assertEquals(answer.repo, R);
    assertEquals(answer.number, number);
    assertEquals(answer.headSha, SHA);
    assertEquals(answer.verdict, "failed");
    assertEquals(answer.counts, {
      failed: 2,
      pending: 0,
      passed: 1,
      skipped: 1,
    });
  }
});

Deno.test("a check names its workflow, and all passed counts them", async () => {
  const answer = await ask({
    checks: [check(1, "test"), check(1, "lint", SKIPPED)],
    runs: [run(1)],
  });
  assertEquals(answer.verdict, "passed");
  assertStringIncludes(
    text(answer),
    "all passed (2 checks, 1 of them skipped).",
  );
  assertStringIncludes(text(answer), "passed   test (ci)  https://");
  assertStringIncludes(
    text(await ask({ checks: [other("one")] })),
    "all passed (1 check).",
  );
});

Deno.test("AC3: anything pending makes it still running, never passed", async () => {
  const pending: Array<[string, Said]> = [
    ["running", { checks: [other("x", RUNNING)] }],
    ["queued", { checks: [other("x", QUEUED)] }],
    ["waiting", { checks: [other("x", { status: "waiting" })] }],
    ["approval", { checks: [other("x", { conclusion: "action_required" })] }],
    ["status", {
      statuses: [{ context: "x", state: "pending", target_url: null }],
    }],
    ["run without a job", {
      runs: [run(1, { status: "queued", conclusion: null })],
    }],
  ];
  for (const [name, said] of pending) {
    for (
      const [more, failed] of [
        [[], "none failed so far"],
        [[other("ok")], "none failed so far"],
        [[other("ok"), other("bad", FAILED)], "1 failed so far"],
      ] as Array<[Row[], string]>
    ) {
      const checks = [...(said.checks as Row[] ?? []), ...more];
      const answer = await ask({ ...said, checks });
      assertEquals(answer.verdict, "running", name);
      assertStringIncludes(
        text(answer),
        `still running (1 of ${more.length + 1} checks pending, ${failed}).`,
      );
      assert(!text(answer).includes("all passed"), name);
    }
  }
});

Deno.test("AC3: pending says why when it isn't simply running", async () => {
  const answer = await ask({
    checks: [
      other("a", RUNNING),
      other("b", QUEUED),
      other("c", { status: "waiting", conclusion: null }),
      other("d", { conclusion: "action_required" }),
    ],
  });
  assertEquals(shown(answer), [
    "pending a",
    "pending (not started yet) b",
    "pending (waiting for someone) c",
    "pending (waiting for someone) d",
  ]);
});

Deno.test("AC3: a run in progress whose only check so far passed is still running", async () => {
  const answer = await ask({
    checks: [check(1, "build")],
    runs: [run(1, RUNNING)],
  });
  assertEquals(answer.verdict, "running");
  assertEquals(shown(answer), ["pending ci", "passed build"]);
});

Deno.test("a run that failed while none of its checks did is shown as failed", async () => {
  for (
    const [over, state] of [[FAILED, "failed"], [
      CANCELLED,
      "failed (cancelled)",
    ]] as Array<[Row, string]>
  ) {
    const answer = await ask({
      checks: [check(1, "build")],
      runs: [run(1, over)],
    });
    assertEquals(shown(answer), [`${state} ci`, "passed build"]);
    assertEquals(answer.verdict, "failed");
  }
});

Deno.test("AC4: no checks is no items, for the recipe's own words", async () => {
  const answer = await ask({});
  assertEquals(answer.items, []);
  assertEquals(answer.verdict, "none");
  assertEquals(answer.headSha, SHA);
});

Deno.test("AC5: an unknown pull request, or repository, is said to be not found", async () => {
  const gone = await ask({ pull: NOT_FOUND }, 159);
  assertEquals(text(gone), `Pull request 159 was not found in ${R}.`);
  assertEquals(gone.verdict, "notFound");
  assertEquals(
    text(await ask({ pull: NOT_FOUND, repo: NOT_FOUND })),
    `${R} was not found, or gh's account can't see it.`,
  );
  for (const number of [0, -1]) {
    const { get, paths } = github({});
    const answer = await listPullRequestChecks(get, R, number, QUICK);
    assertEquals(text(answer), `Pull request ${number} was not found in ${R}.`);
    assertEquals(paths, []);
  }
});

Deno.test("states: what GitHub's conclusions are called", async () => {
  const answer = await ask({
    checks: [
      other("a", { conclusion: "timed_out" }),
      other("b", { conclusion: "stale" }),
      other("c", { conclusion: "startup_failure" }),
      other("d", { conclusion: "neutral" }),
      other("e", SKIPPED),
    ],
    statuses: [{ context: "f", state: "error", target_url: null }],
  });
  assertEquals(shown(answer), [
    "failed (timed out) a",
    "failed (stale) b",
    "failed (never started) c",
    "failed f",
    "skipped (neutral) d",
    "skipped e",
  ]);
});

Deno.test("every check skipped is not called passed", async () => {
  const answer = await ask({ checks: [other("a", SKIPPED)] });
  assertEquals(answer.verdict, "skipped");
  assertStringIncludes(
    text(answer),
    "nothing failed, every check was skipped (1 check).",
  );
});

Deno.test("replaced runs: what is left of an older run", async () => {
  const cases: Array<[string, Said, string, string[]]> = [
    [
      "the older namesake started later and failed",
      {
        checks: [
          check(1, "required", { ...FAILED, started_at: at(30) }),
          check(2, "required", { started_at: at(20) }),
        ],
        runs: [run(1, FAILED), run(2)],
      },
      "failed",
      ["failed required", "passed required"],
    ],
    [
      "failed, then passed",
      {
        checks: [check(1, "test", FAILED), check(2, "test")],
        runs: [run(1, FAILED), run(2)],
      },
      "passed",
      ["passed test"],
    ],
    ...[SKIPPED, { conclusion: "action_required" }].map((
      between,
    ): [string, Said, string, string[]] => [
      `failed, then ${between.conclusion}, then not there`,
      {
        checks: [
          check(1, "test", FAILED),
          check(2, "test", between),
          check(3, "build"),
        ],
        runs: [run(1, FAILED), run(2), run(3)],
      },
      "failed",
      ["failed test", "passed build"],
    ]),
    [
      "failed, then passed, then not there",
      {
        checks: [
          check(1, "test", FAILED),
          check(2, "test"),
          check(3, "build"),
        ],
        runs: [run(1, FAILED), run(2), run(3)],
      },
      "passed",
      ["passed build"],
    ],
    [
      "failed, the newer one's check is queued",
      {
        checks: [check(1, "test", FAILED), check(2, "test", QUEUED)],
        runs: [run(1, FAILED), run(2, QUEUED)],
      },
      "running",
      ["pending (not started yet) test"],
    ],
    [
      "failed, the newer one has no check yet",
      {
        checks: [check(1, "test", FAILED)],
        runs: [run(1, FAILED), run(2, QUEUED)],
      },
      "running",
      ["pending (not started yet) ci"],
    ],
    [
      "cancelled, then passed",
      {
        checks: [
          check(1, "test", CANCELLED),
          check(1, "gone", CANCELLED),
          check(2, "test"),
        ],
        runs: [run(1, CANCELLED), run(2)],
      },
      "passed",
      ["passed test"],
    ],
    [
      "the older one still runs",
      {
        checks: [check(1, "test", RUNNING), check(2, "test")],
        runs: [run(1, RUNNING), run(2)],
      },
      "running",
      ["pending test", "passed test"],
    ],
    [
      "the older one has no job yet",
      {
        checks: [check(2, "test")],
        runs: [run(1, QUEUED), run(2)],
      },
      "running",
      ["pending (not started yet) ci", "passed test"],
    ],
    [
      "the older one runs, its only check passed",
      {
        checks: [check(1, "build"), check(2, "build")],
        runs: [run(1, RUNNING), run(2)],
      },
      "running",
      ["pending ci", "passed build"],
    ],
    [
      "the older one never started",
      {
        checks: [check(2, "test")],
        runs: [run(1, { conclusion: "startup_failure" }), run(2)],
      },
      "passed",
      ["passed test"],
    ],
    [
      "the older one waited for approval",
      {
        checks: [check(2, "test")],
        runs: [run(1, { conclusion: "action_required" }), run(2)],
      },
      "passed",
      ["passed test"],
    ],
    [
      "a failure under a name the newer one doesn't have",
      {
        checks: [check(1, "test (a)", FAILED), check(2, "test")],
        runs: [run(1, FAILED), run(2)],
      },
      "failed",
      ["failed test (a)", "passed test"],
    ],
    [
      "failed, then skipped: a known limit, as in gh pr checks",
      {
        checks: [check(1, "test", FAILED), check(2, "test", SKIPPED)],
        runs: [run(1, FAILED), run(2)],
      },
      "skipped",
      ["skipped test"],
    ],
    [
      "failed, then cancelled, and the newest has no such check",
      {
        checks: [
          check(1, "test", FAILED),
          check(2, "test", CANCELLED),
          check(3, "lint"),
        ],
        runs: [run(1, FAILED), run(2, CANCELLED), run(3)],
      },
      "failed",
      ["failed test", "passed lint"],
    ],
    [
      "failed twice, and the newest has no such check",
      {
        checks: [
          check(1, "test", FAILED),
          check(2, "test", FAILED),
          check(3, "lint"),
        ],
        runs: [run(1, FAILED), run(2, FAILED), run(3)],
      },
      "failed",
      ["failed test", "passed lint"],
    ],
    [
      "GitHub doesn't say when the older failure started",
      {
        checks: [
          check(1, "test", { ...FAILED, started_at: null }),
          check(2, "test"),
        ],
        runs: [run(1, FAILED), run(2)],
      },
      "failed",
      ["failed test", "passed test"],
    ],
  ];
  for (const [name, said, verdict, list] of cases) {
    const answer = await ask(said);
    assertEquals(shown(answer), list, name);
    assertEquals(answer.verdict, verdict, name);
  }
});

Deno.test("two checks of one name both stay when neither replaces the other", async () => {
  const two = [
    check(1, "test", FAILED),
    check(1, "test", { started_at: at(40) }),
  ];
  const cases: Said[] = [
    { checks: two, runs: [run(1, FAILED)] },
    {
      checks: [check(1, "test", FAILED), check(2, "test")],
      runs: [run(1, FAILED), run(2, { workflow_id: 2 })],
    },
    {
      checks: [
        other("test", FAILED),
        other("test", { app: { slug: "another-app" } }),
      ],
    },
  ];
  for (const said of cases) {
    const answer = await ask(said);
    assertEquals(shown(answer), ["failed test", "passed test"]);
    assertEquals(answer.verdict, "failed");
  }
});

Deno.test("run's answer about overlapping runs is what it was", async () => {
  const { get } = github({
    checks: [
      check(1, "required", { ...FAILED, started_at: at(30) }),
      check(2, "required"),
    ],
    runs: [run(1, FAILED), run(2)],
  });
  const [first, ...rest] = await explainPullRequest(get, R, 9, QUICK);
  assertEquals(rest, []);
  assertStringIncludes(first.text, "Every check passed.");
  assert(first.kind === "pullRequest");
  assertEquals(first.checks.length, 1);
  assertEquals(
    Object.keys(first.checks[0]).sort(),
    ["conclusion", "name", "result", "status", "url", "workflow"],
  );
});

const LISTS: Array<[string, keyof Said, RegExp, string]> = [
  ["checks", "checks", /check-runs/, "its checks"],
  ["statuses", "statuses", /\/status\?/, "its older-style statuses"],
  ["runs", "runs", /actions\/runs\?/, "its workflow runs"],
];

Deno.test("a list that isn't read is said, and never taken for passed or for no checks", async () => {
  const quickly: Clock = { ...QUICK, limitMs: 30 };
  for (const [name, key, silent, words] of LISTS) {
    // What the other lists hold: nothing, a pass, a failure or a wait.
    const place = key === "checks" ? "statuses" : "checks";
    const row = (state: string): Row =>
      place === "statuses" ? { context: "x", state, target_url: null } : other(
        "x",
        {
          success: {},
          failure: FAILED,
          pending: RUNNING,
        }[state],
      );
    for (const how of ["late", "404"]) {
      for (
        const [state, verdict] of [
          ["", "unknown"],
          ["success", "unknown"],
          ["failure", "failed"],
          ["pending", "running"],
        ]
      ) {
        const said: Said = { [place]: state ? [row(state)] : [] };
        if (how === "late") said.silent = silent;
        else said[key] = NOT_FOUND as never;
        const answer = await ask(said, 9, quickly);
        const where = `${name} ${how} ${state}`;
        assertEquals(answer.verdict, verdict, where);
        assertStringIncludes(
          text(answer),
          `Not fully read: ${words}. The counts may be off: ask again, or look on GitHub.`,
          where,
        );
        assertEquals(answer.unread, [words], where);
        if (verdict === "unknown") {
          assertStringIncludes(text(answer), "not known", where);
        }
      }
    }
  }
});

Deno.test("a list longer than is read is said", async () => {
  const checks = Array.from({ length: 1001 }, (_, i) => other(`c${i}`));
  const answer = await ask({ checks });
  assertEquals(answer.verdict, "unknown");
  assertStringIncludes(text(answer), "Not fully read: its checks.");
  assertEquals(answer.unread, ["its checks"]);
  const failed = await ask({ checks: [other("a", FAILED), ...checks] });
  assertEquals(failed.verdict, "failed");
  assertEquals(failed.unread, ["its checks"]);
  assertEquals((await ask({ checks: checks.slice(0, 3) })).unread, []);
});

Deno.test("each of many checks is in the one item", async () => {
  for (const length of [21, 250]) {
    const checks = Array.from({ length }, (_, i) => other(`c${i}`));
    const answer = await ask({ checks });
    assertEquals(answer.items.length, 1);
    assertEquals(text(answer).split("\n").length, length + 2);
    assertEquals(answer.verdict, "passed");
  }
});

Deno.test("names and links keep to one line, without control characters", async () => {
  const answer = await ask({
    checks: [
      other("bad\u001b[31m\nname", {
        details_url: "https://example.org/\u001b]0;x\u0007\ny",
      }),
    ],
  });
  assertEquals(text(answer).split("\n").length, 3);
  // deno-lint-ignore no-control-regex
  assert(!/[\u0000-\u0009\u000b-\u001f]/.test(text(answer)));
  // deno-lint-ignore no-control-regex
  assert(!/[\u0000-\u001f]/.test(answer.items[0].checks[0].url));
});

Deno.test("it reads the pull request and three lists, and no job or log", async () => {
  const { get, paths } = github({
    checks: [check(1, "test", FAILED)],
    runs: [run(1, FAILED)],
  });
  await listPullRequestChecks(get, R, 9, QUICK);
  assertEquals(paths.map((p) => p.split("?")[0]).sort(), [
    `repos/${R}/actions/runs`,
    `repos/${R}/commits/${SHA}/check-runs`,
    `repos/${R}/commits/${SHA}/status`,
    `repos/${R}/pulls/9`,
  ]);
});

Deno.test("GitHub refusing, or not answering about the pull request, is an error", async () => {
  await assertRejects(
    () => ask({ pull: { ok: false, status: 403, message: "no" } }),
    Error,
    "HTTP 403",
  );
  await assertRejects(
    () => ask({ silent: /pulls/ }, 9, { ...QUICK, limitMs: 20 }),
    Error,
    "did not answer in time",
  );
});
