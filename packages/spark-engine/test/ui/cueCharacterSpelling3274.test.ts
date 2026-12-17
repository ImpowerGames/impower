import { describe, expect, test } from "vitest";
import { renderedBeat, script, show, VALUES } from "./harness/displayStyleHarness";
import { compileUI } from "./harness/uiTestHarness";

const declaring = (name: string) => `${VALUES}define nova as character with\n  name = "${name}"\nend\n`;

const warnsNoCharacter = (source: string): boolean =>
  Object.values(compileUI(source).program.diagnostics ?? {})
    .flat()
    .some((diagnostic: any) => {
      const message = String(diagnostic?.message?.value ?? diagnostic?.message);
      return message.startsWith("Cannot find character named") || message.includes("so this line names none of them");
    });

const characters = (...entries: [key: string, name: string, aliases?: string[]][]) =>
  VALUES +
  entries
    .map(
      ([key, name, aliases]) =>
        `define ${key} as character with\n  name = "${name}"\n${
          aliases ? `  aliases = { ${aliases.map((alias) => `"${alias}"`).join(", ")} }\n` : ""
        }end\n`,
    )
    .join("");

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
    ["--NOVA--", "<s=2>NOVA</s>", true],
    ["<s=2>NOVA</s>", "--NOVA--", true],
    ["-NOVA-", "--NOVA--", false],
    ["NOVA", "NOVA", true],
    ["NOVA", "^NOVA^", false],
    ["*NOVA* <s>Jr.</s>", "*NOVA* <s>Jr.</s>", false],
    ["^^NOVA^^", "^^NOVA^^", false],
    ["*NOVA", "*NOVA", true],
  ] as const)("a character named %s and the cue %s", async (name, cue, found) => {
    const source = script(`${cue}: Hey`, declaring(name));
    const cellsOf = await renderedBeat(source);
    expect(cellsOf.beat.speaker?.character === "nova").toBe(found);
    expect(warnsNoCharacter(source)).toBe(!found);
  });

  test.each([
    ["an alias in marks, the cue in marks", characters(["nova", "Nova", ["*STRANGER*"]]), "*STRANGER*", "nova"],
    ["an alias in marks, the cue in tags", characters(["nova", "Nova", ["*STRANGER*"]]), "<b=1>STRANGER</b>", "nova"],
    ["an alias in tags, the cue in marks", characters(["nova", "Nova", ["<s>STRANGER</s>"]]), "-STRANGER-", "nova"],
    [
      "an alias two characters share",
      characters(["nova", "Nova", ["*STRANGER*"]], ["vera", "Vera", ["*STRANGER*"]]),
      "*STRANGER*",
      undefined,
    ],
    [
      "an alias two characters share in tags and one owns in marks",
      characters(["nova", "Nova", ["<b=1>STRANGER</b>"]], ["vera", "Vera", ["<b=1>STRANGER</b>"]], ["zeta", "Zeta", ["*STRANGER*"]]),
      "*STRANGER*",
      "zeta",
    ],
    [
      "a name in marks beside another's alias in tags",
      characters(["nova", "*STRANGER*"], ["vera", "Vera", ["<b=1>STRANGER</b>"]]),
      "*STRANGER*",
      "nova",
    ],
  ] as const)("%s", async (_case, defined, cue, speaker) => {
    const source = script(`${cue}: Hey`, defined);
    const cellsOf = await renderedBeat(source);
    expect(cellsOf.beat.speaker?.character).toBe(speaker);
    expect(warnsNoCharacter(source)).toBe(speaker === undefined);
  });

  test("a cue in marks whose alias two characters share names both owners, written as the cue is", () => {
    const source = script(
      "*STRANGER*: Hey",
      characters(["nova", "Nova", ["*STRANGER*"]], ["vera", "Vera", ["*STRANGER*"]]),
    );
    const messages = Object.values(compileUI(source).program.diagnostics ?? {})
      .flat()
      .map((diagnostic: any) => String(diagnostic?.message?.value ?? diagnostic?.message));
    expect(messages).toContain(
      "`*STRANGER*` is an alias of `nova` and `vera`, so this line names none of them: write `*STRANGER* as nova` or `*STRANGER* as vera` to say who speaks",
    );
  });
});
