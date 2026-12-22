/**
 * Tests for reading a job's log: cut to one step, down to its error lines.
 * The logs are saved from real runs, shortened, with made-up names.
 *
 * @module
 */
import { assert, assertEquals } from "jsr:@std/assert@1.0.19";
import { errorLines, MAX_LINES, readLog, stepOutput } from "./log.ts";
import { HIDDEN } from "./mask.ts";

/** Puts a time on each line, a tenth of a second apart, as GitHub does. */
function stamped(start: string, lines: string[]): string {
  const from = Date.parse(start);
  return lines.map((l, i) =>
    `${new Date(from + i * 100).toISOString().replace("Z", "0000Z")} ${l}`
  ).join("\n") + "\n";
}

const FORMAT = "\ufeff" + stamped("2026-12-10T14:59:19.000Z", [
  "##[group]Run denoland/setup-deno@22d081f",
  "with:",
  "##[endgroup]",
  "Installation complete.",
  "##[group]Run deno fmt --check",
  "\x1b[36;1mdeno fmt --check\x1b[0m",
  "shell: /usr/bin/bash -e {0}",
  "##[endgroup]",
  "",
  "\x1b[1mfrom\x1b[0m /work/widgets/notes.json:",
  "82 | -}",
  "   | \\ No newline at end of file",
  "\x1b[0m\x1b[1m\x1b[31merror\x1b[0m: Found 1 not formatted file in 143 files",
  "##[error]Process completed with exit code 1.",
  "Post job cleanup.",
  "Caching is not enabled. Caching is skipped.",
]);

const step = (startedAt: string | null, completedAt: string | null) => ({
  startedAt,
  completedAt,
});

Deno.test("log: the failed step's command and output are cut out of the job's log", () => {
  const cut = stepOutput(
    readLog(FORMAT),
    step("2026-12-10T14:59:19Z", "2026-12-10T14:59:20Z"),
  );
  assertEquals(cut.command, ["deno fmt --check"]);
  assertEquals(cut.output, [
    "from /work/widgets/notes.json:",
    "82 | -}",
    "   | \\ No newline at end of file",
    "error: Found 1 not formatted file in 143 files",
    "##[error]Process completed with exit code 1.",
  ]);
  assertEquals(errorLines(cut.output), {
    lines: ["error: Found 1 not formatted file in 143 files"],
    leftOut: 0,
  });
});

Deno.test("log: an earlier step's errors stay out", () => {
  const log = stamped("2026-01-01T00:00:00.000Z", [
    "##[group]Run make lint || true",
    "make lint || true",
    "##[endgroup]",
    "error: from a step that was allowed to fail",
  ]) + stamped("2026-01-01T00:00:10.000Z", [
    "##[group]Run make test",
    "make test",
    "##[endgroup]",
    "error: from the step that failed",
    "##[error]Process completed with exit code 2.",
  ]) + stamped("2026-01-01T00:00:20.000Z", [
    "##[group]Run ./report",
    "##[endgroup]",
    "error: from a step that always runs",
    "##[error]Process completed with exit code 1.",
  ]);
  const cut = stepOutput(
    readLog(log),
    step("2026-01-01T00:00:10Z", "2026-01-01T00:00:10Z"),
  );
  assertEquals(errorLines(cut.output).lines, [
    "error: from the step that failed",
  ]);
});

Deno.test("log: several annotations of one step are all kept", () => {
  const log = stamped("2026-01-01T00:00:00.000Z", [
    "##[group]Run npx eslint .",
    "npx eslint .",
    "##[endgroup]",
    "##[error]a.ts(1,2): error TS2322: Type 'string' is not assignable",
    "some other output",
    "##[error]b.ts(3,4): error TS2304: Cannot find name 'x'",
    "##[error]Process completed with exit code 2.",
    "Post job cleanup.",
  ]);
  const cut = stepOutput(
    readLog(log),
    step("2026-01-01T00:00:00Z", "2026-01-01T00:00:01Z"),
  );
  assertEquals(errorLines(cut.output).lines, [
    "a.ts(1,2): error TS2322: Type 'string' is not assignable",
    "b.ts(3,4): error TS2304: Cannot find name 'x'",
  ]);
});

Deno.test("log: a step with no times uses the log's first error", () => {
  const cut = stepOutput(readLog(FORMAT), step(null, null));
  assertEquals(errorLines(cut.output).lines, [
    "error: Found 1 not formatted file in 143 files",
  ]);
});

Deno.test("log: an empty log gives nothing", () => {
  const cut = stepOutput(readLog(""), step(null, null));
  assertEquals(cut, { command: [], output: [], unsure: false });
  assertEquals(errorLines(cut.output), { lines: [], leftOut: 0 });
});

Deno.test("log: colour codes, links and other control characters go", () => {
  assertEquals(
    readLog(
      "2026-01-01T00:00:00.0000000Z \x1b[31merror\x1b[0m \x1b]8;;https://example.com\x07here\x1b]8;;\x07\x00\x9b1m!\r\n",
    ).map((l) => l.text),
    ["error here!"],
  );
});

Deno.test("log: of a line redrawn with carriage returns, the last drawing counts", () => {
  assertEquals(
    readLog("2026-01-01T00:00:00.0000000Z 10%\r50%\rerror: stopped\n").map((
      l,
    ) => l.text),
    ["error: stopped"],
  );
});

const ERRORS = [
  "error: Found 1 not formatted file in 143 files",
  "AssertionError: Values are not equal.",
  "TS2322 [ERROR]: Type 'string' is not assignable to type 'number'.",
  "npm ERR! code ERESOLVE",
  "FAILED tests/test_a.py::test_b - assert 1 == 2",
  "--- FAIL: TestThing (0.00s)",
  "FAILED | 12 passed | 1 failed (3s)",
  "✖ 3 problems (3 errors, 0 warnings)",
  "| https://osv.dev/GHSA-aaaa-bbbb-cccc | 8.2 | npm | left-pad | 1.0.0 |",
  "Total 1 package affected by 1 known vulnerability (0 Critical, 1 High)",
  "fatal: could not read Username for 'https://github.com'",
  "bash: line 1: osv-scanner: command not found",
  "panic: runtime error: index out of range",
  "2 failed, 0 errors",
  "java.lang.NullPointerException: name is null",
  "Error: failed to fetch remote image: service unavailable",
  "test/e2e/catch-error/catch-error.test.ts failed to pass",
  "Failures: 1, Errors: 0",
  "Tests run: 9, Failures: 0, Errors: 2, Skipped: 0",
  "Traceback (most recent call last):",
  "remote: Permission to example-owner/widgets.git denied to alex.",
  `  "error": "Extension quality failed: 1 check(s) would block a push (fmt-lint)."`,
];

const NOT_ERRORS = [
  "readiness: public when the required checks failed blocks ... ok (532µs)",
  "Download https://jsr.io/@std/assert/1.0.19/assertion_error.ts",
  "ok | 57 passed | 0 failed (3s)",
  "found 0 vulnerabilities",
  "0 errors, 0 warnings",
  "Tests run: 9, Failures: 0, Errors: 0, Skipped: 0",
  "tests/test_errors.py::test_error_message PASSED [ 10%]",
  "✓ reports an error when the file is missing (3 ms)",
  "Installation complete.",
  "test/e2e/catch-error/catch-error.test.ts",
  "Starting test/e2e/edge-runtime-module-errors/index.test.ts retry 0/2",
  "error-page.test.ts finished in 2.9s",
  "deno test --fail-fast",
  "[command]/usr/bin/git config --local --get-all error.path",
];

Deno.test("error lines: lines that say what went wrong are kept", () => {
  for (const line of ERRORS) {
    assertEquals(errorLines([line, "tail"]).lines, [line.trim()], line);
  }
});

Deno.test("error lines: passing tests, zero counts and downloads are not errors", () => {
  assertEquals(
    errorLines([...NOT_ERRORS, "error: the real one"]).lines,
    ["error: the real one"],
  );
});

Deno.test("error lines: with nothing but an exit code, the lines before it are given", () => {
  assertEquals(
    errorLines([
      "one",
      "two",
      "",
      "three",
      "four",
      "five",
      "six",
      "##[error]Process completed with exit code 1.",
    ]),
    { lines: ["two", "three", "four", "five", "six"], leftOut: 0 },
  );
  assertEquals(
    errorLines(["##[error]Process completed with exit code 1."]).lines,
    ["Process completed with exit code 1."],
  );
});

Deno.test("error lines: twenty at most, from the start and the end", () => {
  const many = Array.from({ length: 50 }, (_, i) => `error: number ${i}`);
  const { lines, leftOut } = errorLines(many);
  assertEquals(lines.length, MAX_LINES);
  assertEquals(lines[0], "error: number 0");
  assertEquals(lines[9], "error: number 9");
  assertEquals(lines[10], "error: number 40");
  assertEquals(lines[19], "error: number 49");
  assertEquals(leftOut, 30);
});

Deno.test("error lines: the same line again is given once", () => {
  assertEquals(errorLines(["error: x", "error: x", "error: y"]), {
    lines: ["error: x", "error: y"],
    leftOut: 0,
  });
});

Deno.test("error lines: a secret is hidden, also past the cut of a long line", () => {
  const token = "gh" + "p_" + "a1B2c3D4e5".repeat(4);
  assertEquals(errorLines([`error: ${token}`]).lines, [HIDDEN]);
  assertEquals(
    errorLines([`error: ${"x ".repeat(140)}${token}`]).lines,
    [HIDDEN],
  );
  const long = errorLines([`error: ${"x ".repeat(400)}`]).lines[0];
  assertEquals(long.length, 300);
  assertEquals(long.endsWith("…"), true);
});

const NEIGHBOURS = readLog(stamped("2026-12-10T14:59:19.000Z", [
  "##[group]Run ./allowed-to-fail",
  "./allowed-to-fail",
  "shell: /usr/bin/bash -e {0}",
  "##[endgroup]",
  "error: from the step before",
  "##[error]Process completed with exit code 1.",
  "##[group]Run ./the-real-one",
  "./the-real-one",
  "shell: /usr/bin/bash -e {0}",
  "##[endgroup]",
  "error: from the failed step",
  "##[error]Process completed with exit code 2.",
]));
const SAME_SECOND = step("2026-12-10T14:59:19Z", "2026-12-10T14:59:20Z");

Deno.test("log: of two steps that fail in one second, the one named is taken", () => {
  const cut = stepOutput(NEIGHBOURS, SAME_SECOND, "Run ./the-real-one");
  assertEquals(cut.command, ["./the-real-one"]);
  assertEquals(cut.output[0], "error: from the failed step");
  assertEquals(cut.unsure, false);
});

Deno.test("log: when the name can't tell them apart, it says it is unsure", () => {
  assertEquals(stepOutput(NEIGHBOURS, SAME_SECOND, "Check it").unsure, true);
  assertEquals(
    stepOutput(readLog(FORMAT), SAME_SECOND, "Format").unsure,
    false,
  );
});

Deno.test("log: the tail of the step before, without its Run line, is not taken", () => {
  const cut = stepOutput(
    readLog(stamped("2026-12-10T14:59:19.000Z", [
      "error: from the step before",
      "##[error]Process completed with exit code 1.",
      "##[group]Run ./the-real-one",
      "##[endgroup]",
      "error: from the failed step",
      "##[error]Process completed with exit code 2.",
    ])),
    SAME_SECOND,
    "Check it",
  );
  assertEquals(cut.output[0], "error: from the failed step");
  assertEquals(cut.unsure, false);
});

Deno.test("log: one very long line of unfinished links is quick", () => {
  const from = performance.now();
  readLog("\x1b]".repeat(200_000));
  assert(performance.now() - from < 1_000);
});
