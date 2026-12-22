/**
 * Tests for the phrases the two recipes answer.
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
