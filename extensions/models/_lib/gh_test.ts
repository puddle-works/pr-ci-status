/**
 * Tests for the one way to GitHub, with a stand-in for gh.
 *
 * @module
 */
import { assertEquals, assertRejects } from "jsr:@std/assert@1.0.19";
import { type Ended, reader, reviewReader, runGh } from "./gh.ts";

const ended = (over: Partial<Ended> = {}): Ended => ({
  code: 0,
  stdout: "{}",
  stderr: "",
  timedOut: false,
  ...over,
});

Deno.test("gh: every call is a GET through gh api (AC6)", async () => {
  const calls: string[][] = [];
  const get = reader((args) => {
    calls.push(args);
    return Promise.resolve(ended());
  });
  await get("repos/example-owner/widgets/pulls/1");
  await get("repos/example-owner/widgets/actions/jobs/2/logs");
  assertEquals(calls, [
    ["api", "--method", "GET", "repos/example-owner/widgets/pulls/1"],
    [
      "api",
      "--method",
      "GET",
      "repos/example-owner/widgets/actions/jobs/2/logs",
      "--allow-escape-sequences",
    ],
  ]);
});

Deno.test("gh: nothing else in the extension starts a program, but the git that reads origin (AC6)", async () => {
  const models = new URL("../", import.meta.url);
  const starts: string[] = [];
  for (const dir of [models, new URL("_lib/", models)]) {
    for await (const { name, isFile } of Deno.readDir(dir)) {
      if (!isFile || !name.endsWith(".ts") || name.endsWith("_test.ts")) {
        continue;
      }
      const text = await Deno.readTextFile(new URL(name, dir));
      if (/Deno\.(?:Command|run)\b|\bfetch\(|node:/.test(text)) {
        starts.push(name);
      }
    }
  }
  assertEquals(starts.sort(), ["gh.ts", "origin.ts"]);
  const origin = await Deno.readTextFile(new URL("_lib/origin.ts", models));
  assertEquals(origin.match(/Deno\.Command\([^,]*/g), [
    'Deno.Command("git"',
  ]);
  assertEquals(/export[^\n]*runGit/.test(origin), false);
  assertEquals(origin.match(/await git\(.*/g), [
    'await git(["remote", "get-url", "origin"]);',
  ]);
});

Deno.test("gh: only paths of a repository are read", async () => {
  const get = reader(() => Promise.reject(new Error("must not run")));
  for (
    const path of ["graphql", "--method=POST", "repos/x", "/repos/a/b", "user"]
  ) {
    await assertRejects(() => get(path), Error, "Not a path");
  }
});

Deno.test("gh: an older gh that doesn't know the log flag is asked without it, once", async () => {
  const calls: string[][] = [];
  const get = reader((args) => {
    calls.push(args);
    return Promise.resolve(
      args.includes("--allow-escape-sequences")
        ? ended({ code: 1, stderr: "unknown flag: --allow-escape-sequences" })
        : ended({ stdout: "log" }),
    );
  });
  const path = "repos/example-owner/widgets/actions/jobs/2/logs";
  assertEquals(await get(path), { ok: true, text: "log" });
  assertEquals(await get(path), { ok: true, text: "log" });
  assertEquals(calls.map((c) => c.length), [5, 4, 4]);
});

Deno.test("gh: a status is answered, not thrown", async () => {
  const get = reader(() =>
    Promise.resolve(ended({ code: 1, stderr: "gh: Not Found (HTTP 404)" }))
  );
  assertEquals(await get("repos/example-owner/widgets/pulls/9"), {
    ok: false,
    status: 404,
    message: "gh: Not Found (HTTP 404)",
  });
});

Deno.test("gh: what stops every call is an error in plain words", async () => {
  const cases: Array<[Partial<Ended>, string]> = [
    [
      { code: 4, stderr: "To get started, run: gh auth login" },
      "not signed in",
    ],
    [{ code: 1, stderr: "gh: Bad credentials (HTTP 401)" }, "not signed in"],
    [
      { code: 1, stderr: "gh: API rate limit exceeded for user (HTTP 403)" },
      "rate limit",
    ],
    [{ code: 1, stderr: "error connecting to api.github.com" }, "connecting"],
    [{ code: 1, stderr: "" }, "no reason"],
    [{ code: 137, timedOut: true }, "within 8 seconds"],
  ];
  for (const [over, says] of cases) {
    const get = reader(() => Promise.resolve(ended(over)));
    await assertRejects(
      () => get("repos/example-owner/widgets"),
      Error,
      says,
    );
  }
});

Deno.test("gh: at most eight calls run at once", async () => {
  let running = 0;
  let most = 0;
  const get = reader(async () => {
    most = Math.max(most, ++running);
    await new Promise((r) => setTimeout(r, 1));
    running--;
    return ended();
  });
  await Promise.all(
    Array.from({ length: 30 }, (_, i) => get(`repos/a/b/pulls/${i}`)),
  );
  assertEquals(most, 8);
});

Deno.test("gh: when the time is over, running calls are told and queued ones never start", async () => {
  const over = new AbortController();
  const told: boolean[] = [];
  const get = reader((_, signal) =>
    new Promise((done) =>
      signal?.addEventListener("abort", () => {
        told.push(true);
        done(ended({ code: 143 }));
      })
    )
  );
  const calls = Promise.allSettled(
    Array.from(
      { length: 20 },
      (_, i) => get(`repos/a/b/pulls/${i}`, over.signal),
    ),
  );
  await Promise.resolve();
  over.abort();
  const results = await calls;
  assertEquals(told.length, 8);
  assertEquals(results.every((r) => r.status === "rejected"), true);
});

Deno.test("gh: the program itself is ended when the time is over, or was before it started", async () => {
  for (const before of [false, true]) {
    const killed: string[] = [];
    let end = (_: { code: number }) => {};
    const empty = () => new Blob([]).stream();
    const child = {
      status: new Promise<{ code: number }>((done) => end = done),
      stdout: empty(),
      stderr: empty(),
      kill: (signal: string) => {
        killed.push(signal);
        end({ code: 137 });
      },
    };
    const over = new AbortController();
    if (before) over.abort();
    const running = runGh(
      ["api"],
      over.signal,
      () => child as unknown as Deno.ChildProcess,
    );
    over.abort();
    // Now, not when its own time limit is reached.
    const atOnce = [...killed];
    end({ code: 137 });
    assertEquals((await running).code, 137);
    assertEquals(atOnce, ["SIGKILL"]);
  }
});

const QUERY =
  "query=query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewDecision latestOpinionatedReviews(first:100){nodes{state}pageInfo{hasNextPage}}}}}";
const reviewed = (decision: unknown, states: string[], hasNextPage = false) =>
  JSON.stringify({
    data: {
      repository: {
        pullRequest: {
          reviewDecision: decision,
          latestOpinionatedReviews: {
            nodes: states.map((state) => ({ state })),
            pageInfo: { hasNextPage },
          },
        },
      },
    },
  });

Deno.test("gh: the review query is always the same one, with only the names and number filled in", async () => {
  const calls: string[][] = [];
  const reviews = reviewReader((args) => {
    calls.push(args);
    return Promise.resolve(
      ended({ stdout: reviewed("APPROVED", ["APPROVED"], true) }),
    );
  });
  assertEquals(await reviews("123/widgets", 4), {
    decision: "APPROVED",
    states: ["APPROVED"],
    more: true,
  });
  // -f is plain text: with -F, gh would send 123 as a number and read @x as a file.
  assertEquals(calls, [[
    "api",
    "graphql",
    "-f",
    QUERY,
    "-f",
    "owner=123",
    "-f",
    "name=widgets",
    "-F",
    "number=4",
  ]]);
  for (
    const [repo, number] of [
      ["widgets", 4],
      ["@file/widgets", 4],
      ["a/b/c", 4],
      ["a/b", 1.5],
      ["a/b", 0],
    ] as const
  ) {
    await assertRejects(
      () => reviews(repo, number),
      Error,
      "Not a pull request",
    );
  }
  assertEquals(calls.length, 1);
});

Deno.test("gh: only two kinds of call are written down, a GET and that query", async () => {
  const text = await Deno.readTextFile(new URL("gh.ts", import.meta.url));
  assertEquals(
    text.match(/"api",\s*"[^"]*"(?:,\s*"[^"]*")?/g)?.map((m) =>
      m.replace(/\s+/g, " ")
    ),
    ['"api", "--method", "GET"', '"api", "graphql", "-f"'],
  );
  assertEquals(/mutation/i.test(QUERY), false);
});

Deno.test("gh: reviews that can't be read, or don't look right, are an error", async () => {
  const answers: Array<Partial<Ended>> = [
    { code: 1, stderr: "gh: Could not resolve to a PullRequest" },
    { code: 1, stderr: "gh: Something went wrong (HTTP 502)" },
    { stdout: "not json" },
    { stdout: "{}" },
    { stdout: '{"data":{"repository":{"pullRequest":null}}}' },
    { stdout: reviewed("SOMETHING_NEW", []) },
    { timedOut: true, code: 137 },
  ];
  for (const answer of answers) {
    const reviews = reviewReader(() => Promise.resolve(ended(answer)));
    await assertRejects(() => reviews("a/b", 4), Error);
  }
});

Deno.test("gh: the review query gets the signal that ends it", async () => {
  const over = new AbortController();
  const signals: Array<AbortSignal | undefined> = [];
  const reviews = reviewReader((_, signal) => {
    signals.push(signal);
    over.abort();
    return Promise.resolve(ended({ stdout: reviewed(null, []) }));
  });
  await assertRejects(() => reviews("a/b", 4, over.signal));
  assertEquals(signals, [over.signal]);
  await assertRejects(() => reviews("a/b", 4, over.signal));
  assertEquals(signals.length, 1);
});
