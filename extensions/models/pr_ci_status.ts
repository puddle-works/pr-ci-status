/**
 * @puddleworks/pr-ci-status — PR and CI status and failure diagnosis
 *
 * For a GitHub pull request, or a repository's default branch on its own, answer its state, each check with its result, and for each failed job the failed step, the error lines from its log and a likely cause from a fixed list, without calling a model or changing anything on GitHub.
 *
 * Output: one record per question. It holds the state, every check with its
 * result, and for each failed job the failed step, up to 20 error lines
 * without colour codes, a likely cause, and whether the default branch's
 * latest run failed the same job. A line that looks like it holds a secret is
 * hidden. The README says the rest.
 *
 * Out of scope:
 * - Rerunning jobs, retargeting, merging or commenting
 * - Waiting for checks to finish (polling)
 * - Diagnosing with a model
 *
 * `run` answers for a pull request, `explainDefaultBranch` for the default
 * branch on its own. `listChecks` lists the checks of a pull request in the
 * current folder's repository, which it asks git for, and `showPullRequest`
 * sums up a pull request there. All only read, with the login gh already has:
 * through `gh api --method GET`, and one fixed query for the review decision.
 *
 * @module
 */
import { z } from "npm:zod@4";
import {
  type ChecksAnswer,
  ChecksAnswerSchema,
  listPullRequestChecks,
  sentence,
} from "./_lib/checks.ts";
import { type Get, type GetReviews, reader, reviewReader } from "./_lib/gh.ts";
import { explainBranch, explainPullRequest } from "./_lib/github.ts";
import { type Item, ItemSchema } from "./_lib/items.ts";
import { folderRepo } from "./_lib/origin.ts";
import {
  type Shown,
  ShownSchema,
  showPullRequest as show,
} from "./_lib/show.ts";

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
 * One answer about a pull request: its state, its checks and each failed job.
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

/** Arguments for `listChecks`: only the number, as the folder says which repository. */
export const ListArgsSchema = RunArgsSchema.pick({ number: true });
/** The input of one question about a pull request's checks. */
export type ListArgs = z.infer<typeof ListArgsSchema>;

/** One list of a pull request's checks, as written to the checks resource. */
export const ChecksResultSchema = ChecksAnswerSchema.extend({
  ranAt: z.iso.datetime(),
});
/** One list of a pull request's checks, as written to the checks resource. */
export type ChecksResult = z.infer<typeof ChecksResultSchema>;

/** Arguments for `showPullRequest`: only the number, as for `listChecks`. */
export const ShowArgsSchema = RunArgsSchema.pick({ number: true });
/** The input of one question for a pull request's summary. */
export type ShowArgs = z.infer<typeof ShowArgsSchema>;

/** One pull request's summary, as written to the pull resource. */
export const PullResultSchema = ShownSchema.extend({
  ranAt: z.iso.datetime(),
});
/** One pull request's summary, as written to the pull resource. */
export type PullResult = z.infer<typeof PullResultSchema>;

/** Explains one pull request: its state, its checks and each failed job. */
export function run(args: RunArgs, _settings: GlobalArgs): Promise<Item[]> {
  return explainPullRequest(reader(), args.repo, args.number);
}

/** Explains the latest run of each workflow on the default branch. */
export function explainDefaultBranch(args: BranchArgs): Promise<Item[]> {
  return explainBranch(reader(), args.repo);
}

const NOT_ON_GITHUB =
  "This folder's origin is not a GitHub repository, so there is no PR to look up.";

/** Lists the checks of a pull request in the current folder's repository. */
export async function listChecks(
  { number }: ListArgs,
  from: { folder: () => Promise<string | null>; github: Get } = {
    folder: () => folderRepo(),
    github: reader(),
  },
): Promise<ChecksAnswer> {
  const repo = await from.folder();
  if (repo === null) {
    return sentence("noRepository", "", number, NOT_ON_GITHUB);
  }
  return await listPullRequestChecks(from.github, repo, number);
}

/** Sums up a pull request in the current folder's repository. */
export async function showPullRequest(
  { number }: ShowArgs,
  from: {
    folder: () => Promise<string | null>;
    github: Get;
    reviews: GetReviews;
  } = {
    folder: () => folderRepo(),
    github: reader(),
    reviews: reviewReader(),
  },
): Promise<Shown> {
  const repo = await from.folder();
  if (repo === null) {
    return {
      repo: "",
      number,
      found: "noRepository",
      pull: null,
      items: [{ text: NOT_ON_GITHUB }],
    };
  }
  return await show(from.github, from.reviews, repo, number);
}

/** What the methods call. Tests swap these to check the wiring without the real behaviour. */
export const behaviour = {
  run,
  explainDefaultBranch,
  listChecks: (args: ListArgs): Promise<ChecksAnswer> => listChecks(args),
  showPullRequest: (args: ShowArgs): Promise<Shown> => showPullRequest(args),
};

interface MethodContext {
  globalArgs: GlobalArgs;
  writeResource: (
    specName: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<{ name: string }>;
  /** swamp's log; tests may leave it out. */
  logger?: { info: (msg: string, props: Record<string, unknown>) => void };
}

/** The `@puddleworks/pr-ci-status` model: `run` for a pull request, `explainDefaultBranch` for the default branch, `listChecks` for the checks of a pull request in the current folder's repository, `showPullRequest` for its summary. */
export const model = {
  type: "@puddleworks/pr-ci-status",
  version: "2026.12.22.3",
  upgrades: [
    {
      toVersion: "2026.12.22.2",
      description:
        "Adds listChecks. The settings, the other methods and their records are unchanged. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.22.3",
      description:
        "Adds showPullRequest. The settings, the other methods and their records are unchanged. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
  ],
  globalArguments: GlobalArgsSchema,
  resources: {
    result: {
      description:
        "One record per question about a pull request: its state, every check with its result, and for each failed job the failed step, its error lines, a likely cause and whether the default branch's latest run failed the same job.",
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
    checks: {
      description:
        "One record per list of a pull request's checks: the repository, head SHA, verdict and counts, and every check with its state and link, failed first.",
      schema: ChecksResultSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    pull: {
      description:
        "One record per summary of a pull request: title, author, state, branches, head SHA, review decision, mergeability, size, the verdict on its checks and link, and for a merged one when and its merge commit.",
      schema: PullResultSchema,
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
        context.logger?.info("Reading pull request {number} of {repo}", {
          ...args,
        });
        const items = await behaviour.run(args, context.globalArgs);
        context.logger?.info("Answered with {items} items", {
          items: items.length,
        });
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
        context.logger?.info("Reading the default branch of {repo}", {
          ...args,
        });
        const items = await behaviour.explainDefaultBranch(args);
        context.logger?.info("Answered with {items} items", {
          items: items.length,
        });
        const result: BranchResult = {
          args,
          items,
          ranAt: new Date().toISOString(),
        };
        const handle = await context.writeResource("branch", "branch", result);
        return { dataHandles: [handle] };
      },
    },
    listChecks: {
      description:
        "For a pull request in the GitHub repository of the current folder's origin, list every check of its head commit with its state and link, failed first, and say whether all passed, some failed or some are still running. Reads only, and reads no logs.",
      arguments: ListArgsSchema,
      execute: async (args: ListArgs, context: MethodContext) => {
        context.logger?.info(
          "Listing the checks of pull request {number} in this folder's repository",
          { ...args },
        );
        const answer = await behaviour.listChecks(args);
        context.logger?.info("Answered with verdict {verdict}", {
          verdict: answer.verdict,
        });
        const result: ChecksResult = {
          ...answer,
          ranAt: new Date().toISOString(),
        };
        const handle = await context.writeResource("checks", "checks", result);
        return { dataHandles: [handle] };
      },
    },
    showPullRequest: {
      description:
        "For a pull request in the GitHub repository of the current folder's origin, sum up its title, author, state, branches, review decision, mergeability, size and overall check verdict, and for a merged one when and its merge commit. Reads only.",
      arguments: ShowArgsSchema,
      execute: async (args: ShowArgs, context: MethodContext) => {
        context.logger?.info(
          "Reading pull request {number} in this folder's repository",
          { ...args },
        );
        const shown = await behaviour.showPullRequest(args);
        context.logger?.info("Found: {found}", { found: shown.found });
        const result: PullResult = {
          ...shown,
          ranAt: new Date().toISOString(),
        };
        const handle = await context.writeResource("pull", "pull", result);
        return { dataHandles: [handle] };
      },
    },
  },
};
