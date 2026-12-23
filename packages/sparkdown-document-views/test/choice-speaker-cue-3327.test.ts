import { describe, expect, it } from "vitest";
import ScreenplayParser from "../../sparkdown-screenplay/src/classes/ScreenplayParser";

const SOURCE = `scene start
  choose
    * BUNNY [<]: Pick the lock
      RAFFLES: You know how to pick locks?
    * Pick the lock
  end
end
`;

const tokens = () =>
  new ScreenplayParser()
    .parse(SOURCE)
    .filter((token: any) => token.tag !== "separator")
    .map((token: any) => ({ tag: token.tag, text: token.text, position: token.position }));

describe("a choice option that starts with a speaker cue prints as the choice it is (I-3327)", () => {
  it("the cue stays on the choice's line and adds no character line of its own", () => {
    const read = tokens();
    expect(read.filter((token) => token.tag === "dialogue_character")).toEqual([
      { tag: "dialogue_character", text: "RAFFLES", position: undefined },
    ]);
    expect(read.filter((token) => token.tag === "choice").map((token) => token.text)).toEqual([
      "BUNNY [<]: Pick the lock",
      "Pick the lock",
    ]);
  });

  it("the cue's variant places none of the lines after it", () => {
    expect(
      tokens()
        .filter((token) => token.tag.startsWith("dialogue"))
        .map((token) => token.position),
    ).toEqual([undefined, undefined]);
  });
});
