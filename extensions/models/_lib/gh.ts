/**
 * The one way this extension reaches GitHub: `gh api --method GET`, and one
 * fixed query for a pull request's review decision. Nothing here can send
 * anything but a read.
 *
 * @module
 */
import { z } from "npm:zod@4";

/** What GitHub answered. */
export type Reply =
  | { ok: true; text: string }
  /** `status` is GitHub's HTTP status, here always one a caller can explain. */
  | { ok: false; status: number; message: string };

/** Reads one path of GitHub's REST API, until `signal` says to stop. */
export type Get = (path: string, signal?: AbortSignal) => Promise<Reply>;

/** How gh ended. */
export interface Ended {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** Runs gh with these arguments, and ends it when `signal` says to stop. */
export type Runner = (args: string[], signal?: AbortSignal) => Promise<Ended>;

/** How long one call may take. */
const LIMIT_MS = 8_000;
/** How many calls run at once. */
const AT_ONCE = 8;
/** How much of an answer is kept: a longer log keeps its end. */
const KEEP = 32 * 1024 * 1024;

async function readEnd(stream: ReadableStream<Uint8Array>): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of stream) {
    chunks.push(chunk);
    size += chunk.length;
    while (size - chunks[0].length >= KEEP) size -= chunks.shift()!.length;
  }
  return await new Blob(chunks as BlobPart[]).text();
}

function startGh(args: string[]): Deno.ChildProcess {
  try {
    // swamp-quality-ignore deno-command: reading GitHub with the user's own gh login is what this extension does; arguments are a list, never a shell line
    return new Deno.Command("gh", {
      args,
      env: {
        GH_PROMPT_DISABLED: "1",
        GH_NO_UPDATE_NOTIFIER: "1",
        GH_PAGER: "cat",
        NO_COLOR: "1",
      },
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
    }).spawn();
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      throw new Error(
        "gh, GitHub's command line tool, was not found on PATH. Install it and sign in with: gh auth login",
      );
    }
    throw error;
  }
}

/** Runs the real gh, without a shell, and stops it at the time limit. */
export async function runGh(
  args: string[],
  signal?: AbortSignal,
  start: (args: string[]) => Deno.ChildProcess = startGh,
): Promise<Ended> {
  const child = start(args);
  let timedOut = false;
  const stop = () => {
    try {
      child.kill("SIGKILL");
    } catch {
      // It has just ended by itself.
    }
  };
  const timer = setTimeout(() => {
    timedOut = true;
    stop();
  }, LIMIT_MS);
  signal?.addEventListener("abort", stop);
  if (signal?.aborted) stop();
  try {
    const [{ code }, stdout, stderr] = await Promise.all([
      child.status,
      readEnd(child.stdout),
      readEnd(child.stderr),
    ]);
    return { code, stdout, stderr, timedOut };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", stop);
  }
}

/** Lets `limit` calls run at once and queues the rest. */
function taking(limit: number) {
  let free = limit;
  const waiting: Array<() => void> = [];
  return async <T>(body: () => Promise<T>): Promise<T> => {
    if (free > 0) free--;
    else await new Promise<void>((go) => waiting.push(go));
    try {
      return await body();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else free++;
    }
  };
}

const RAW = "--allow-escape-sequences";

/** Makes the reader. Tests give a stand-in for gh. */
export function reader(run: Runner = runGh): Get {
  const inTurn = taking(AT_ONCE);
  // Newer versions of gh print a log with colour codes only when told to;
  // older ones don't know the flag.
  let knowsRaw = true;
  return (path, signal) =>
    inTurn(async () => {
      signal?.throwIfAborted();
      if (!/^repos\/[\w.-]+\/[\w.-]+(?:[/?]|$)/.test(path)) {
        throw new Error(`Not a path of a GitHub repository: ${path}`);
      }
      const read = ["api", "--method", "GET", path];
      const isLog = path.endsWith("/logs");
      let ended = await run(
        isLog && knowsRaw ? [...read, RAW] : read,
        signal,
      );
      signal?.throwIfAborted();
      if (isLog && knowsRaw && /unknown flag/i.test(ended.stderr)) {
        knowsRaw = false;
        ended = await run(read, signal);
        signal?.throwIfAborted();
      }
      return explain(ended, path);
    });
}

function explain(ended: Ended, path: string): Reply {
  if (ended.timedOut) {
    throw new Error(
      `GitHub did not answer within ${LIMIT_MS / 1000} seconds (${path})`,
    );
  }
  if (ended.code === 0) return { ok: true, text: ended.stdout };
  const said = ended.stderr.trim();
  const status = Number(/\(HTTP (\d{3})\)/.exec(said)?.[1] ?? 0);
  if (ended.code === 4 || status === 401) {
    throw new Error(
      "gh is not signed in to GitHub. Sign in with: gh auth login",
    );
  }
  if (/rate limit/i.test(said) || status === 429) {
    throw new Error(
      "GitHub's rate limit for gh's account is used up. Try again later.",
    );
  }
  if (status === 0) {
    throw new Error(
      `gh could not read GitHub: ${said.split("\n")[0] || "it gave no reason"}`,
    );
  }
  return { ok: false, status, message: said.split("\n")[0] };
}

/** What a pull request's reviewers have said. */
export interface Reviews {
  /** GitHub's own decision; null where it gives none. */
  decision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  /** Each reviewer's latest approval, change request or dismissal: 100 at most. */
  states: string[];
  /** Whether there are more reviewers than those. */
  more: boolean;
}

/** Reads the reviews of one pull request, until `signal` says to stop. */
export type GetReviews = (
  repo: string,
  number: number,
  signal?: AbortSignal,
) => Promise<Reviews>;

/**
 * The one question GitHub's REST API has no answer to. GitHub takes it only as
 * a POST, but a GraphQL query can only read.
 */
const REVIEWS =
  "query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){reviewDecision latestOpinionatedReviews(first:100){nodes{state}pageInfo{hasNextPage}}}}}";

const ReviewsReply = z.object({
  data: z.object({
    repository: z.object({
      pullRequest: z.object({
        reviewDecision: z.enum([
          "APPROVED",
          "CHANGES_REQUESTED",
          "REVIEW_REQUIRED",
        ]).nullable(),
        latestOpinionatedReviews: z.object({
          nodes: z.array(z.object({ state: z.string() })),
          pageInfo: z.object({ hasNextPage: z.boolean() }),
        }),
      }),
    }),
  }),
});

/** Makes the reader of reviews. Tests give a stand-in for gh. */
export function reviewReader(run: Runner = runGh): GetReviews {
  return async (repo, number, signal) => {
    signal?.throwIfAborted();
    const [, owner, name] = /^(\w[\w.-]*)\/([\w.-]+)$/.exec(repo) ?? [];
    if (!name || !Number.isInteger(number) || number < 1) {
      throw new Error("Not a pull request of a GitHub repository");
    }
    // -f sends plain text. -F would turn a name such as 123 into a number.
    const ended = await run([
      "api",
      "graphql",
      "-f",
      `query=${REVIEWS}`,
      "-f",
      `owner=${owner}`,
      "-f",
      `name=${name}`,
      "-F",
      `number=${number}`,
    ], signal);
    signal?.throwIfAborted();
    const reply = explain(ended, "the reviews");
    if (!reply.ok) {
      throw new Error(`GitHub refused to answer (HTTP ${reply.status})`);
    }
    const { reviewDecision, latestOpinionatedReviews: latest } =
      ReviewsReply.parse(JSON.parse(reply.text)).data.repository.pullRequest;
    return {
      decision: reviewDecision,
      states: latest.nodes.map((review) => review.state),
      more: latest.pageInfo.hasNextPage,
    };
  };
}
