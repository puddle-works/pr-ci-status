/**
 * Shows one pull request: what it is, how it stands and its checks' verdict.
 *
 * @module
 */
import { z } from "npm:zod@4";
import { ChecksAnswerSchema, judge, listPullRequestChecks } from "./checks.ts";
import type { Get, GetReviews } from "./gh.ts";
import {
  CLOCK,
  type Clock,
  mergeWords,
  noRepo,
  type Pull,
  read,
  settled,
  until,
} from "./github.ts";
import { cleanText } from "./log.ts";

const Count = z.number().int();

/** A pull request, as far as the summary goes. */
export const PullSchema = z.object({
  title: z.string(),
  author: z.string(),
  state: z.enum(["open", "draft", "merged", "closed"]),
  mergedAt: z.string().describe("Empty when it isn't merged"),
  mergeCommit: z.string().describe("Empty when it isn't merged"),
  head: z.string().describe("The branch; owner:branch when it is a fork's"),
  base: z.string(),
  headSha: z.string(),
  review: z.object({
    decision: z.enum([
      "approved",
      "changes requested",
      "review required",
      "none",
      "unread",
    ]).describe(
      "GitHub's own decision; none where it gives none, unread when it could not be read",
    ),
    approvals: Count,
    changeRequests: Count,
    more: z.boolean().describe("More reviewers than were counted"),
  }),
  mergeable: z.string().describe("In words"),
  files: Count,
  additions: Count,
  deletions: Count,
  checks: ChecksAnswerSchema.pick({
    verdict: true,
    counts: true,
    unread: true,
  }),
  url: z.string(),
});

/** The answer to one question for a pull request's summary. */
export const ShownSchema = z.object({
  repo: z.string().describe("owner/name; empty when the folder has none"),
  number: Count,
  found: z.enum(["pullRequest", "issue", "none", "noRepository"]),
  pull: PullSchema.nullable().describe("null when there is no pull request"),
  items: z.array(z.object({
    text: z.string().describe("The whole answer in words"),
  })).describe(
    "One item, or none when the number is no pull request and no issue",
  ),
});
/** The answer to one question for a pull request's summary. */
export type Shown = z.infer<typeof ShownSchema>;

type Summary = z.infer<typeof PullSchema>;

/** A pull request, with what the summary needs besides. */
interface WholePull extends Pull {
  title: string;
  user: { login: string } | null;
  merged_at: string | null;
  merge_commit_sha: string | null;
  changed_files: number;
  additions: number;
  deletions: number;
  head: {
    sha: string;
    ref: string;
    label: string | null;
    repo: { full_name: string } | null;
  };
}

interface Issue {
  pull_request?: unknown;
  repository_url: string;
}

/** `cleanText`, and without the line separators and direction mark it keeps. */
const oneLine = (text: string) =>
  cleanText(text.replace(/[\u2028\u2029\u061c]/g, " "));

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function stateOf(pull: Pull): Summary["state"] {
  if (pull.merged) return "merged";
  if (pull.state !== "open") return "closed";
  return pull.draft ? "draft" : "open";
}

const MERGEABLE = {
  merged: "already merged",
  closed: "closed without merging",
};

const DECISIONS = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes requested",
  REVIEW_REQUIRED: "review required",
} as const;

async function reviewOf(
  reviews: ReturnType<GetReviews>,
): Promise<Summary["review"]> {
  try {
    const { decision, states, more } = await reviews;
    const count = (state: string) => states.filter((s) => s === state).length;
    return {
      decision: decision ? DECISIONS[decision] : "none",
      approvals: count("APPROVED"),
      changeRequests: count("CHANGES_REQUESTED"),
      more,
    };
  } catch {
    // Whatever stopped it, the rest of the summary still stands.
    return { decision: "unread", approvals: 0, changeRequests: 0, more: false };
  }
}

function reviewWords(review: Summary["review"]): string {
  const { decision, more } = review;
  if (decision === "unread") return "could not be read";
  if (decision !== "none") return decision;
  const some = (n: number, what: string) => {
    if (n === 0) {
      return `no ${what}s${more ? " among the first 100 reviewers" : ""}`;
    }
    return `${more ? "at least " : ""}${n} ${what}${n === 1 ? "" : "s"}`;
  };
  return `GitHub gives no decision (${some(review.approvals, "approval")}, ${
    some(review.changeRequests, "change request")
  })`;
}

async function checksOf(
  answer: ReturnType<typeof listPullRequestChecks>,
): Promise<Summary["checks"]> {
  try {
    const { verdict, counts, unread } = await answer;
    return { verdict, counts, unread };
  } catch {
    return {
      verdict: "unknown",
      counts: { failed: 0, pending: 0, passed: 0, skipped: 0 },
      unread: ["its checks"],
    };
  }
}

function checkWords({ verdict, counts, unread }: Summary["checks"]): string {
  if (verdict === "none") return "none";
  const all = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const { words } = judge(counts, all, unread.length === 0);
  return verdict === "unknown" || unread.length === 0
    ? words
    : `${words}; not fully read: ${unread.join(", ")}`;
}

function branchOf({ head, base }: WholePull): string {
  const own = head.repo && same(head.repo.full_name, base.repo.full_name ?? "");
  return oneLine(own ? head.ref : head.label ?? head.ref);
}

function wordsOf(repo: string, number: number, pull: Summary): string {
  const merged = pull.state === "merged"
    ? ` on ${pull.mergedAt.slice(0, 10)} ${pull.mergedAt.slice(11, 16)} UTC${
      pull.mergeCommit ? `, merge commit ${pull.mergeCommit}` : ""
    }`
    : "";
  return [
    `PR ${number} in ${repo}: ${pull.title}`,
    `State: ${pull.state}${merged}`,
    `Author: ${pull.author}`,
    `Branches: ${pull.head} into ${pull.base}`,
    `Head commit: ${pull.headSha}`,
    `Review: ${reviewWords(pull.review)}`,
    `Mergeable: ${pull.mergeable}`,
    `Size: ${pull.files} ${
      pull.files === 1 ? "file" : "files"
    } changed, +${pull.additions} -${pull.deletions}`,
    `Checks: ${checkWords(pull.checks)}`,
    pull.url,
  ].join("\n");
}

/** What a number that is no pull request is. */
async function otherwise(
  get: Get,
  asked: string,
  number: number,
): Promise<Pick<Shown, "found" | "items">> {
  const [about, reply] = await Promise.all([
    read<{ full_name: string }>(get, `repos/${asked}`),
    get(`repos/${asked}/issues/${number}`),
  ]);
  if (!about) {
    return { found: "none", items: [{ text: noRepo(asked)[0].text }] };
  }
  const issue = reply.ok ? JSON.parse(reply.text) as Issue : null;
  // GitHub follows an issue that was moved to another repository.
  const here = issue && !issue.pull_request &&
    same(
      issue.repository_url.split("/").slice(-2).join("/"),
      about.full_name,
    );
  return here
    ? {
      found: "issue",
      items: [{ text: `${number} is an issue, not a PR.` }],
    }
    : { found: "none", items: [] };
}

/** Shows one pull request of a repository. */
export async function showPullRequest(
  github: Get,
  reviews: GetReviews,
  asked: string,
  number: number,
  clock: Clock = CLOCK,
): Promise<Shown> {
  const nothing = { repo: asked, number, pull: null };
  if (number < 1) return { ...nothing, found: "none", items: [] };
  const time = until(github, clock.limitMs);
  const path = `repos/${asked}/pulls/${number}`;
  try {
    const first = await read<WholePull>(time.get, path);
    if (!first) {
      return { ...nothing, ...await otherwise(time.get, asked, number) };
    }
    // GitHub answers for a renamed repository's old name too.
    const repo = first.base.repo.full_name ?? asked;
    const [latest, review, checks] = await Promise.all([
      time.within(settled(time.again, path, first, clock)).catch(() => first),
      reviewOf(time.within(reviews(repo, number, time.signal))),
      checksOf(listPullRequestChecks(time.get, asked, number, clock)),
    ]);
    // The checks are the first head's, so a newer one isn't mixed in.
    const now = latest.head.sha === first.head.sha
      ? latest as WholePull
      : first;
    const state = stateOf(now);
    const merged = state === "merged";
    const pull: Summary = {
      title: oneLine(now.title),
      author: oneLine(now.user?.login ?? "ghost"),
      state,
      mergedAt: merged ? now.merged_at ?? "" : "",
      mergeCommit: merged ? now.merge_commit_sha ?? "" : "",
      head: branchOf(now),
      base: oneLine(now.base.ref),
      headSha: now.head.sha,
      review,
      mergeable: state === "merged" || state === "closed"
        ? MERGEABLE[state]
        : oneLine(mergeWords(now)),
      files: now.changed_files,
      additions: now.additions,
      deletions: now.deletions,
      checks,
      url: oneLine(now.html_url),
    };
    return {
      repo,
      number,
      found: "pullRequest",
      pull,
      items: [{ text: wordsOf(repo, number, pull) }],
    };
  } finally {
    time.clear();
  }
}
