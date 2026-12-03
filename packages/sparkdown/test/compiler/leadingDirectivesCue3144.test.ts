import { describe, expect, test } from "vitest";
import { ProgramStory } from "../../src/program/ProgramStory";
import { compileScript, errorsOf, storyBeats } from "../program/programHarness";

const DEFS = `define ada as character with
  name = "ADA"
end

define a as image with
  src = "https://example.com/a.png"
end
`;

function characterOf(line: string): unknown {
  const { program } = compileScript(`${DEFS}
scene start
  ${line}
end
`);
  expect(errorsOf(program)).toEqual([]);
  const { beats, errors } = storyBeats(new ProgramStory(program.chunks!));
  expect(errors).toEqual([]);
  const characters = beats
    .flatMap((beat) => beat.tables as [string, unknown][][])
    .flatMap((table) => table.filter(([key]) => key === "character").map(([, value]) => value));
  expect(characters).toHaveLength(1);
  return characters[0];
}

const DIRECTIVES = "[[show illustration a]] [[animate backdrop with shake]]";

describe("leading directives before a speaker with a cue (#3144)", () => {
  test.each([
    ["ADA [receive]", `${DIRECTIVES} ADA [receive]`],
    ["ADA [angry]", `${DIRECTIVES} ADA [angry]`],
    ["ADA (V.O.) [receive]", `${DIRECTIVES} ADA (V.O.) [receive]`],
    ["??? as ada [receive]", `${DIRECTIVES} ??? as ada [receive]`],
    ["ADA", `${DIRECTIVES} ADA`],
  ])("the played line's character keeps every directive, the speaker and the cue of `%s`", (cue, expected) => {
    expect(characterOf(`${DIRECTIVES} ${cue}: Hello there.`)).toBe(expected);
  });

  test("three leading directives survive a cue", () => {
    const three = `${DIRECTIVES} [[hide illustration]]`;
    expect(characterOf(`${three} ADA [receive]: Hello there.`)).toBe(`${three} ADA [receive]`);
  });

  test("a cue with no leading directives is unchanged", () => {
    expect(characterOf(`ADA [receive]: Hello there.`)).toBe("ADA [receive]");
  });
});
