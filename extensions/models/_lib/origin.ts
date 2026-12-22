/**
 * Which GitHub repository the current folder belongs to, from its origin.
 *
 * An address can hold a login or a token, so nothing git prints leaves this
 * file: only owner/name does.
 *
 * @module
 */

/** How git ended. What it says on stderr is dropped. */
export interface GitEnded {
  code: number;
  stdout: string;
  timedOut: boolean;
}

/** Runs git with these arguments in the current folder. */
export type GitRunner = (args: string[]) => Promise<GitEnded>;

const LIMIT_MS = 2_000;
const NAME = String.raw`([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$`;
const ADDRESSES = [
  new RegExp(
    String.raw`^https:\/\/(?:[^/?#\\]*@)?github\.com(?::443)?\/${NAME}`,
    "i",
  ),
  new RegExp(
    String
      .raw`^ssh:\/\/(?:[^/?#\\]*@)?(?:github\.com(?::22)?|ssh\.github\.com:443)\/${NAME}`,
    "i",
  ),
  new RegExp(String.raw`^(?:[^/@:]+@)?github\.com:\/?${NAME}`, "i"),
];

/** owner/name for an address on github.com, null for any other. */
export function repoOf(address: string): string | null {
  for (const form of ADDRESSES) {
    const parts = form.exec(address)?.slice(1);
    if (!parts) continue;
    if (parts.some((p) => /^\.+$/.test(p) || p === ".git")) return null;
    return parts.join("/");
  }
  return null;
}

/** Runs the real git, without a shell, and stops it at the time limit. */
async function runGit(args: string[]): Promise<GitEnded> {
  const limit = AbortSignal.timeout(LIMIT_MS);
  try {
    // swamp-quality-ignore deno-command: asking git for origin is how the current folder's repository is found; arguments are a list, never a shell line
    const { code, stdout } = await new Deno.Command("git", {
      args,
      stdin: "null",
      stdout: "piped",
      stderr: "null",
      signal: limit,
    }).output();
    return {
      code,
      stdout: new TextDecoder().decode(stdout),
      timedOut: limit.aborted,
    };
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) {
      throw new Error("git was not found on PATH.");
    }
    throw new Error("git could not be run.");
  }
}

/** The current folder's repository, null when its origin isn't on GitHub. */
export async function folderRepo(
  git: GitRunner = runGit,
): Promise<string | null> {
  const ended = await git(["remote", "get-url", "origin"]);
  if (ended.timedOut) {
    throw new Error(
      `git did not answer within ${
        LIMIT_MS / 1000
      } seconds about this folder's origin.`,
    );
  }
  return ended.code === 0 ? repoOf(ended.stdout.trim()) : null;
}
