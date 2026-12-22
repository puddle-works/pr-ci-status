/**
 * Tests for the phrases the recipes answer.
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { parse } from "jsr:@std/yaml@1";

async function recipe(name: string) {
  const file = new URL(
    `../../../workflows/workflow-${name}-recipe.yaml`,
    import.meta.url,
  );
  const workflow = parse(await Deno.readTextFile(file)) as {
    tags: { puddlerouterRecipe: string };
  };
  const tag = JSON.parse(workflow.tags.puddlerouterRecipe);
  // The engine matches a whole turn, whatever its case.
  const pattern = new RegExp(`^(?:${tag.pattern})$`, "i");
  return { tag, pieces: (p: string) => pattern.exec(p)?.slice(1) ?? null };
}

const MARKS = ["", "?", ".", "!", " ?"];

Deno.test("recipe: the agreed pull request phrases match, with or without a closing mark", async () => {
  const { pieces, tag } = await recipe("pr-ci-status");
  for (const mark of MARKS) {
    for (const number of ["151", "205"]) {
      assertEquals(
        pieces(
          `why did puddle-works/puddleworks-factory pr ${number} fail${mark}`,
        ),
        ["puddle-works/puddleworks-factory", number],
      );
    }
  }
  assertEquals(pieces("why did example-owner/widgets.io pr 7 fail"), [
    "example-owner/widgets.io",
    "7",
  ]);
  assertEquals(tag.empty, "Every check passed.");
});

Deno.test("recipe: the agreed default branch phrase matches, with or without a closing mark", async () => {
  const { pieces, tag } = await recipe("branch-ci-status");
  for (const mark of MARKS) {
    assertEquals(
      pieces(`why is puddle-works/puddleworks-factory main failing${mark}`),
      ["puddle-works/puddleworks-factory"],
    );
  }
  assertEquals(tag.empty, "Every check passed.");
});

Deno.test("recipe: other questions go past both", async () => {
  const both = [await recipe("pr-ci-status"), await recipe("branch-ci-status")];
  for (
    const phrase of [
      "why did pr 151 fail",
      "why did widgets pr 151 fail",
      "why did example-owner/widgets pr 151 fail and can you fix it",
      "why did example-owner/widgets pr abc fail",
      "why is main failing",
      "why is example-owner/widgets main failing since yesterday",
      "please rerun example-owner/widgets pr 151",
    ]
  ) {
    for (const { pieces } of both) assertEquals(pieces(phrase), null, phrase);
  }
});

Deno.test("recipe: the agreed check phrases match, with or without a closing mark", async () => {
  const { pieces, tag } = await recipe("check-ci");
  for (const mark of MARKS) {
    for (const number of ["9", "159"]) {
      assertEquals(pieces(`check CI on PR ${number}${mark}`), [number]);
      assertEquals(pieces(`Check ci on pr #${number}${mark}`), [number]);
    }
  }
  assertEquals(tag.empty, "That PR has no CI checks.");
  assertEquals(tag.dataName, "checks");
  assertEquals(tag.inputs, { number: { capture: 1, as: "int" } });
});

Deno.test("recipe: other questions go past the check phrase, and no phrase is two recipes'", async () => {
  const mine = await recipe("check-ci");
  const others = [
    await recipe("pr-ci-status"),
    await recipe("branch-ci-status"),
  ];
  for (
    const phrase of [
      "check CI on PR",
      "check CI on PR abc",
      "check CI on PR 9 and merge it",
      "check CI on PR 9 in example-owner/widgets",
      "check CI on main",
      "please check CI on PR 9",
      "check PR 9",
      "why did example-owner/widgets pr 9 fail",
      "why is example-owner/widgets main failing",
    ]
  ) assertEquals(mine.pieces(phrase), null, phrase);
  for (const { pieces } of others) {
    assertEquals(pieces("check CI on PR 9"), null);
  }
});

Deno.test("recipe: the agreed show phrases match, with or without a closing mark", async () => {
  const { pieces, tag } = await recipe("show-pr");
  for (const mark of MARKS) {
    for (const number of ["4", "159"]) {
      for (
        const phrase of [
          `show me PR ${number}`,
          `Show me pr #${number}`,
          `show PR ${number}`,
          `show me pull request ${number}`,
        ]
      ) assertEquals(pieces(`${phrase}${mark}`), [number], phrase);
    }
  }
  assertEquals(tag.empty, "That PR was not found in this repo.");
  assertEquals(tag.dataName, "pull");
  assertEquals(tag.inputs, { number: { capture: 1, as: "int" } });
});

Deno.test("recipe: other questions go past the show phrase, and no phrase is two recipes'", async () => {
  const mine = await recipe("show-pr");
  const others = [
    await recipe("pr-ci-status"),
    await recipe("branch-ci-status"),
    await recipe("check-ci"),
  ];
  for (
    const phrase of [
      "show me PR",
      "show me PR abc",
      "show me PR 4 and merge it",
      "show me PR 4 in example-owner/widgets",
      "show me PR 4 checks",
      "show me the diff of PR 4",
      "show me open PRs",
      "show me issue 4",
      "please show me PR 4",
      "PR 4",
      "check CI on PR 4",
      "why did example-owner/widgets pr 4 fail",
      "why is example-owner/widgets main failing",
    ]
  ) assertEquals(mine.pieces(phrase), null, phrase);
  for (const { pieces } of others) {
    assertEquals(pieces("show me PR 4"), null);
  }
});
