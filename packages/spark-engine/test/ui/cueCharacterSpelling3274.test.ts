import { describe, expect, test } from "vitest";
import { renderedBeat, script, show, VALUES } from "./harness/displayStyleHarness";

const declaring = (name: string) => `${VALUES}define nova as character with\n  name = "${name}"\nend\n`;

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
