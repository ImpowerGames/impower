import { describe, expect, it } from "vitest";
import { playFrom, previewAt } from "./playFromLine";

const lines = (...text: string[]) => `${text.join("\n")}\n`;

const NAMELESS_BRANCH = lines(
  "scene start",
  "  Evening.",
  "  branch ",
  "    The kettle sings.",
  "  end",
  "  You sit down.",
  "  label seated",
  "  Night.",
  "end",
);

const HALL = ["scene hall", "  In the hall.", "end"];
const NAMELESS_SCENE = ["scene ", "  A lamp.", "  A door.", "end"];

const BELOW_A_NAMED_SCENE = lines("scene start", "  Evening.", "end", ...NAMELESS_SCENE, ...HALL);
const BELOW_NO_SCENE = lines(...NAMELESS_SCENE, ...HALL);

describe("the preview at a line below or inside a header without a name", () => {
  it.each([
    ["the line below a nameless branch", NAMELESS_BRANCH, 5, "You sit down."],
    ["the last line of the scene around it", NAMELESS_BRANCH, 7, "Night."],
    ["the first line of a nameless scene below a named one", BELOW_A_NAMED_SCENE, 4, "A lamp."],
    ["the last line of a nameless scene below a named one", BELOW_A_NAMED_SCENE, 5, "A door."],
  ])("at %s, shows that line", async (_what, source, line, shown) => {
    expect(await previewAt(source, line)).toContain(shown);
  }, 120_000);

  it("at a line of a nameless scene that nothing plays, shows no other scene's line and PLAY starts none", async () => {
    expect(await previewAt(BELOW_NO_SCENE, 1)).not.toContain("In the hall.");
    const outcome = await playFrom(BELOW_NO_SCENE, 1);
    expect(outcome.started).toBe(false);
    expect(outcome.text).not.toContain("In the hall.");
  }, 120_000);
});
