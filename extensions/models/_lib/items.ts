/**
 * The shape of an answer: a list of items, each with its own words.
 *
 * @module
 */
import { z } from "npm:zod@4";
import { CAUSES } from "./cause.ts";

/** How a check stands. */
export const RESULTS = [
  "passed",
  "skipped",
  "failed",
  "running",
  "waiting",
  "cancelled",
] as const;

/** One check. */
export const CheckSchema = z.object({
  name: z.string(),
  workflow: z.string().describe("Its workflow; empty for other checks"),
  status: z.string().describe("GitHub's status, such as completed"),
  conclusion: z.string().describe(
    "GitHub's conclusion, such as failure; empty while it runs",
  ),
  result: z.enum(RESULTS),
  url: z.string(),
});
/** One check. */
export type Check = z.infer<typeof CheckSchema>;

const text = z.string().describe("All of it in words");

/** The first item for a pull request. */
export const PullRequestItemSchema = z.object({
  kind: z.literal("pullRequest"),
  repo: z.string(),
  number: z.number().int(),
  state: z.enum(["open", "closed", "merged"]),
  draft: z.boolean(),
  mergeable: z.enum(["yes", "no", "unknown", "not asked"]).describe(
    "Whether it can merge without conflicts; not asked once merged or closed",
  ),
  mergeState: z.string().describe("GitHub's merge state, such as blocked"),
  headSha: z.string(),
  url: z.string(),
  checks: z.array(CheckSchema).describe("Every check of its head commit"),
  text,
});

/** The first item for a default branch. */
export const BranchItemSchema = z.object({
  kind: z.literal("branch"),
  repo: z.string(),
  branch: z.string(),
  url: z.string(),
  runs: z.array(z.object({
    workflow: z.string(),
    commit: z.string(),
    createdAt: z.string(),
    url: z.string(),
  })).describe("The latest run of each workflow"),
  checks: z.array(CheckSchema).describe(
    "The jobs of those runs; a run that passed is one check",
  ),
  text,
});

/** The only item when there is nothing to answer about. */
export const NotFoundItemSchema = z.object({
  kind: z.literal("notFound"),
  repo: z.string(),
  text,
});

/** A failed GitHub Actions job. */
export const FailedJobItemSchema = z.object({
  kind: z.literal("failedJob"),
  name: z.string(),
  workflow: z.string(),
  url: z.string(),
  step: z.string().describe("The failed step; empty when GitHub doesn't say"),
  cause: z.enum(CAUSES).describe("The likely cause, from fixed patterns"),
  lines: z.array(z.string()).describe("Its error lines, twenty at most"),
  linesLeftOut: z.number().int(),
  log: z.enum(["read", "gone", "unreadable", "late"]),
  defaultBranch: z.string().describe(
    "Whether the default branch's latest run failed the same job; empty when the question is about that branch",
  ),
  text,
});

/** A failed check that has no log to read. */
export const FailedCheckItemSchema = z.object({
  kind: z.literal("failedCheck"),
  name: z.string(),
  url: z.string(),
  text,
});

/** The checks that are running, waiting, cancelled or skipped. */
export const OthersItemSchema = z.object({
  kind: z.literal("others"),
  result: z.enum(RESULTS),
  names: z.array(z.string()),
  text,
});

/** What GitHub hadn't answered when the time was over. */
export const UnreadItemSchema = z.object({
  kind: z.literal("unread"),
  names: z.array(z.string()),
  text,
});

/** One item of an answer. */
export const ItemSchema = z.discriminatedUnion("kind", [
  PullRequestItemSchema,
  BranchItemSchema,
  NotFoundItemSchema,
  FailedJobItemSchema,
  FailedCheckItemSchema,
  OthersItemSchema,
  UnreadItemSchema,
]);
/** One item of an answer. */
export type Item = z.infer<typeof ItemSchema>;
