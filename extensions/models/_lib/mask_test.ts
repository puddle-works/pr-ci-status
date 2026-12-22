/**
 * Tests for hiding lines that look like they hold a secret. Every value here
 * is made up, and joined from parts so that no scanner takes it for a real one.
 *
 * @module
 */
import { assert, assertEquals } from "jsr:@std/assert@1.0.19";
import { HIDDEN, hideSecrets } from "./mask.ts";

const fill = (n: number) => "a1B2c3D4e5".repeat(Math.ceil(n / 10)).slice(0, n);

const HOLDS_A_SECRET: Array<[string, string]> = [
  ["GitHub token", `error: bad token ${"gh" + "p_"}${fill(36)}`],
  ["GitHub app token", `fatal: ${"gh" + "s_"}${fill(36)} refused`],
  ["fine-grained token", `error ${"github" + "_pat_"}${fill(50)}`],
  ["AWS key id", `Error: key ${"AK" + "IA"}ABCDEFGHIJKLMNOP is not valid`],
  ["AWS temporary key id", `Error: ${"AS" + "IA"}ABCDEFGHIJKLMNOP expired`],
  ["Slack token", `failed: ${"xo" + "xb-"}123456789012-${fill(24)}`],
  [
    "Slack webhook",
    `failed: https://hooks.slack.com/${"serv" + "ices"}/T000/B000/${fill(24)}`,
  ],
  ["OpenAI-style key", `error: ${"s" + "k-"}proj-${fill(40)}`],
  ["npm token", `npm error ${"np" + "m_"}${fill(36)}`],
  ["GitLab token", `error: ${"gl" + "pat-"}${fill(20)}`],
  ["Google key", `error: ${"AI" + "za"}${fill(35)}`],
  [
    "JWT",
    `error: ${"ey" + "J"}${fill(20)}.${"ey" + "J"}${fill(30)}.${fill(43)}`,
  ],
  ["bearer value", `error: Authorization: Bearer ${fill(24)}`],
  ["basic value", `error: authorization: basic ${fill(24)}`],
  ["URL password", "fatal: https://alex:hunter2hunter@example.com/x failed"],
  ["URL token as user", `fatal: https://${fill(24)}@example.com/x failed`],
  ["database URL", "error: postgres://app:s3cretpw@db.example.com/app"],
  ["Authorization with a scheme", `Authorization: token ${fill(40)}`],
  ["Authorization, plain", `authorization: ${fill(24)}`],
  ["Authorization, letters only", "Authorization: token correcthorsebattery"],
  ["Authorization in JSON", `error {"Authorization": "ApiKey ${fill(20)}"}`],
  ["env value without a digit", "CLIENT_SECRET=correcthorsebattery"],
  ["env dump without a digit", "  CLIENT_SECRET: correcthorsebattery"],
  ["spaces round the =", "client_secret = correcthorsebattery"],
  ["env value with a bracket", "CLIENT_SECRET=correct(horse)battery"],
  ["short env value", "CLIENT_SECRET=hunter2"],
  ["flag with =", "error: tool --token=correcthorsebattery failed"],
  ["secret flag with =", "error: tool --secret=correcthorsebattery"],
  ["camel case name", "error: clientSecret=correcthorsebattery"],
  ["camel case token", "error: accessToken=correcthorsebattery"],
  ["long number", "API_TOKEN=12345678901234"],
  ["storage key", `STORAGE_KEY=${fill(40)}`],
  ["signing key", "SIGNING_KEY=correcthorsebattery"],
  ["encryption key", "ENCRYPTION_KEY=correcthorsebattery"],
  ["shared key", "SHARED_KEY=correcthorsebattery"],
  ["token in a URL's query", "GET /x?token=correcthorsebattery failed"],
  ["short password name", "error: DB_PASS=hunter2hunter"],
  [
    "connection string",
    `error: AccountName=app;${"Account" + "Key"}=${
      fill(40)
    }==;EndpointSuffix=x`,
  ],
  ["password=", "error: login failed password=hunter2"],
  ["password: a plain word", "error: password: hunter"],
  ["a word that starts like a message", "error: password: wrong-horse"],
  ["quoted, starting like a message", `error: password: "not my real one"`],
  ["JSON apiKey", `error {"apiKey": "abcdEFGHijkl"}`],
  ["password in JSON", `error {"password": "correcthorse"}`],
  ["password with spaces", `error: password: "correct horse battery"`],
  ["api key", `error: api_key: ${fill(12)}`],
  ["prefixed env value", `error DB_PASSWORD=${fill(10)}`],
  ["secret env value", `error CLIENT_SECRET='${fill(16)}'`],
  ["token env value", `error: SOME_TOKEN=${fill(20)}`],
  ["command flag", `error: tool --token ${fill(20)} failed`],
  ["password flag", "error: tool --password hunter2 failed"],
  ["private key start", `error: -----BEGIN ${"PRIV" + "ATE"} KEY-----`],
];

const FINE = [
  "error: authorization: required scope is missing",
  "error: Authorization: permission denied for this user",
  "Authorization: ***",
  "Authorization: token ***",
  "error: const token = getTokenFromStore()",
  "error: if (token === expectedValue) failed",
  "TOKEN=undefined",
  "CLIENT_SECRET=$SECRET_FROM_VAULT",
  "tests_pass: 1234, tests_fail: 1",
  "tests_pass: 100%",
  "first_pass: 0.98",
  "error: Unexpected token=EndOfFile at 3",
  "token=process.env.GITHUB_TOKEN",
  "MY_TOKEN=process.env.GITHUB_TOKEN",
  "MAX_TOKEN=1024",
  "MAX_TOKEN=1000000",
  "Authorization: Bearer $GITHUB_TOKEN",
  "Authorization: token ${{ secrets.SOME_LONG_NAME_1 }}",
  "error: 12 pass, 1 fail",
  "error: bypass=permitted",
  "error: secret: something else went wrong",
  "error: Found 1 not formatted file in 143 files",
  "fatal: bad object 12c00df501ca9ad674eb5c9efb5d321140d0201b",
  "error: expected sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
  "npm error sha512-z4PhNX7vuL3xVChQ1m2AB9Yg5AULVxXcg/SpIdNs6c5H0NE8XYXysP+DGNKHfuwvY7kxvUdBeoGlODJ6+SfaPg== integrity checksum failed",
  "  In CI, set SWAMP_API_KEY and SWAMP_SIGNIN_TOKEN. For CI and daemons,",
  "SyntaxError: Unexpected token } in JSON at position 12",
  "SyntaxError: Unexpected token: punc (})",
  "SyntaxError: Unexpected token: }",
  "error: token: missing",
  `error: password: "required"`,
  "error: SOME_TOKEN: ***",
  "error: password=*** refused",
  "error: input required and not supplied: token",
  "Error: GITHUB_TOKEN is not set",
  "error: the token: missing",
  "error: password: required",
  "error: secret: not found",
  "error TS2304: Cannot find name 'token'.",
  "error: token = undefined",
  "error: token: string is not assignable to number",
  "error: https://jsr.io/@std/assert/1.0.19/is_error.ts not found",
  "error: git@github.com:example-owner/widgets.git: permission denied",
  "error: https://github.com/example-owner/widgets/actions/runs/123 failed",
  "FAILED tests/test_token.py::test_password - AssertionError",
  "error: SOME_TOKEN=$SOME_TOKEN is empty",
  "error: token: ${{ secrets.SOME_TOKEN }}",
];

Deno.test("mask: a line that looks like it holds a secret is hidden whole", () => {
  for (const [what, line] of HOLDS_A_SECRET) {
    assertEquals(hideSecrets([line]), [HIDDEN], what);
  }
});

Deno.test("mask: other lines are kept as they are", () => {
  assertEquals(hideSecrets(FINE), FINE);
});

Deno.test("mask: a private key block is hidden to its end", () => {
  const label = "PRIV" + "ATE KEY";
  assertEquals(
    hideSecrets([
      "error: before",
      `-----BEGIN RSA ${label}-----`,
      fill(64),
      fill(20),
      `-----END RSA ${label}-----`,
      "error: after",
    ]),
    ["error: before", HIDDEN, HIDDEN, HIDDEN, HIDDEN, "error: after"],
  );
});

Deno.test("mask: a key body whose start was cut off is hidden too", () => {
  assertEquals(
    hideSecrets([`${fill(63)}/`, "error: after"]),
    [HIDDEN, "error: after"],
  );
});

Deno.test("mask: a line that only mentions a private key doesn't hide what follows", () => {
  const start = `-----BEGIN RSA ${"PRIV" + "ATE"} KEY-----`;
  const lines = [
    `error: expected a file that starts with ${start}`,
    "error: Found 1 not formatted file",
    "done",
  ];
  assertEquals(hideSecrets(lines), [HIDDEN, lines[1], lines[2]]);
});

Deno.test("mask: a private key with headers is hidden to its end", () => {
  const key = (word: string) => `-----${word} RSA ${"PRIV" + "ATE"} KEY-----`;
  const lines = [
    key("BEGIN"),
    "Proc-Type: 4,ENCRYPTED",
    "DEK-Info: AES-128-CBC,00",
    "",
    fill(64),
    "abcd",
    key("END"),
    "error: after",
  ];
  assertEquals(hideSecrets(lines), [
    ...Array(7).fill(HIDDEN),
    "error: after",
  ]);
});

Deno.test("mask: a private key printed with a prefix is hidden, whatever comes between", () => {
  const key = (word: string, kind: string) =>
    `app-1  | -----${word} ${kind}${"PRIV" + "ATE"} KEY${
      kind === "PGP " ? " BLOCK" : ""
    }-----`;
  const body = (n: number) => `app-1  | ${fill(n)}`;
  const rsa = [
    key("BEGIN", "RSA "),
    body(64),
    "db-1   | ready",
    body(64),
    body(20),
    key("END", "RSA "),
  ];
  const pgp = [
    key("BEGIN", "PGP "),
    "app-1  | Version: GnuPG v2",
    "app-1  |",
    body(64),
    body(12),
    key("END", "PGP "),
  ];
  for (const lines of [rsa, pgp]) {
    assertEquals(hideSecrets([...lines, "error: after"]), [
      ...lines.map(() => HIDDEN),
      "error: after",
    ]);
  }
});

Deno.test("mask: one very long line is quick", () => {
  for (const piece of ["a-", "a_", "-", "a", "token=", "a://"]) {
    const from = performance.now();
    hideSecrets([piece.repeat(100_000)]);
    const took = performance.now() - from;
    assert(took < 1_000, `${piece}: ${Math.round(took)} ms`);
  }
});
