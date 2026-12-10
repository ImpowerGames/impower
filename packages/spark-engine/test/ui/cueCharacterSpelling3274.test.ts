import { describe, expect, test } from "vitest";
import { renderedBeat, script, show, VALUES } from "./harness/displayStyleHarness";
import { compileUI } from "./harness/uiTestHarness";

const declaring = (name: string) => `${VALUES}define nova as character with\n  name = "${name}"\nend\n`;

const warnsNoCharacter = (source: string): boolean =>
  Object.values(compileUI(source).program.diagnostics ?? {})
    .flat()
    .some((diagnostic: any) =>
      String(diagnostic?.message?.value ?? diagnostic?.message).startsWith("Cannot find character named"),
    );

describe("a cue finds a declared character whose name it spells, in marks or in tags (#3274)", () => {
  test.each([
    ["<s>NOVA</s>", "<s>NOVA</s>: Hey"],
    ["<b=1>NOVA</b>", "<b=1>NOVA</b>: Hey"],
    ["<align=center>NOVA</align>", "<align=center>NOVA</align>: Hey"],
    ["*NOVA*", "<b=1>NOVA</b>: Hey"],
    ["<b=1>NOVA</b>", "*NOVA*: Hey"],
  ])("a character named %s speaks the cue %s", async (name, line) => {
    const cellsOf = await renderedBeat(script(line, declaring(name)));
    expect(cellsOf.beat.speaker?.character).toBe("nova");
  });

  test.each([
    ["/NOVA/", "[italic: NOVA]"],
    ["-NOVA-", "[strike: NOVA]"],
    ["*NOVA*", "[bold: NOVA]"],
  ])("a cue that spells the name %s shows it styled as the cue is", async (name, shown) => {
    const cellsOf = await renderedBeat(script(`${name}: Hey`, declaring(name)));
    expect(cellsOf.beat.speaker?.character).toBe("nova");
    expect(show(cellsOf("character_name"))).toBe(shown);
  });
});

describe("the compiler warns of a cue's character exactly where the player finds none (#3274)", () => {
  test.each([
    ["*NOVA*", "*NOVA*", true],
    ["<b=1>NOVA</b>", "<b=1>NOVA</b>", true],
    ["*NOVA*", "<b=1>NOVA</b>", true],
    ["<b=1>NOVA</b>", "*NOVA*", true],
    ["-NOVA-", "<s>NOVA</s>", true],
    ["<s>NOVA</s>", "-NOVA-", true],
    ["NOVA", "NOVA", true],
    ["NOVA", "^NOVA^", false],
    ["*NOVA* <s>Jr.</s>", "*NOVA* <s>Jr.</s>", false],
    ["^^NOVA^^", "^^NOVA^^", false],
    ["*NOVA", "*NOVA", false],
  ] as const)("a character named %s and the cue %s", async (name, cue, found) => {
    const source = script(`${cue}: Hey`, declaring(name));
    const cellsOf = await renderedBeat(source);
    expect(cellsOf.beat.speaker?.character === "nova").toBe(found);
    expect(warnsNoCharacter(source)).toBe(!found);
  });
});
