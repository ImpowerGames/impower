import { describe, expect, test } from "vitest";
import { readCueNode } from "../../src/compiler/lower/utils/cueSource";
import { createSparkdownParser } from "../../src/compiler/utils/createSparkdownParser";
import { plainText, type DisplayRun } from "../../src/display/displayRuns";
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
  const cues = beats
    .flatMap((beat) => beat.tables as [string, unknown][][])
    .flatMap((table) => table.filter(([key]) => key === "cue").map(([, value]) => value as [string, unknown][]));
  expect(cues).toHaveLength(1);
  const cue = Object.fromEntries(cues[0]!) as Record<string, unknown>;
  const name = cue["name"] as DisplayRun[];
  const directives = name.filter((run) => run.kind === "directive").length;
  const parenthetical = cue["parenthetical"] as DisplayRun[] | undefined;
  return [
    ...(directives ? [`${directives} directives`] : []),
    plainText(name),
    ...(typeof cue["speaker"] === "string" ? [`as ${cue["speaker"]}`] : []),
    ...(parenthetical ? [plainText(parenthetical)] : []),
    ...(typeof cue["variant"] === "string" ? [`[${cue["variant"]}]`] : []),
  ].join(" ");
}

const DIRECTIVES = "[[show illustration a]] [[animate backdrop with shake]]";

describe("leading directives before a speaker with a cue (#3144)", () => {
  test.each([
    ["ADA [receive]", "2 directives ADA [receive]"],
    ["ADA [angry]", "2 directives ADA [angry]"],
    ["ADA (V.O.) [receive]", "2 directives ADA (V.O.) [receive]"],
    ["??? as ada [receive]", "2 directives ??? as ada [receive]"],
    ["ADA", "2 directives ADA"],
  ])("the played line's character keeps every directive, the speaker and the cue of `%s`", (cue, expected) => {
    expect(characterOf(`${DIRECTIVES} ${cue}: Hello there.`)).toBe(expected);
  });

  test("three leading directives survive a cue", () => {
    const three = `${DIRECTIVES} [[hide illustration]]`;
    expect(characterOf(`${three} ADA [receive]: Hello there.`)).toBe("3 directives ADA [receive]");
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
    const source = `scene start\n  ${header}: Hello.\nend\n`;
    let reading = null as ReturnType<typeof readCueNode>;
    createSparkdownParser()
      .parse(source)
      .iterate({
        enter: (node) => {
          if (node.name !== "InlineDialogue") return undefined;
          reading = readCueNode(node.node, { read: (from, to) => source.slice(from, to) });
          return false;
        },
      });
    expect(reading!.name.filter((run) => run.kind === "directive")).toHaveLength(2);
    expect(plainText(reading!.name)).toBe("ADA");
    expect(reading!.variant).toBe("angry");
  });
});
