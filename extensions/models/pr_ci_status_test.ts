/**
 * Tests for @puddleworks/pr-ci-status.
 *
 * Run with the "Test it" command in README.md.
 *
 * @module
 */
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import { assertSpyCallArgs, stub } from "jsr:@std/testing@1.0.21/mock";
import { parse } from "jsr:@std/yaml@1";
import type { ChecksAnswer } from "./_lib/checks.ts";
import type { Shown } from "./_lib/show.ts";
import {
  behaviour,
  BranchResultSchema,
  ChecksResultSchema,
  type GlobalArgs,
  listChecks,
  model,
  PullResultSchema,
  ResultSchema,
  RunArgsSchema,
  showPullRequest,
} from "./pr_ci_status.ts";

/** Values for the required inputs. */
const REQUIRED = { repo: "example", number: 2 };

/**
 * Placeholders that only need to pass the schema: these tests stub `run`.
 * Tests of the real behaviour call `run` with working settings of their own.
 */
const SETTINGS: GlobalArgs = {};

Deno.test("model type matches the app spec", () => {
  assertEquals(model.type, "@puddleworks/pr-ci-status");
});

Deno.test("run arguments are exactly the specification inputs", () => {
  assertEquals(Object.keys(RunArgsSchema.shape).sort(), ["number", "repo"]);
});

Deno.test("run arguments apply the specification defaults", () => {
  assertEquals(RunArgsSchema.parse(REQUIRED), { ...REQUIRED });
});

Deno.test("run arguments require repo", () => {
  assertEquals(
    RunArgsSchema.safeParse({ ...REQUIRED, repo: undefined }).success,
    false,
  );
});

Deno.test("run arguments require number", () => {
  assertEquals(
    RunArgsSchema.safeParse({ ...REQUIRED, number: undefined }).success,
    false,
  );
});

Deno.test("run arguments reject values of the wrong type", () => {
  const wrong: Array<[string, unknown]> = [
    ["repo", 1],
    ["number", 1.5],
  ];
  for (const [name, value] of wrong) {
    assertEquals(
      RunArgsSchema.safeParse({ ...REQUIRED, [name]: value }).success,
      false,
      name,
    );
  }
});

Deno.test("run writes one result resource with the arguments it ran with", async () => {
  using runStub = stub(behaviour, "run", () => Promise.resolve([]));
  const args = RunArgsSchema.parse(REQUIRED);
  const writes: Array<{ specName: string; data: Record<string, unknown> }> = [];
  const out = await model.methods.run.execute(args, {
    globalArgs: SETTINGS,
    writeResource: (specName, name, data) => {
      writes.push({ specName, data });
      return Promise.resolve({ name });
    },
  });
  assertEquals(out.dataHandles.length, 1);
  assertSpyCallArgs(runStub, 0, [args, SETTINGS]);
  assertEquals(writes.length, 1);
  assertEquals(writes[0].specName, "result");
  assertEquals(writes[0].data.args, args);
  assertEquals(ResultSchema.safeParse(writes[0].data).success, true);
});

Deno.test("explainDefaultBranch writes one branch resource with the repo it was asked about", async () => {
  using explain = stub(
    behaviour,
    "explainDefaultBranch",
    () => Promise.resolve([]),
  );
  const writes: Array<{ specName: string; data: Record<string, unknown> }> = [];
  await model.methods.explainDefaultBranch.execute(
    { repo: "example-owner/widgets" },
    {
      globalArgs: SETTINGS,
      writeResource: (specName, name, data) => {
        writes.push({ specName, data });
        return Promise.resolve({ name });
      },
    },
  );
  assertSpyCallArgs(explain, 0, [{ repo: "example-owner/widgets" }]);
  assertEquals(writes.map((w) => w.specName), ["branch"]);
  assertEquals(BranchResultSchema.safeParse(writes[0].data).success, true);
});

Deno.test("both methods log their start and end, without what a log said", async () => {
  const secret = "from-a-log";
  const item = { kind: "notFound" as const, repo: "a/b", text: secret };
  using _run = stub(behaviour, "run", () => Promise.resolve([item]));
  using _explain = stub(
    behaviour,
    "explainDefaultBranch",
    () => Promise.resolve([item]),
  );
  const logged: unknown[] = [];
  const context = {
    globalArgs: SETTINGS,
    writeResource: (_: string, name: string) => Promise.resolve({ name }),
    logger: {
      info: (msg: string, props: Record<string, unknown>) => {
        logged.push([msg, props]);
      },
    },
  };
  await model.methods.run.execute({ repo: "a/b", number: 1 }, context);
  await model.methods.explainDefaultBranch.execute({ repo: "a/b" }, context);
  assertEquals(logged.length, 4);
  assertEquals(JSON.stringify(logged).includes(secret), false);
});

const ANSWER: ChecksAnswer = {
  repo: "example-owner/widgets",
  number: 9,
  headSha: "12c00df501ca9ad674eb5c9efb5d321140d0201b",
  verdict: "passed",
  counts: { failed: 0, pending: 0, passed: 1, skipped: 0 },
  unread: [],
  items: [{ text: "from GitHub", checks: [] }],
};

Deno.test("listChecks takes only a number, and writes one checks resource", async () => {
  using list = stub(
    behaviour,
    "listChecks",
    () => Promise.resolve(ANSWER),
  );
  assertEquals(
    Object.keys(model.methods.listChecks.arguments.shape),
    ["number"],
  );
  const writes: Array<{ specName: string; name: string; data: unknown }> = [];
  const logged: unknown[] = [];
  const out = await model.methods.listChecks.execute({ number: 9 }, {
    globalArgs: SETTINGS,
    writeResource: (specName, name, data) => {
      writes.push({ specName, name, data });
      return Promise.resolve({ name });
    },
    logger: { info: (msg, props) => void logged.push([msg, props]) },
  });
  assertSpyCallArgs(list, 0, [{ number: 9 }]);
  assertEquals(out.dataHandles, [{ name: "checks" }]);
  assertEquals(writes.map((w) => [w.specName, w.name]), [["checks", "checks"]]);
  assertEquals(ChecksResultSchema.safeParse(writes[0].data).success, true);
  assertEquals(logged.length, 2);
  assertEquals(JSON.stringify(logged).includes("from GitHub"), false);
});

Deno.test("listChecks looks in the current folder's repository", async () => {
  const paths: string[] = [];
  const answer = await listChecks({ number: 9 }, {
    folder: () => Promise.resolve("example-owner/widgets"),
    github: (path) => {
      paths.push(path);
      return Promise.resolve({ ok: false, status: 404, message: "" });
    },
  });
  assertEquals(paths[0], "repos/example-owner/widgets/pulls/9");
  assertEquals(answer.verdict, "notFound");
});

Deno.test("listChecks outside a GitHub checkout says so, and asks GitHub nothing", async () => {
  const answer = await listChecks({ number: 9 }, {
    folder: () => Promise.resolve(null),
    github: () => Promise.reject(new Error("asked GitHub")),
  });
  assertEquals(answer.verdict, "noRepository");
  assertEquals(
    answer.items[0].text,
    "This folder's origin is not a GitHub repository, so there is no PR to look up.",
  );
});

const SHOWN: Shown = {
  repo: "example-owner/widgets",
  number: 4,
  found: "issue",
  pull: null,
  items: [{ text: "from GitHub" }],
};

Deno.test("showPullRequest takes only a number, and writes one pull resource", async () => {
  using show = stub(
    behaviour,
    "showPullRequest",
    () => Promise.resolve(SHOWN),
  );
  assertEquals(
    Object.keys(model.methods.showPullRequest.arguments.shape),
    ["number"],
  );
  const writes: Array<{ specName: string; name: string; data: unknown }> = [];
  const logged: unknown[] = [];
  const out = await model.methods.showPullRequest.execute({ number: 4 }, {
    globalArgs: SETTINGS,
    writeResource: (specName, name, data) => {
      writes.push({ specName, name, data });
      return Promise.resolve({ name });
    },
    logger: { info: (msg, props) => void logged.push([msg, props]) },
  });
  assertSpyCallArgs(show, 0, [{ number: 4 }]);
  assertEquals(out.dataHandles, [{ name: "pull" }]);
  assertEquals(writes.map((w) => [w.specName, w.name]), [["pull", "pull"]]);
  assertEquals(PullResultSchema.safeParse(writes[0].data).success, true);
  assertEquals(logged.length, 2);
  assertEquals(JSON.stringify(logged).includes("from GitHub"), false);
});

Deno.test("showPullRequest looks in the current folder's repository", async () => {
  const paths: string[] = [];
  const shown = await showPullRequest({ number: 4 }, {
    folder: () => Promise.resolve("example-owner/widgets"),
    github: (path) => {
      paths.push(path);
      return Promise.resolve({ ok: false, status: 404, message: "" });
    },
    reviews: () => Promise.reject(new Error("asked for reviews")),
  });
  assertEquals(paths[0], "repos/example-owner/widgets/pulls/4");
  assertEquals(shown.found, "none");
});

Deno.test("showPullRequest outside a GitHub checkout says so, and asks GitHub nothing", async () => {
  const shown = await showPullRequest({ number: 4 }, {
    folder: () => Promise.resolve(null),
    github: () => Promise.reject(new Error("asked GitHub")),
    reviews: () => Promise.reject(new Error("asked GitHub")),
  });
  assertEquals(shown.found, "noRepository");
  assertEquals(
    shown.items[0].text,
    "This folder's origin is not a GitHub repository, so there is no PR to look up.",
  );
});

Deno.test("the versions agree, and existing instances carry on", async () => {
  const manifest = parse(
    await Deno.readTextFile(new URL("../../manifest.yaml", import.meta.url)),
  ) as { version: string; workflows: string[] };
  assertEquals(model.version, manifest.version);
  const last = model.upgrades.at(-1)!;
  assertEquals(last.toVersion, manifest.version);
  assertEquals(last.upgradeAttributes({ a: 1 }), { a: 1 });
  assertStringIncludes(manifest.workflows.join(), "check-ci-recipe");
  assertStringIncludes(manifest.workflows.join(), "show-pr-recipe");
});
