/**
 * Tests for choosing a likely cause.
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { type Cause, likelyCause } from "./cause.ts";

const FROM_LINES: Array<[Cause, string]> = [
  ["format", "error: Found 1 not formatted file in 143 files"],
  ["format", "would reformat src/app.py"],
  ["format", "[warn] Code style issues found in 2 files. Run Prettier"],
  ["type check", "TS2322 [ERROR]: Type 'string' is not assignable"],
  ["type check", "a.ts(1,2): error TS2322: Type 'string' is not assignable"],
  ["type check", "src/a.py:3: error: Incompatible types  [assignment]"],
  ["type check", "error: Type checking failed."],
  ["test", "FAILED | 12 passed | 1 failed (3s)"],
  ["test", "FAILED tests/test_a.py::test_b - assert 1 == 2"],
  ["test", "--- FAIL: TestThing (0.00s)"],
  ["test", "Tests:       1 failed, 12 passed, 13 total"],
  ["test", "AssertionError: Values are not equal."],
  ["dependency or audit", "| https://osv.dev/GHSA-aaaa-bbbb-cccc | 8.2 |"],
  ["dependency or audit", "CVE-2026-12345 in left-pad"],
  ["dependency or audit", "npm ERR! code ERESOLVE"],
  ["dependency or audit", "3 high severity vulnerabilities"],
  ["dependency or audit", "error: The lockfile is out of date."],
  ["permission or secret", "Error: Resource not accessible by integration"],
  ["permission or secret", "fatal: could not read Username for 'https://x'"],
  ["permission or secret", "HTTP 403: Must have admin rights"],
  ["permission or secret", "Error: Input required and not supplied: token"],
  [
    "permission or secret",
    `"error": "swamp requires an account to run. In CI, set SWAMP_API_KEY and SWAMP_SIGNIN_TOKEN."`,
  ],
  ["permission or secret", "Permission denied (publickey)."],
  [
    "permission or secret",
    "ERROR: set the SWAMP_API_KEY and SWAMP_SIGNIN_TOKEN repository secrets",
  ],
  ["permission or secret", "Error: Your credentials have been revoked."],
  ["lint", "Found 3 problems"],
  ["lint", "✖ 3 problems (3 errors, 0 warnings)"],
  [
    "lint",
    `"error": "Extension quality failed: 1 check(s) would block a push (fmt-lint)."`,
  ],
  ["timeout", "The action 'Test' has timed out after 5 minutes."],
  [
    "timeout",
    "The job running on runner X has exceeded the maximum execution time of 360 minutes.",
  ],
  ["other", "error: something else"],
  ["other", "make: *** [Makefile:3: build] Error 2"],
];

Deno.test("cause: read from the error lines", () => {
  for (const [cause, line] of FROM_LINES) {
    assertEquals(
      likelyCause({ timedOut: false, lines: [line], step: "x", command: [] }),
      cause,
      line,
    );
  }
});

const FROM_STEP: Array<[Cause, string, string]> = [
  ["format", "Format", ""],
  ["format", "Run it", "deno fmt --check"],
  ["lint", "Lint", ""],
  ["lint", "Run ruff check src/", "ruff check src/"],
  ["type check", "Typecheck", ""],
  ["type check", "Run it", "npx tsc --noEmit"],
  ["test", "Unit tests", ""],
  ["test", "Run it", "poetry run pytest"],
  ["dependency or audit", "Scan dependencies for CVEs", ""],
  ["dependency or audit", "Run it", "npm ci"],
  ["permission or secret", "Check credentials are configured", "./check"],
  ["other", "Deploy", "./deploy"],
  ["other", "Fetch the latest build", "./get"],
];

Deno.test("cause: else read from the step's name or command", () => {
  for (const [cause, step, command] of FROM_STEP) {
    assertEquals(
      likelyCause({
        timedOut: false,
        lines: ["error: it broke"],
        step,
        command: [command],
      }),
      cause,
      `${step} / ${command}`,
    );
  }
});

Deno.test("cause: a job GitHub stopped at its limit is a timeout whatever it printed", () => {
  assertEquals(
    likelyCause({
      timedOut: true,
      lines: ["FAILED | 1 failed"],
      step: "Test",
      command: [],
    }),
    "timeout",
  );
});

Deno.test("cause: a type error found while testing is a type check", () => {
  assertEquals(
    likelyCause({
      timedOut: false,
      lines: [
        "TS2304 [ERROR]: Cannot find name 'x'.",
        "error: Type checking failed.",
      ],
      step: "Test",
      command: ["deno test"],
    }),
    "type check",
  );
});

Deno.test("cause: a failing test about permissions is a test", () => {
  assertEquals(
    likelyCause({
      timedOut: false,
      lines: [
        "refuses a bad token ... FAILED (3ms)",
        "error: AssertionError: expected 403 Forbidden",
        "FAILED | 3 passed | 1 failed (1s)",
      ],
      step: "Test",
      command: ["deno test"],
    }),
    "test",
  );
});
