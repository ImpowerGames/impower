import { describe, expect, test } from "vitest";
import { typedDocument } from "./typedCompletionHarness";

const MODES = { "the default mode": "", strict: "---\ntypecheck: strict\n---\n" };
const DEFINITIONS = `define item {
  sharpness = 1
  title = "Axe"
  timing {
    delay = 2
  }
}
define item.sword {
  sharpness = 2
}
`;
const code = (text: string) => `\`\`\`text\n${text}\n\`\`\``;
const inScene = (...lines: string[]) => `scene start\n${lines.map((line) => `  ${line}\n`).join("")}end\n`;

describe.each(Object.entries(MODES))("types inside `new KIND { … }` in %s (I-4230)", (_mode, head) => {
  test("a hover on a property shows its type, above what the property is where that is known", async () => {
    const { hover } = await typedDocument(
      `${head}${DEFINITIONS}${inScene(
        "local a = new item { @1sharpness = 3, timing = { @2delay = 1 } }",
        'local b = new item.sword({ @3title = "Blade" })',
        "A {new item { @4sharpness = 4 }}.",
        "local c = new config.assets { @5load_distance = 2 }",
      )}`,
    );
    const shown: Record<string, string | undefined> = {};
    for (const marker of "12345") shown[marker] = (await hover(marker))?.value;
    expect(shown).toEqual({
      1: code("sharpness: number"),
      2: code("delay: number"),
      3: code("title: string"),
      4: code("sharpness: number"),
      5: expect.stringContaining(`${code("load_distance: number")}\n\n---\n\n`),
    });
  });

  test.each([
    ["in a scene", inScene("local a = new item { @1 }")],
    ["on a definition", inScene("local a = new item.sword { @1 }")],
    ["in a function", "function make()\n  return new item { @1 }\nend\n"],
    ["in a story line", inScene("A {new item { @1 }}.")],
  ])("the list keeps the property names, %s", async (_place, source) => {
    const { labels } = await (await typedDocument(head + DEFINITIONS + source)).at("1");
    expect(labels.filter((label) => ["sharpness", "title", "timing"].includes(label)).sort()).toEqual(["sharpness", "timing", "title"]);
  });
});
