/**
 * Chooses the likely cause of a failed step from fixed patterns.
 *
 * @module
 */

/** The causes there are. */
export const CAUSES = [
  "format",
  "lint",
  "type check",
  "test",
  "dependency or audit",
  "permission or secret",
  "timeout",
  "other",
] as const;
/** One of the causes. */
export type Cause = typeof CAUSES[number];

/**
 * What each cause's own error lines look like, the first match deciding. A
 * test run can print any of the later ones, and compiles before it tests.
 */
const LINES: Array<[Cause, RegExp]> = [
  [
    "timeout",
    /\bhas timed out after \d+ (?:minutes?|seconds?)|exceeded the maximum execution time/i,
  ],
  [
    "type check",
    /\bTS\d{4,5}\b|\btype checking failed\b|\berror: .*\[[a-z]+(?:-[a-z]+)*\]\s*$/i,
  ],
  [
    "format",
    /\bnot formatted files?\b|\bwould reformat\b|\bfiles? would be reformatted\b|\bcode style issues\b/i,
  ],
  [
    "test",
    /(?<!\b0 )\b(?:tests? )?failed\b.*\bpassed\b|\bpassed\b.*\b[1-9]\d* failed\b|^\s*FAILED\b|\.\.\. FAILED\b|^\s*--- FAIL:|\bAssertionError\b|^\s*FAIL\b|\b[1-9]\d* (?:tests? failed|failing)\b/,
  ],
  [
    "dependency or audit",
    /\bGHSA-|\bCVE-\d|\bvulnerabilit|\bERESOLVE\b|\bETARGET\b|\block ?file\b.*\b(?:out of date|out of sync|frozen|up to date)\b|\bintegrity check\w* failed\b|\bno matching (?:distribution|version)\b|\bcould not (?:resolve dependencies|find a version)\b/i,
  ],
  [
    "permission or secret",
    /\bresource not accessible\b|\bbad credentials\b|\bpermission\b.*\bdenied\b|\bpermission denied\b|\baccess denied\b|\bunauthori[sz]ed\b|\bforbidden\b|\b(?:HTTP|status|code)\W{0,3}(?:401|403)\b|\bcould not read (?:Username|Password)\b|\bauthentication (?:failed|required)\b/i,
  ],
  [
    "permission or secret",
    /\binput required and not supplied: \S*(?:token|key|secret|password)|\b[A-Z][A-Z0-9_]*(?:TOKEN|KEY|SECRET|PASSWORD)\b.*\b(?:not set|is empty|is required|missing)\b|\bset (?:the )?[A-Z][A-Z0-9_]*(?:TOKEN|KEY|SECRET|PASSWORD)\b|\bcredentials?\b.*\b(?:revoked|expired|invalid|missing|not configured)\b/i,
  ],
  [
    "lint",
    /\bfmt-lint\b|\bfound [1-9]\d* problems?\b|[✖✗✘] [1-9]\d* problems?\b|\b(?:eslint|ruff|clippy|shellcheck|golangci-lint)\b/i,
  ],
];

/** The same from the step's name and command, when its lines don't say. */
const STEP: Array<[Cause, RegExp]> = [
  ["format", /\bfmt\b|\bformat(?:ting)?\b|\bprettier\b|\bgofmt\b/i],
  [
    "type check",
    /\btype[- ]?check(?:ing)?\b|\btsc\b|\bmypy\b|\bpyright\b|\bdeno check\b/i,
  ],
  [
    "lint",
    /\blint(?:ing|er)?\b|\beslint\b|\bruff\b|\bclippy\b|\bshellcheck\b/i,
  ],
  [
    "dependency or audit",
    /\baudit\b|\bCVEs?\b|\bvulnerabilit|\bosv-scanner\b|\bdependenc(?:y|ies)\b|\b(?:npm|pnpm|yarn|poetry|pip|bundle) (?:ci|install)\b/i,
  ],
  ["permission or secret", /\bcredentials?\b|\bsecrets?\b|\blog ?in\b/i],
  ["test", /\btests?\b|\bpytest\b|\bvitest\b|\bjest\b/i],
];

/** What is known about a failed job. */
export interface Failure {
  /** Whether GitHub stopped it at its time limit. */
  timedOut: boolean;
  /** Its error lines. */
  lines: string[];
  /** The failed step's name. */
  step: string;
  /** The command the step ran. */
  command: string[];
}

/** The likely cause: a guess from patterns, "other" when none fits. */
export function likelyCause(failure: Failure): Cause {
  if (failure.timedOut) return "timeout";
  for (const [cause, pattern] of LINES) {
    if (failure.lines.some((l) => pattern.test(l))) return cause;
  }
  for (const text of [failure.step, failure.command.join("\n")]) {
    for (const [cause, pattern] of STEP) if (pattern.test(text)) return cause;
  }
  return "other";
}
