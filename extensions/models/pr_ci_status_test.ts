/**
 * Tests for @puddleworks/pr-ci-status.
 *
 * Run with the "Test it" command in README.md.
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { assertSpyCallArgs, stub } from "jsr:@std/testing@1.0.21/mock";
import {
  behaviour,
  BranchResultSchema,
  type GlobalArgs,
  model,
  ResultSchema,
  RunArgsSchema,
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
