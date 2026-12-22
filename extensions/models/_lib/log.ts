/**
 * Reads a GitHub Actions job log: cuts it to one step and picks its error
 * lines.
 *
 * @module
 */
import { hideSecrets } from "./mask.ts";

/** One line of a log. */
export interface LogLine {
  /** When it was printed, in milliseconds; null when no line so far says. */
  at: number | null;
  /** The line without its time stamp, colours and control characters. */
  text: string;
}

/** When a step started and ended, as GitHub gives it: to the second. */
export interface StepTimes {
  startedAt: string | null;
  completedAt: string | null;
}

/** The most error lines given for one job. */
export const MAX_LINES = 20;
const MAX_LENGTH = 300;
const TAIL = 5;

const STAMP = /^\ufeff?(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z) ?/;
// deno-lint-ignore no-control-regex
const LINK = /\x1b\].*?(?:\x07|\x1b\\)/g;
// deno-lint-ignore no-control-regex
const COLOUR = /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/g;
const CONTROL =
  // deno-lint-ignore no-control-regex
  /\x1b.?|[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;

function clean(text: string): string {
  const bare = text.replace(LINK, "").replace(COLOUR, "").replace(/\r+$/, "");
  return bare.slice(bare.lastIndexOf("\r") + 1).replace(CONTROL, "");
}

/** A name or message from GitHub, on one line and without control characters. */
export function cleanText(text: string): string {
  return text.replace(LINK, "").replace(COLOUR, "").replace(/[\r\n\t]/g, " ")
    .replace(CONTROL, "").replace(/ {2,}/g, " ").trim();
}

/** Splits a log into lines, with each line's time. */
export function readLog(log: string): LogLine[] {
  let at: number | null = null;
  const lines = log.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines.map((line) => {
    const stamp = STAMP.exec(line);
    if (stamp) at = Date.parse(stamp[1]);
    return { at, text: clean(stamp ? line.slice(stamp[0].length) : line) };
  });
}

const ERROR_MARK = "##[error]";
const EXIT = /^##\[error\]Process completed with exit code \d+\.?$/;
const RUN = /^##\[group\]Run /;

/**
 * The command a failed step ran and what it printed, up to its last error.
 * Steps can share a second, so the step's times only narrow the log down; the
 * step itself runs from its "Run" group to its error.
 */
export function stepOutput(
  log: LogLine[],
  step: StepTimes,
): { command: string[]; output: string[] } {
  const from = step.startedAt ? Date.parse(step.startedAt) : -Infinity;
  // The end is cut to the second, so it takes in that whole second.
  const to = step.completedAt ? Date.parse(step.completedAt) + 1000 : Infinity;
  const within = log.filter((l) => l.at === null || l.at >= from && l.at < to)
    .map((l) => l.text);

  const first = within.findIndex((t) => t.startsWith(ERROR_MARK));
  let start = 0;
  let end = within.length;
  if (first >= 0) {
    for (let i = first; i >= 0; i--) {
      if (RUN.test(within[i])) {
        start = i;
        break;
      }
    }
    end = first + 1;
    for (let i = first; i < within.length; i++) {
      if (i > first && RUN.test(within[i])) break;
      if (within[i].startsWith(ERROR_MARK)) end = i + 1;
      if (EXIT.test(within[i])) break;
    }
  }
  let body = within.slice(start, end);
  let command: string[] = [];
  if (body.length > 0 && RUN.test(body[0])) {
    const close = body.indexOf("##[endgroup]");
    const echoed = body.slice(1, close < 0 ? 1 : close);
    const shell = echoed.findIndex((t) => t.startsWith("shell: "));
    command = shell < 0
      ? [body[0].replace(RUN, "")]
      : echoed.slice(0, shell).filter((t) => t.trim() !== "");
    body = body.slice(close < 0 ? 1 : close + 1);
  }
  return {
    command,
    output: body.filter((t) =>
      t.trim() !== "" && !/^##\[(?:group|endgroup|debug)\]/.test(t)
    ),
  };
}

/** Words that say something went wrong, but not inside a path or a flag. */
const SAYS_WRONG = new RegExp(
  [
    String.raw`(?<![\w/.-])[\w.$]*(?:error|exception)(?![\w/-]|\.\w)`,
    String
      .raw`(?<![\w/.-])(?:errors|ERR!|fail(?:ed|ure|ures|ing|s)?|fatal|panic|traceback|denied|unauthori[sz]ed|forbidden|cannot|exceeded)(?![\w/-]|\.\w)`,
    String
      .raw`\b(?:not found|could not|timed out|would reformat|issues found)\b`,
    String.raw`\bGHSA-|\bCVE-\d|\bvulnerabilit|\bTS\d{4,5}\b|[✖✗✘]`,
  ].join("|"),
  "i",
);
const PASSING =
  /\.\.\. (?:ok|ignored)\b|^\s*(?:ok\b|[✓✔]|PASS\b)|\bPASSED\b|^\s*(?:Download(?:ing|ed)?|Get:\d+|Check|\[command\])/;
const ZERO =
  /\b(?:0|no) (?:errors?|fail(?:ed|ures?|ing)?|(?:known )?vulnerabilit(?:y|ies)|issues found)\b|\b(?:errors?|fail(?:ed|ures?)): 0\b/gi;

function saysWrong(line: string): boolean {
  return !PASSING.test(line) && SAYS_WRONG.test(line.replace(ZERO, ""));
}

function cut(line: string): string {
  const text = line.trim();
  return text.length <= MAX_LENGTH ? text : text.slice(0, MAX_LENGTH - 1) + "…";
}

/**
 * The lines of a step's output that say what went wrong, with secrets hidden.
 * When none does, the last few lines before it stopped.
 */
export function errorLines(
  output: string[],
): { lines: string[]; leftOut: number } {
  const bare = output.map((l) => l.replace(ERROR_MARK, ""));
  // Hidden before a line is cut, so a cut can't leave part of a secret.
  const safe = hideSecrets(bare);
  const useful = safe.map((text, i) => ({ text, i }))
    .filter(({ i }) => !EXIT.test(output[i]) && bare[i].trim() !== "");
  let kept = useful.filter(({ i }) =>
    output[i].startsWith(ERROR_MARK) || saysWrong(bare[i])
  );
  if (kept.length === 0) kept = useful.slice(-TAIL);
  if (kept.length === 0) kept = safe.map((text, i) => ({ text, i })).slice(-1);
  const lines = [...new Set(kept.map(({ text }) => cut(text)))];
  if (lines.length <= MAX_LINES) return { lines, leftOut: 0 };
  const half = MAX_LINES / 2;
  return {
    lines: [...lines.slice(0, half), ...lines.slice(-half)],
    leftOut: lines.length - MAX_LINES,
  };
}
