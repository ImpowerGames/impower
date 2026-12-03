import { describe, expect, test } from "vitest";
import { readCue } from "../../src/compiler/utils/readCue";
import { ProgramStory } from "../../src/program/ProgramStory";
import { compileScript, errorsOf, MAIN_URI, storyBeats } from "../program/programHarness";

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

  test.each([
    ["ADA [re[ceive]]", "re[ceive"],
    [`${DIRECTIVES} ADA [re[ceive]]`, "re[ceive"],
    [`${DIRECTIVES} ADA [two words]`, "two words"],
    [`${DIRECTIVES} ADA [two words]`, "two words"],
  ])("a malformed cue `%s` keeps its variant warning on the cue", (cue, written) => {
    const line = `${cue}: Hello there.`;
    const source = `${DEFS}
scene start
  ${line}
end
`;
    const { program } = compileScript(source);
    const lineIndex = source.split("\n").indexOf(`  ${line}`);
    const warnings = (program.diagnostics?.[MAIN_URI] ?? [])
      .filter((d) => (typeof d.message === "string" ? d.message : d.message.value) === "A variant uses letters, digits and `_`.")
      .map((d) => ({ line: d.range.start.line, text: line.slice(d.range.start.character - 2, d.range.end.character - 2) }));
    expect(warnings).toEqual([{ line: lineIndex, text: written }]);
  });

  test.each([
    ["a line separator", " "],
    ["a paragraph separator", " "],
  ])("the game reads the cue after leading directives joined by %s, as VS Code's grammar does", (_label, separator) => {
    const header = `[[show illustration a]]${separator}[[animate backdrop with shake]] ADA [angry]`;
    const reading = readCue(` ${header}`);
    expect(reading.directives?.text).toBe(`[[show illustration a]]${separator}[[animate backdrop with shake]] `);
    expect(reading.name.text).toBe("ADA");
    expect(reading.variant?.text).toBe("angry");
  });
});
