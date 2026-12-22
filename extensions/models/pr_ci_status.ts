/**
 * @puddleworks/pr-ci-status — PR and CI status and failure diagnosis
 *
 * For a GitHub pull request, or a repository's default branch on its own, answer its state, each check with its result, and for each failed job the failed step, the error lines from its log and a likely cause from a fixed list, without calling a model or changing anything on GitHub.
 *
 * Output: One record per run: the pull request's state, draft flag, mergeability, merge state and head SHA; every check with its status and conclusion; for each failed job the failed step, up to 20 error lines with colour codes removed and token-like lines masked, and one cause (format, lint, type check, test, dependency or audit, permission or secret, timeout, other); and whether the same job failed in that workflow's latest finished run on the default branch. A merged or closed pull request says so and leaves mergeability out. Running checks are listed as running. A log GitHub no longer keeps is said to be gone. A pull request that does not exist is reported as not found. A second method answers for the default branch on its own: the latest run of each workflow there, with each failed job explained the same way.
 *
 * Out of scope:
 * - Rerunning jobs, retargeting, merging or commenting
 * - Waiting for checks to finish (polling)
 * - Diagnosing with a model
 *
 * `run` answers for a pull request, `explainDefaultBranch` for the default
 * branch on its own. Both only read, through `gh api --method GET`, with the
 * login gh already has.
 *
 * @module
 */
import { z } from "npm:zod@4";
import { reader } from "./_lib/gh.ts";
import { explainBranch, explainPullRequest } from "./_lib/github.ts";
import { type Item, ItemSchema } from "./_lib/items.ts";

/** Settings fixed once per model instance by the builder, not the person running it. */
export const GlobalArgsSchema = z.object({});
/** The settings, as the run method receives them. */
export type GlobalArgs = z.infer<typeof GlobalArgsSchema>;

/** Arguments for `run` — one per specification input. */
export const RunArgsSchema = z.object({
  repo: z.string().min(1).describe("The GitHub repository, as owner/name."),
  number: z.number().int().describe("The pull request's number."),
});
/** The inputs of one run. */
export type RunArgs = z.infer<typeof RunArgsSchema>;

/**
 * One run's result. One record per run: the pull request's state, draft flag, mergeability, merge state and head SHA; every check with its status and conclusion; for each failed job the failed step, up to 20 error lines with colour codes removed and token-like lines masked, and one cause (format, lint, type check, test, dependency or audit, permission or secret, timeout, other); and whether the same job failed in that workflow's latest finished run on the default branch. A merged or closed pull request says so and leaves mergeability out. Running checks are listed as running. A log GitHub no longer keeps is said to be gone. A pull request that does not exist is reported as not found. A second method answers for the default branch on its own: the latest run of each workflow there, with each failed job explained the same way.
 */
export const ResultSchema = z.object({
  args: RunArgsSchema,
  items: z.array(ItemSchema),
  ranAt: z.iso.datetime(),
});
/** One run's result, as written to the result resource. */
export type Result = z.infer<typeof ResultSchema>;

/** Arguments for `explainDefaultBranch`: only the repository. */
export const BranchArgsSchema = RunArgsSchema.pick({ repo: true });
/** The input of one question about a default branch. */
export type BranchArgs = z.infer<typeof BranchArgsSchema>;

/** One answer about a default branch: the latest run of each workflow there. */
export const BranchResultSchema = z.object({
  args: BranchArgsSchema,
  items: z.array(ItemSchema),
  ranAt: z.iso.datetime(),
});
/** One answer about a default branch, as written to the branch resource. */
export type BranchResult = z.infer<typeof BranchResultSchema>;

/** Explains one pull request: its state, its checks and each failed job. */
export function run(args: RunArgs, _settings: GlobalArgs): Promise<Item[]> {
  return explainPullRequest(reader(), args.repo, args.number);
}

/** Explains the latest run of each workflow on the default branch. */
export function explainDefaultBranch(args: BranchArgs): Promise<Item[]> {
  return explainBranch(reader(), args.repo);
}

/** What the methods call. Tests swap these to check the wiring without the real behaviour. */
export const behaviour = { run, explainDefaultBranch };

interface MethodContext {
  globalArgs: GlobalArgs;
  writeResource: (
    specName: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<{ name: string }>;
}

/** The `@puddleworks/pr-ci-status` model: `run` for a pull request, `explainDefaultBranch` for the default branch. */
export const model = {
  type: "@puddleworks/pr-ci-status",
  version: "2026.12.22.1",
  globalArguments: GlobalArgsSchema,
  resources: {
    result: {
      description:
        "One record per run: the pull request's state, draft flag, mergeability, merge state and head SHA; every check with its status and conclusion; for each failed job the failed step, up to 20 error lines with colour codes removed and token-like lines masked, and one cause (format, lint, type check, test, dependency or audit, permission or secret, timeout, other); and whether the same job failed in that workflow's latest finished run on the default branch. A merged or closed pull request says so and leaves mergeability out. Running checks are listed as running. A log GitHub no longer keeps is said to be gone. A pull request that does not exist is reported as not found. A second method answers for the default branch on its own: the latest run of each workflow there, with each failed job explained the same way.",
      schema: ResultSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    branch: {
      description:
        "One record per question about a default branch: the latest run of each workflow there, and each failed job explained as for a pull request.",
      schema: BranchResultSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
  },
  methods: {
    run: {
      description:
        "For a GitHub pull request, or a repository's default branch on its own, answer its state, each check with its result, and for each failed job the failed step, the error lines from its log and a likely cause from a fixed list, without calling a model or changing anything on GitHub.",
      arguments: RunArgsSchema,
      execute: async (args: RunArgs, context: MethodContext) => {
        const items = await behaviour.run(args, context.globalArgs);
        const result: Result = { args, items, ranAt: new Date().toISOString() };
        const handle = await context.writeResource("result", "result", result);
        return { dataHandles: [handle] };
      },
    },
    explainDefaultBranch: {
      description:
        "For a repository's default branch, explain each failed job in the latest run of each workflow: the failed step, its error lines and a likely cause. Reads only.",
      arguments: BranchArgsSchema,
      execute: async (args: BranchArgs, context: MethodContext) => {
        const items = await behaviour.explainDefaultBranch(args);
        const result: BranchResult = {
          args,
          items,
          ranAt: new Date().toISOString(),
        };
        const handle = await context.writeResource("branch", "branch", result);
        return { dataHandles: [handle] };
      },
    },
  },
};
