/**
 * Lists every check of a pull request's head commit, with one verdict.
 *
 * @module
 */
import { z } from "npm:zod@4";
import type { Get } from "./gh.ts";
import {
  CLOCK,
  type Clock,
  commitChecks,
  type Found,
  isNewer,
  noRepo,
  type Pull,
  read,
  type Replaced,
  type Run,
  runAsCheck,
  runKey,
  until,
} from "./github.ts";
import type { Check } from "./items.ts";
import { cleanText } from "./log.ts";

/** How a check stands, in the order they are listed. */
export const STATES = ["failed", "pending", "passed", "skipped"] as const;
/** How a check stands. */
export type State = typeof STATES[number];

/** What the checks add up to. */
export const VERDICTS = [
  "passed",
  "failed",
  "running",
  "skipped",
  "unknown",
  "none",
  "notFound",
  "noRepository",
] as const;

/** One check in the list. */
export const ListedCheckSchema = z.object({
  name: z.string(),
  workflow: z.string().describe("Its workflow; empty for other checks"),
  state: z.enum(STATES),
  detail: z.string().describe(
    "More about the state, such as cancelled; empty when there is no more",
  ),
  url: z.string(),
});
/** One check in the list. */
export type ListedCheck = z.infer<typeof ListedCheckSchema>;

/** The answer to one question about a pull request's checks. */
export const ChecksAnswerSchema = z.object({
  repo: z.string().describe("owner/name; empty when the folder has none"),
  number: z.number().int(),
  headSha: z.string().describe("Empty when there is no such pull request"),
  verdict: z.enum(VERDICTS),
  counts: z.object({
    failed: z.number().int(),
    pending: z.number().int(),
    passed: z.number().int(),
    skipped: z.number().int(),
  }),
  unread: z.array(z.string()).describe(
    "Lists that were not fully read, so the counts may be off; empty when all were",
  ),
  items: z.array(z.object({
    text: z.string().describe("The whole answer in words"),
    checks: z.array(ListedCheckSchema),
  })).describe("One item, or none when the pull request has no checks"),
});
/** The answer to one question about a pull request's checks. */
export type ChecksAnswer = z.infer<typeof ChecksAnswerSchema>;

const STATE_OF: Record<Check["result"], State> = {
  failed: "failed",
  cancelled: "failed",
  running: "pending",
  waiting: "pending",
  passed: "passed",
  skipped: "skipped",
};

function detailOf(check: Check): string {
  if (check.result === "waiting" || check.status === "waiting") {
    return "waiting for someone";
  }
  if (check.result === "running") {
    return check.status === "in_progress" ? "" : "not started yet";
  }
  switch (check.conclusion) {
    case "cancelled":
    case "stale":
    case "neutral":
      return check.conclusion;
    case "timed_out":
      return "timed out";
    case "startup_failure":
      return "never started";
    default:
      return "";
  }
}

const stateOf = (found: Found): State => STATE_OF[found.check.result];
const finished = (one: { status: string }) => one.status === "completed";

/**
 * A run says more than its checks when it is pending or failed and none of
 * them is: a job that waits for others has no check yet.
 */
function runItself(run: Run, checks: Found[]): Found[] {
  const itself = runAsCheck(run, undefined);
  const state = stateOf(itself);
  const says = state === "pending" || state === "failed";
  return says && !checks.some((c) => stateOf(c) === state) ? [itself] : [];
}

/** The newest runs with their checks, and checks without a run by themselves. */
function byRun(found: Found[]): Replaced[] {
  const runs = new Map<number, Replaced>();
  for (const one of found) {
    if (!one.run) continue;
    const { id } = one.run;
    if (!runs.has(id)) runs.set(id, { run: one.run, checks: [] });
    runs.get(id)!.checks.push(one);
  }
  return [...runs.values()];
}

/** Whether a newer check of the same name stands in for this failed one. */
function stoodIn(failed: Found, newer: Replaced[], newest: Replaced): boolean {
  return newer.some(({ run, checks }) =>
    checks.some((c) =>
      c.check.name === failed.check.name &&
      // Of a replaced run, only a real result can: the rest isn't shown.
      (run.id === newest.run.id || c.check.result === "passed" ||
        c.check.result === "failed") &&
      !!c.startedAt && !!failed.startedAt && c.startedAt >= failed.startedAt
    )
  );
}

/** What a replaced run still has to say. */
function leftOf(old: Replaced, all: Replaced[], newest: Replaced): Found[] {
  const unfinished = old.checks.filter((c) => !finished(c.check));
  if (!finished(old.run)) {
    unfinished.push(...runItself(old.run, unfinished));
  }
  if (!finished(newest.run)) return unfinished;
  const newer = all.filter(({ run }) =>
    runKey(run) === runKey(old.run) && isNewer(run, old.run)
  );
  const failed = old.checks.filter((c) =>
    c.check.result === "failed" && !stoodIn(c, newer, newest)
  );
  return [...unfinished, ...failed];
}

/** Every check that counts now, the newest runs' and what older ones left. */
function current(found: Found[], replaced: Replaced[]): Found[] {
  const newest = byRun(found);
  const all = [...newest, ...replaced];
  return [
    ...found,
    ...newest.flatMap(({ run, checks }) => runItself(run, checks)),
    ...replaced.flatMap((old) => {
      const latest = newest.find(({ run }) => runKey(run) === runKey(old.run));
      return leftOf(old, all, latest ?? old);
    }),
  ];
}

function listed(found: Found): ListedCheck {
  return {
    name: found.check.name,
    workflow: found.check.workflow,
    state: stateOf(found),
    detail: detailOf(found.check),
    url: cleanText(found.check.url),
  };
}

const named = (c: ListedCheck) =>
  c.workflow && c.workflow !== c.name ? `${c.name} (${c.workflow})` : c.name;

const inOrder = (a: ListedCheck, b: ListedCheck) =>
  STATES.indexOf(a.state) - STATES.indexOf(b.state) ||
  named(a).localeCompare(named(b), "en");

type Verdict = ChecksAnswer["verdict"];

/** The verdict on these checks, and how to say it. */
export function judge(
  counts: ChecksAnswer["counts"],
  all: number,
  readAll: boolean,
): { verdict: Verdict; words: string } {
  const { failed, pending, skipped } = counts;
  const checks = `${all} ${all === 1 ? "check" : "checks"}`;
  if (pending > 0) {
    return {
      verdict: "running",
      words: `still running (${pending} of ${all} checks pending, ${
        failed || "none"
      } failed so far)`,
    };
  }
  if (failed > 0) {
    return {
      verdict: "failed",
      words: `some failed (${failed} of ${all} checks)`,
    };
  }
  if (!readAll) {
    return {
      verdict: "unknown",
      words: "not known, as not everything could be read",
    };
  }
  if (all === 0) return { verdict: "none", words: "" };
  if (skipped === all) {
    return {
      verdict: "skipped",
      words: `nothing failed, every check was skipped (${checks})`,
    };
  }
  return {
    verdict: "passed",
    words: `all passed (${checks}${
      skipped > 0 ? `, ${skipped} of them skipped` : ""
    })`,
  };
}

const NO_CHECKS = { failed: 0, pending: 0, passed: 0, skipped: 0 };

/** An answer that is one sentence, as there are no checks to list. */
export function sentence(
  verdict: Verdict,
  repo: string,
  number: number,
  text: string,
): ChecksAnswer {
  return {
    repo,
    number,
    headSha: "",
    verdict,
    counts: { ...NO_CHECKS },
    unread: [],
    items: [{ text, checks: [] }],
  };
}

const LISTS: Array<[RegExp, string]> = [
  [/\/check-runs\?/, "its checks"],
  [/\/commits\/\w+\/status\?/, "its older-style statuses"],
  [/\/actions\/runs\?/, "its workflow runs"],
];

/** Notes in `unread` each list GitHub says isn't there: that isn't "empty". */
function noting(get: Get, unread: Set<string>): Get {
  return async (path, signal) => {
    const reply = await get(path, signal);
    if (!reply.ok && reply.status === 404) {
      const list = LISTS.find(([form]) => form.test(path));
      if (list) unread.add(list[1]);
    }
    return reply;
  };
}

/** Every check of one pull request's head commit, failed first. */
export async function listPullRequestChecks(
  github: Get,
  asked: string,
  number: number,
  clock: Clock = CLOCK,
): Promise<ChecksAnswer> {
  const unknown = `Pull request ${number} was not found in ${asked}.`;
  if (number < 1) return sentence("notFound", asked, number, unknown);
  const time = until(github, clock.limitMs);
  try {
    const pull = await read<Pull>(time.get, `repos/${asked}/pulls/${number}`);
    if (!pull) {
      const text = await read(time.get, `repos/${asked}`)
        ? unknown
        : noRepo(asked)[0].text;
      return sentence("notFound", asked, number, text);
    }
    // GitHub answers for a renamed repository's old name too.
    const repo = pull.base.repo.full_name ?? asked;
    const headSha = pull.head.sha;
    const missing = new Set<string>();
    const { found, unread, replaced } = await commitChecks(
      noting(time.get, missing),
      repo,
      headSha,
    );
    for (const name of unread) missing.add(name);
    const checks = current(found, replaced).map(listed).sort(inOrder);
    const counts = { ...NO_CHECKS };
    for (const c of checks) counts[c.state]++;
    const { verdict, words } = judge(counts, checks.length, missing.size === 0);
    const unreadLists = [...missing];
    const answer = {
      repo,
      number,
      headSha,
      verdict,
      counts,
      unread: unreadLists,
    };
    if (verdict === "none") return { ...answer, items: [] };
    const states = checks.map((c) =>
      c.detail ? `${c.state} (${c.detail})` : c.state
    );
    const width = Math.max(7, ...states.map((s) => s.length)) + 2;
    const lines = [
      `PR ${number} in ${repo}: ${words}.`,
      `Head commit ${headSha}`,
      ...unreadLists.length > 0
        ? [
          `Not fully read: ${
            unreadLists.join(", ")
          }. The counts may be off: ask again, or look on GitHub.`,
        ]
        : [],
      ...checks.map((c, i) =>
        `${states[i].padEnd(width)}${named(c)}  ${c.url}`.trimEnd()
      ),
    ];
    return { ...answer, items: [{ text: lines.join("\n"), checks }] };
  } finally {
    time.clear();
  }
}
