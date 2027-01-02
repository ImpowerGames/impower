import { describe, expect, it } from "vitest";
import ScreenplayParser from "../../sparkdown-screenplay/src/classes/ScreenplayParser";

const SOURCE = `scene start
  choose
    * label lock // a note

      // another note
      BUNNY [send]: Pick the lock
      He kneels.
    * label wait
      Wait[.] a *while*
    * Leave
  end
end
`;

const choices = () => new ScreenplayParser().parse(SOURCE).filter((token: any) => token.tag === "choice") as any[];

describe("an option with a label after its mark prints as the option without one (impower-internal#4536)", () => {
  it("prints the mark and the option's text, and not the label", () => {
    expect(choices().map(({ prefix, text }) => [prefix, text])).toEqual([
      ["* ", "BUNNY [send]: Pick the lock"],
      ["* ", "Wait[.] a *while*"],
      ["* ", "Leave"],
    ]);
  });

  it("places the printed text at the option's text", () => {
    expect(choices().map(({ source }) => (source as number[]).reduce((read, from, i, all) => (i % 2 ? read : read + SOURCE.slice(from, all[i + 1])), ""))).toEqual([
      "* BUNNY [send]: Pick the lock",
      "* Wait[.] a *while*",
      "* Leave",
    ]);
  });
});
