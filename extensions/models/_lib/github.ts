/**
 * Works out what GitHub says about a pull request's or a branch's checks.
 *
 * @module
 */
import { likelyCause } from "./cause.ts";
import type { Get, Reply } from "./gh.ts";
import type { Check, Item } from "./items.ts";
import { cleanText, errorLines, readLog, stepOutput } from "./log.ts";

/** How long to wait, and for how long to go on. Tests give a quick one. */
export interface Clock {
  /** Waits this many milliseconds. */
  wait: (ms: number) => Promise<void>;
  /** After this long, logs and look-ups still under way are given up. */
  limitMs: number;
}

/** The real clock. The recipe engine stops waiting after 10 seconds. */
export const CLOCK: Clock = {
  wait: (ms) => new Promise((done) => setTimeout(done, ms)),
  limitMs: 7_000,
};

/** A pull request, as GitHub gives it. */
export interface Pull {
  state: string;
  merged: boolean;
  draft: boolean;
  mergeable: boolean | null;
  mergeable_state: string;
  html_url: string;
  head: { sha: string };
  base: { ref: string; repo: { default_branch: string; full_name?: string } };
}

/** A workflow run, as GitHub gives it. */
export interface Run {
  id: number;
  name: string | null;
  workflow_id: number;
  event: string;
  head_branch: string | null;
  status: string;
  conclusion: string | null;
  created_at: string;
  html_url: string;
  head_sha: string;
  head_repository: { full_name: string } | null;
}

interface Step {
  name: string;
  conclusion: string | null;
  started_at?: string | null;
  completed_at?: string | null;
}

interface Job {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string;
  steps?: Step[];
}

interface CheckRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  app: { slug: string } | null;
  details_url: string | null;
  started_at?: string | null;
}

interface Status {
  context: string;
  state: string;
  target_url: string | null;
}

/** A check, and where to read more when it is an Actions job. */
export interface Found {
  check: Check;
  run?: Run;
  /** When it started, where GitHub says. */
  startedAt?: string | null;
  jobId?: number;
  job?: Job;
  /** A whole workflow run: GitHub lists no job for it, or none was read. */
  jobs?: "none" | "not read";
}

/** A run that a newer one replaced, and its checks. */
export interface Replaced {
  run: Run;
  checks: Found[];
}

const RETRIES = 3;
const PAGE = 100;
const MOST_PAGES = 10;

function repoName(repo: string): string {
  const parts = /^([\w.-]+)\/([\w.-]+)$/.exec(repo);
  if (!parts || parts.slice(1).some((p) => /^\.+$/.test(p))) {
    throw new Error(
      `"${cleanText(repo)}" is not a GitHub repository as owner/name`,
    );
  }
  return repo;
}

/** The parsed answer, null when it isn't there, an error for anything else. */
export async function read<T>(get: Get, path: string): Promise<T | null> {
  const reply = await get(path);
  if (reply.ok) return JSON.parse(reply.text) as T;
  if (reply.status === 404) return null;
  throw new Error(
    `GitHub refused to answer (HTTP ${reply.status}) for ${path}`,
  );
}

/** Every entry of a paged list; `cut` is told when there are more. */
async function readAll<T>(
  get: Get,
  path: string,
  key: string,
  cut: () => void = () => {},
): Promise<T[]> {
  const at = (n: number) =>
    `${path}${path.includes("?") ? "&" : "?"}per_page=${PAGE}&page=${n}`;
  type Page = { total_count: number } & Record<string, unknown>;
  const list = (page: Page | null) => (page?.[key] ?? []) as T[];
  const first = await read<Page>(get, at(1));
  const all = Math.ceil((first?.total_count ?? 0) / PAGE);
  const pages = Math.min(MOST_PAGES, all);
  const rest = await Promise.all(
    Array.from(
      { length: Math.max(0, pages - 1) },
      (_, i) => read<Page>(get, at(i + 2)),
    ),
  );
  if (all > pages || rest.includes(null)) cut();
  return [first, ...rest].flatMap(list);
}

function resultOf(status: string, conclusion: string | null): Check["result"] {
  if (status !== "completed") return "running";
  switch (conclusion) {
    case "success":
      return "passed";
    case "neutral":
    case "skipped":
      return "skipped";
    case "action_required":
      return "waiting";
    case "cancelled":
    case "stale":
      return "cancelled";
    default:
      return "failed";
  }
}

function checkOf(
  c: { name: string; status: string; conclusion: string | null },
  workflow: string,
  url: string,
): Check {
  return {
    name: cleanText(c.name),
    workflow: cleanText(workflow),
    status: c.status,
    conclusion: c.conclusion ?? "",
    result: resultOf(c.status, c.conclusion),
    url,
  };
}

/** A whole run as one check. */
export function runAsCheck(run: Run, jobs: Found["jobs"]): Found {
  const name = run.name ?? "a workflow";
  return {
    check: checkOf({ ...run, name }, name, run.html_url),
    run,
    jobs,
  };
}

/**
 * A workflow's latest run on a branch: not a pull request's, nor a fork's.
 * "unclear" when those fill all that was read.
 */
async function latestRun(
  get: Get,
  repo: string,
  workflowId: number,
  branch: string,
  query = "",
): Promise<Run | "none" | "unclear"> {
  for (const size of [30, PAGE]) {
    const page = await read<{ workflow_runs: Run[] }>(
      get,
      `repos/${repo}/actions/workflows/${workflowId}/runs?branch=${
        encodeURIComponent(branch)
      }${query}&per_page=${size}`,
    );
    const runs = page?.workflow_runs ?? [];
    const own = runs.find((run) =>
      !/^pull_request(?:_target)?$/.test(run.event) &&
      run.head_repository?.full_name.toLowerCase() === repo.toLowerCase()
    );
    if (own) return own;
    if (runs.length < size) return "none";
  }
  return "unclear";
}

/** Runs with the same key replace one another. */
export function runKey(run: Run): string {
  return `${run.workflow_id} ${run.event} ${run.head_branch}`;
}

/** Whether `run` was created after `other`. */
export function isNewer(run: Run, other: Run): boolean {
  return run.created_at > other.created_at ||
    run.created_at === other.created_at && run.id > other.id;
}

/**
 * The newest run of each workflow, event and branch. GitHub keeps the checks of
 * a run that a newer one replaced, and those say nothing about now.
 */
function newest(runs: Run[]): Set<number> {
  const latest = new Map<string, Run>();
  for (const run of runs) {
    const key = runKey(run);
    const other = latest.get(key);
    if (!other || isNewer(run, other)) latest.set(key, run);
  }
  return new Set([...latest.values()].map((r) => r.id));
}

/**
 * The checks of a commit. `found` leaves out those of replaced runs, which
 * `replaced` has.
 */
export async function commitChecks(
  get: Get,
  repo: string,
  sha: string,
): Promise<{ found: Found[]; unread: string[]; replaced: Replaced[] }> {
  const unread: string[] = [];
  const CHECKS = "its checks";
  const orNamed = <T>(path: string, key: string, name: string) =>
    orLate(
      readAll<T>(get, path, key, () => unread.push(name)),
      (): T[] => {
        unread.push(name);
        return [];
      },
    );
  const [checkRuns, statuses, runs] = await Promise.all([
    orNamed<CheckRun>(
      `repos/${repo}/commits/${sha}/check-runs`,
      "check_runs",
      CHECKS,
    ),
    orNamed<Status>(
      `repos/${repo}/commits/${sha}/status`,
      "statuses",
      "its older-style statuses",
    ),
    orNamed<Run>(
      `repos/${repo}/actions/runs?head_sha=${sha}`,
      "workflow_runs",
      "its workflow runs",
    ),
  ]);
  const current = newest(runs);
  const byId = new Map(runs.map((r) => [r.id, r]));
  const seen = new Set<number>();
  const found: Found[] = [];
  const replaced = new Map<number, Replaced>(
    runs.filter((r) => !current.has(r.id)).map((
      r,
    ) => [r.id, { run: r, checks: [] }]),
  );
  for (const c of checkRuns) {
    const link = c.app?.slug === "github-actions"
      ? /\/actions\/runs\/(\d+)\/job\/(\d+)/.exec(c.details_url ?? "")
      : null;
    const run = link ? byId.get(Number(link[1])) : undefined;
    if (run) seen.add(run.id);
    (replaced.get(run?.id ?? -1)?.checks ?? found).push({
      check: checkOf(c, run?.name ?? "", c.details_url ?? ""),
      run,
      startedAt: c.started_at,
      jobId: link ? Number(link[2]) : undefined,
    });
  }
  for (const s of statuses) {
    const pending = s.state === "pending";
    found.push({
      check: checkOf(
        {
          name: s.context,
          status: pending ? "in_progress" : "completed",
          conclusion: pending
            ? null
            : s.state === "success"
            ? "success"
            : "failure",
        },
        "",
        s.target_url ?? "",
      ),
    });
  }
  for (const run of runs) {
    if (current.has(run.id) && !seen.has(run.id)) {
      found.push(
        runAsCheck(run, unread.includes(CHECKS) ? "not read" : "none"),
      );
    }
  }
  return { found, unread, replaced: [...replaced.values()] };
}

function jobsOf(
  get: Get,
  repo: string,
  run: number,
  cut?: () => void,
): Promise<Job[]> {
  return readAll(get, `repos/${repo}/actions/runs/${run}/jobs`, "jobs", cut);
}

/** The step that failed; for a job stopped at its limit, the one it was in. */
function failedStep(job: Job | undefined): Step | undefined {
  const steps = job?.steps ?? [];
  return steps.find((s) =>
    resultOf("completed", s.conclusion) === "failed" && s.conclusion
  ) ??
    steps.find((s) => s.conclusion === "cancelled" || s.conclusion === null);
}

/** GitHub hadn't answered when the time was over. */
class Late extends Error {
  constructor() {
    super("GitHub did not answer in time. Try again.");
  }
}

/**
 * The same reader for one question: it asks for a page once, and gives up on
 * what isn't back when the time is over. What is still under way then stops.
 */
export function until(github: Get, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = new AbortController();
  const over = new Promise<never>((_, giveUp) => {
    timer = setTimeout(() => {
      giveUp(new Late());
      stop.abort();
    }, ms);
  });
  over.catch(() => {});
  const within = <T>(work: Promise<T>): Promise<T> => {
    // What fails after it was given up is nobody's to catch.
    work.catch(() => {});
    return Promise.race([work, over]);
  };
  const again: Get = (path) => within(github(path, stop.signal));
  const asked = new Map<string, Promise<Reply>>();
  const get: Get = (path) => {
    const answer = asked.get(path) ?? again(path);
    asked.set(path, answer);
    return answer;
  };
  return {
    get,
    /** Asks for a page anew. */
    again,
    within,
    /** Tells when the time is over, or the answer is there. */
    signal: stop.signal,
    clear: () => {
      clearTimeout(timer);
      stop.abort();
    },
  };
}

/** What `work` gives, or `instead` when it isn't back in time. */
async function orLate<T, L>(work: Promise<T>, instead: () => L) {
  try {
    return await work;
  } catch (error) {
    if (error instanceof Late) return instead();
    throw error;
  }
}

/** In words, whether the default branch's latest run failed the same job. */
async function onDefaultBranch(
  get: Get,
  repo: string,
  branch: string,
  workflowId: number,
  job: string,
  step: string,
): Promise<string> {
  try {
    const run = await latestRun(
      get,
      repo,
      workflowId,
      branch,
      "&status=completed",
    );
    if (run === "unclear") {
      return `${branch}'s own runs could not be told from pull requests'.`;
    }
    if (run === "none") {
      return `${branch} has no finished run of this workflow.`;
    }
    const latest = `${branch}'s latest run (${run.created_at.slice(0, 10)})`;
    const jobs = await jobsOf(get, repo, run.id);
    if (jobs.length === 0) return `${latest} never started.`;
    const same = jobs.find((j) => cleanText(j.name) === job);
    if (!same) return `${latest} has no job of that name.`;
    switch (resultOf(same.status, same.conclusion)) {
      case "failed": {
        const there = cleanText(failedStep(same)?.name ?? "");
        return there === step
          ? `${latest} failed the same job at the same step.`
          : `${latest} failed the same job, at another step: "${there}".`;
      }
      case "passed":
        return `${latest} passed the same job.`;
      case "skipped":
        return `${latest} skipped the same job.`;
      default:
        return `${latest} was cancelled before it finished the same job.`;
    }
  } catch (error) {
    return error instanceof Late
      ? `${branch}'s runs were not read in time.`
      : `${branch}'s runs could not be read.`;
  }
}

type FailedJob = Extract<Item, { kind: "failedJob" }>;

function named(check: Check): string {
  return check.workflow && check.workflow !== check.name
    ? `${check.name} (${check.workflow})`
    : check.name;
}

const NO_LOG: Record<Exclude<FailedJob["log"], "read">, string> = {
  gone: "GitHub no longer keeps its log.",
  unreadable: "Its log could not be read.",
  late: "Its log was not read in time.",
};

async function explainJob(
  get: Get,
  repo: string,
  found: Found,
  defaultBranch: string | null,
): Promise<FailedJob> {
  const { check, run } = found;
  const failed = failedStep(found.job);
  const step = cleanText(failed?.name ?? "");
  const main = defaultBranch === null || !run
    ? Promise.resolve("")
    : onDefaultBranch(
      get,
      repo,
      defaultBranch,
      run.workflow_id,
      check.name,
      step,
    );
  const reading: Promise<Reply | null> = get(
    `repos/${repo}/actions/jobs/${found.jobId}/logs`,
  ).catch((error): Reply | null =>
    error instanceof Late
      ? null
      : { ok: false, status: 0, message: String(error) }
  );
  const [reply, said] = await Promise.all([reading, main]);

  let log: FailedJob["log"] = "read";
  let command: string[] = [];
  let unsure = false;
  let kept: { lines: string[]; leftOut: number } = { lines: [], leftOut: 0 };
  if (reply === null) log = "late";
  else if (!reply.ok) {
    log = reply.status === 404 || reply.status === 410 ? "gone" : "unreadable";
  } else {
    const cut = stepOutput(readLog(reply.text), {
      startedAt: failed?.started_at ?? null,
      completedAt: failed?.completed_at ?? null,
    }, failed?.name);
    command = cut.command;
    unsure = cut.unsure;
    kept = errorLines(cut.output);
  }
  const cause = likelyCause({
    timedOut: check.conclusion === "timed_out",
    lines: kept.lines,
    step,
    command,
  });
  const words = [
    `${named(check)} failed${
      step ? ` at step "${step}"` : ""
    }. Likely cause: ${cause}.`,
    ...kept.lines.map((l) => `    ${l}`),
  ];
  if (unsure) {
    words.push(
      "  More than one command failed here: these lines may be from the other.",
    );
  }
  if (kept.leftOut > 0) {
    words.push(`    (${kept.leftOut} more error lines left out of the middle)`);
  }
  if (log !== "read") words.push(`  ${NO_LOG[log]}`);
  else if (kept.lines.length === 0) words.push("  Its log says nothing more.");
  if (said) words.push(`  ${said}`);
  return {
    kind: "failedJob",
    name: check.name,
    workflow: check.workflow,
    url: check.url,
    step,
    cause,
    lines: kept.lines,
    linesLeftOut: kept.leftOut,
    log,
    defaultBranch: said,
    text: words.join("\n"),
  };
}

/** Fills in the jobs of failed checks that don't have theirs yet. */
async function withJobs(get: Get, repo: string, failed: Found[]) {
  const runs = new Map<number, Promise<Job[]>>();
  await Promise.all(failed.map(async (f) => {
    if (f.job || !f.run) return;
    const id = f.run.id;
    if (!runs.has(id)) runs.set(id, jobsOf(get, repo, id));
    const list = await orLate(runs.get(id)!, () => []);
    f.job = list.find((j) => j.id === f.jobId);
  }));
}

/** The first words about the checks, and an item for each thing to know. */
async function explainChecks(
  get: Get,
  repo: string,
  found: Found[],
  unread: string[],
  defaultBranch: string | null,
): Promise<{ summary: string; items: Item[] }> {
  const ofBranch = defaultBranch === null;
  const having = (result: Check["result"]) =>
    found.filter((f) => f.check.result === result);
  const failed = having("failed");
  const jobs = failed.filter((f) => f.jobId !== undefined);
  await withJobs(get, repo, jobs);
  const items: Item[] = await Promise.all(
    jobs.map((f) => explainJob(get, repo, f, defaultBranch)),
  );
  for (const f of failed) {
    if (f.jobId !== undefined) continue;
    items.push({
      kind: "failedCheck",
      name: f.check.name,
      url: f.check.url,
      text: f.jobs === "not read"
        ? `${f.check.name} failed. Its jobs were not read. ${f.check.url}`
        : f.jobs === "none"
        ? `${f.check.name} never started: GitHub ran no job for this workflow. ${f.check.url}`
        : `${f.check.name} failed. It isn't a GitHub Actions job, so there is no log to read. ${f.check.url}`
          .trim(),
    });
  }
  const others: Array<[Check["result"], string]> = [
    ["running", "Still running"],
    ["waiting", "Waiting for someone"],
    ["cancelled", "Cancelled"],
  ];
  for (const [result, words] of others) {
    const list = having(result).map((f) => f.check);
    if (list.length === 0) continue;
    const names = list.map((c) =>
      c.name +
      (result === "running" && c.status !== "in_progress"
        ? " (not started yet)"
        : "")
    );
    items.push({
      kind: "others",
      result,
      names: list.map((c) => c.name),
      text: `${words}: ${names.join(", ")}`,
    });
  }
  if (unread.length > 0) {
    items.push({
      kind: "unread",
      names: unread,
      text: `Not fully read: ${
        unread.join(", ")
      }. There may be more to know: ask again, or look on GitHub.`,
    });
  }
  const skipped = having("skipped").length;
  const passed = having("passed").length;
  let summary: string;
  if (failed.length > 0) {
    const workflows = (list: Found[]) =>
      new Set(list.map((f) => f.run?.id)).size;
    summary = ofBranch
      ? `${workflows(failed)} of ${workflows(found)} workflows failed.`
      : `${failed.length} of ${found.length} checks failed.`;
  } else if (found.length === 0) {
    summary = unread.length > 0 ? "" : "No checks have run on it.";
  } else if (items.length > 0) {
    summary =
      `No check has failed so far; ${passed} of ${found.length} passed.`;
  } else if (passed === 0) {
    summary = "Every check was skipped.";
  } else {
    summary = "Every check passed." +
      (skipped > 0 ? ` (${skipped} skipped)` : "");
  }
  return { summary, items };
}

/** In words, whether an open pull request can merge. */
export function mergeWords(pull: Pull): string {
  const base = cleanText(pull.base.ref);
  if (pull.mergeable === null) {
    return "GitHub hasn't worked out yet whether it can merge";
  }
  if (!pull.mergeable) return `has conflicts with ${base}`;
  switch (pull.mergeable_state) {
    case "blocked":
      return "no conflicts, but merging is blocked until its required checks and reviews are in";
    case "behind":
      return `no conflicts, but it is behind ${base}`;
    case "unstable":
      return "can merge, though not every check passed";
    case "draft":
      return "no conflicts, but it is a draft";
    default:
      return "can merge";
  }
}

/** Asks again while GitHub is still working out whether it can merge. */
export async function settled(
  get: Get,
  path: string,
  pull: Pull,
  clock: Clock,
): Promise<Pull> {
  let now = pull;
  for (let i = 0; i < RETRIES; i++) {
    if (now.state !== "open" || now.mergeable !== null) break;
    await clock.wait(1_000);
    now = await read<Pull>(get, path) ?? now;
  }
  return now;
}

/** The answer when the repository isn't there. */
export const noRepo = (repo: string): Item[] => [{
  kind: "notFound",
  repo,
  text: `${repo} was not found, or gh's account can't see it.`,
}];

/** Everything about one pull request. */
export async function explainPullRequest(
  github: Get,
  name: string,
  number: number,
  clock: Clock = CLOCK,
): Promise<Item[]> {
  const asked = repoName(name);
  if (!Number.isInteger(number) || number < 1) {
    throw new Error(`${number} is not a pull request's number`);
  }
  const path = `repos/${asked}/pulls/${number}`;
  const time = until(github, clock.limitMs);
  const get = time.get;
  try {
    const first = await read<Pull>(get, path);
    if (!first) {
      if (!await read(get, `repos/${asked}`)) return noRepo(asked);
      return [{
        kind: "notFound",
        repo: asked,
        text: `Pull request ${number} was not found in ${asked}.`,
      }];
    }
    // GitHub answers for a renamed repository's old name too.
    const repo = first.base.repo.full_name ?? asked;
    const [pull, { found, summary, items }] = await Promise.all([
      orLate(
        time.within(settled(time.again, path, first, clock)),
        () => first,
      ),
      commitChecks(get, repo, first.head.sha).then(async (
        { found, unread },
      ) => ({
        found,
        ...await explainChecks(
          get,
          repo,
          found,
          unread,
          first.base.repo.default_branch,
        ),
      })),
    ]);
    const state = pull.merged
      ? "merged"
      : pull.state === "open"
      ? "open"
      : "closed";
    const isOpen = state === "open";
    return [
      {
        kind: "pullRequest",
        repo,
        number,
        state,
        draft: pull.draft,
        mergeable: !isOpen
          ? "not asked"
          : pull.mergeable === null
          ? "unknown"
          : pull.mergeable
          ? "yes"
          : "no",
        mergeState: isOpen ? pull.mergeable_state : "",
        headSha: first.head.sha,
        url: pull.html_url,
        checks: found.map((f) => f.check),
        text: `PR ${number} in ${repo}: ${state}${
          isOpen ? `${pull.draft ? " draft" : ""}, ${mergeWords(pull)}` : ""
        }. Head ${first.head.sha.slice(0, 7)}.\n${summary}`.trim(),
      },
      ...items,
    ];
  } finally {
    time.clear();
  }
}

/** Everything about the latest runs on a repository's default branch. */
export async function explainBranch(
  github: Get,
  name: string,
  clock: Clock = CLOCK,
): Promise<Item[]> {
  const asked = repoName(name);
  const time = until(github, clock.limitMs);
  const get = time.get;
  try {
    const about = await read<
      { default_branch: string; html_url: string; full_name?: string }
    >(get, `repos/${asked}`);
    if (!about) return noRepo(asked);
    // GitHub answers for a renamed repository's old name too.
    const repo = about.full_name ?? asked;
    const branch = about.default_branch;
    const unread: string[] = [];
    const workflows = await readAll<
      { id: number; name: string; state: string }
    >(
      get,
      `repos/${repo}/actions/workflows`,
      "workflows",
      () => unread.push("its workflows"),
    );
    const latest = (await Promise.all(
      workflows.filter((w) => w.state === "active").map(async (w) => {
        const run = await orLate(
          latestRun(get, repo, w.id, branch),
          () => "unclear" as const,
        );
        if (run === "unclear") unread.push(cleanText(w.name));
        return typeof run === "string" ? undefined : { ...run, name: w.name };
      }),
    )).filter((r) => r !== undefined);
    const found = (await Promise.all(latest.map(async (run) => {
      // Nothing in it needs explaining, and a big repository has many.
      if (resultOf(run.status, run.conclusion) === "passed") {
        return [runAsCheck(run, "not read")];
      }
      const missed = () => {
        unread.push(cleanText(run.name));
      };
      const jobs = await orLate(
        jobsOf(get, repo, run.id, missed),
        () => "late" as const,
      );
      if (jobs === "late") {
        missed();
        return [runAsCheck(run, "not read")];
      }
      if (jobs.length === 0) return [runAsCheck(run, "none")];
      return jobs.map((job): Found => ({
        check: checkOf(job, run.name, job.html_url),
        run,
        jobId: job.id,
        job,
      }));
    }))).flat();
    const { summary, items } = await explainChecks(
      get,
      repo,
      found,
      unread,
      null,
    );
    const shown = cleanText(branch);
    return [
      {
        kind: "branch",
        repo,
        branch,
        url: about.html_url,
        runs: latest.map((r) => ({
          workflow: r.name,
          commit: r.head_sha,
          createdAt: r.created_at,
          url: r.html_url,
        })),
        checks: found.map((f) => f.check),
        text: latest.length === 0 && unread.length > 0
          ? `${shown} of ${repo}.`
          : latest.length === 0
          ? `${shown} of ${repo}: No workflow has run on ${shown} yet.`
          : `${shown} of ${repo}, the latest run of each workflow (${
            latest.map((r) =>
              `${cleanText(r.name)} ${r.created_at.slice(0, 10)} at ${
                r.head_sha.slice(0, 7)
              }`
            ).join(", ")
          }).\n${summary}`.trim(),
      },
      ...items,
    ];
  } finally {
    time.clear();
  }
}
