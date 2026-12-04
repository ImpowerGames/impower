import { describe, expect, test } from "vitest";
import type { Instructions } from "../../src/game/core/types/Instructions";
import { createHarness } from "./harness/uiTestHarness";

const story = (cue: string) =>
  [
    "define ada as character with",
    '  name = "ADA"',
    "end",
    "",
    "define picture as image with",
    '  src = "https://example.com/picture.png"',
    "end",
    "",
    "layout main {",
    "  illustration { image }",
    "  character_name #clear { text }",
    "  dialogue #clear { text }",
    "}",
    "",
    "scene start",
    `  ${cue}: Hello .. >`,
    "  .. again. >",
    "end",
    "",
  ].join("\n");

async function beats(cue: string): Promise<[Instructions | undefined, Instructions | undefined]> {
  const harness = createHarness(story(cue));
  await harness.ready;
  expect(harness.errors).toEqual([]);
  harness.jumpToFlow("start");
  return [harness.nextBeat(), harness.nextBeat()];
}

describe("a speaker after leading directives is named without them (#3148)", () => {
  test("the line runs its directives once and names its speaker ADA", async () => {
    const [first, second] = await beats("[[show illustration picture]] ((stop music)) ADA [angry]");
    expect(first?.speaker).toEqual({ name: "ADA", parenthetical: "", character: "ada" });
    expect(first?.variant).toBe("angry");
    expect(first?.image?.["illustration"]?.[0]?.assets).toEqual(["picture"]);
    expect(first?.audio?.["music"]?.[0]?.control).toBe("stop");
    expect(second?.speaker).toEqual({ name: "ADA", parenthetical: "", character: "ada" });
    expect(second?.image?.["illustration"]).toBeUndefined();
    expect(second?.audio?.["music"]).toBeUndefined();
  });

  test("a speaker given only by `as` after a directive keeps its character", async () => {
    const [first] = await beats("[[show illustration picture]] as ada");
    expect(first?.speaker?.character).toBe("ada");
    expect(first?.image?.["illustration"]?.[0]?.assets).toEqual(["picture"]);
  });

  test("a cue with no directives continues as before", async () => {
    const [first, second] = await beats("ADA [angry]");
    expect(first?.speaker).toEqual({ name: "ADA", parenthetical: "", character: "ada" });
    expect(second?.speaker).toEqual({ name: "ADA", parenthetical: "", character: "ada" });
  });
});
