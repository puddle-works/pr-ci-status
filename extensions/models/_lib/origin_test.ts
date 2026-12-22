/**
 * Tests for reading the current folder's repository, with a stand-in for git.
 *
 * @module
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { folderRepo, repoOf } from "./origin.ts";

const TOKEN = "made-up-token-123";
const AT_GITHUB = "@github.com";

Deno.test("origin: GitHub's address forms give owner/name", () => {
  for (
    const address of [
      "https://github.com/example-owner/widgets.git",
      "https://github.com/example-owner/widgets",
      "https://github.com/example-owner/widgets/",
      "https://GitHub.com/example-owner/widgets.git",
      `https://x:${TOKEN}@github.com/example-owner/widgets.git`,
      `https://${TOKEN}@github.com/example-owner/widgets`,
      "https://github.com:443/example-owner/widgets.git",
      "git@github.com:example-owner/widgets.git",
      "git@github.com:/example-owner/widgets.git",
      "github.com:example-owner/widgets",
      "ssh://git@github.com/example-owner/widgets.git",
      "ssh://git@github.com:22/example-owner/widgets.git",
      "ssh://git@ssh.github.com:443/example-owner/widgets.git",
    ]
  ) assertEquals(repoOf(address), "example-owner/widgets", address);
  assertEquals(repoOf("git@github.com:a/b.c.git"), "a/b.c");
});

Deno.test("origin: anything else gives nothing", () => {
  for (
    const address of [
      "",
      "https://github.com.example.org/example-owner/widgets.git",
      "https://notgithub.com/example-owner/widgets.git",
      "https://github.com@example.org/example-owner/widgets.git",
      "https://example.org/github.com/example-owner/widgets.git",
      `https://example.org/x${AT_GITHUB}/example-owner/widgets.git`,
      `https://example.org?${AT_GITHUB}/example-owner/widgets.git`,
      `https://example.org#${AT_GITHUB}/example-owner/widgets.git`,
      `https://example.org\\${AT_GITHUB}/example-owner/widgets.git`,
      `ssh://example.org?${AT_GITHUB}/example-owner/widgets.git`,
      "git@example.org:github.com/widgets.git",
      "git@notgithub.com:example-owner/widgets.git",
      "https://ssh.github.com/example-owner/widgets.git",
      "https://github.com/example-owner",
      "https://github.com/example-owner/widgets/pull/9",
      "https://github.com/../widgets",
      "https://github.com/example-owner/..",
      "https://github.com/example-owner/.git",
      "/srv/git/widgets",
      "file:///srv/git/widgets",
      "https://github.com/a/b\nhttps://github.com/c/d",
    ]
  ) assertEquals(repoOf(address), null, address);
});

Deno.test("origin: asks git for origin's address, and reads it as printed", async () => {
  const asked: string[][] = [];
  const repo = await folderRepo((args) => {
    asked.push(args);
    // What git prints when an insteadOf setting puts a login in the address.
    return Promise.resolve({
      code: 0,
      stdout: `https://x:${TOKEN}@github.com/example-owner/widgets.git\n`,
      timedOut: false,
    });
  });
  assertEquals(asked, [["remote", "get-url", "origin"]]);
  assertEquals(repo, "example-owner/widgets");
});

Deno.test("origin: no repository, no origin or another host is nothing, without a word of git's", async () => {
  for (
    const ended of [
      { code: 128, stdout: "", timedOut: false },
      { code: 2, stdout: "", timedOut: false },
      {
        code: 0,
        stdout: `https://x:${TOKEN}@example.org/a/b.git\n`,
        timedOut: false,
      },
      {
        code: 0,
        stdout: `https://x:${TOKEN}@github.com/not/a/repo\n`,
        timedOut: false,
      },
    ]
  ) assertEquals(await folderRepo(() => Promise.resolve(ended)), null);
});

Deno.test("origin: git that doesn't answer is an error that shows no address", async () => {
  const error = await assertRejects(
    () =>
      folderRepo(() =>
        Promise.resolve({
          code: 143,
          stdout: `https://x:${TOKEN}@github.com/a/b`,
          timedOut: true,
        })
      ),
    Error,
  );
  assertStringIncludes(error.message, "git did not answer");
  assert(!error.message.includes(TOKEN));
});
