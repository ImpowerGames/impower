import { describe, expect, test } from "vitest";
import { characterNames, cueCharacter } from "../../src/compiler/utils/cueCharacter";
import { readCue } from "../../src/compiler/utils/readCue";
import { compileScript, MAIN_URI } from "../program/programHarness";

const DEFS = `define ada as character with
  name = "ADA"
  aliases = { "Ada Lovelace" }
end

define a as image with
  src = "https://example.com/a.png"
end
`;

const LEAD = "[[show illustration a]]";
const TWO = "[[show illustration a]] [[animate backdrop with shake]]";

function compileLine(line: string) {
  const source = `${DEFS}
scene start
  ${line}: Hello.
end
`;
  const { program } = compileScript(source);
  const messages = (program.diagnostics?.[MAIN_URI] ?? []).map((d) => ({
    message: typeof d.message === "string" ? d.message : d.message.value,
    line: d.range.start.line,
  }));
  return { program, messages, lineIndex: source.split("\n").indexOf(`  ${line}: Hello.`) };
}

describe("a dialogue line that starts with directives keeps its character (#3148)", () => {
  test.each([
    [`${LEAD} ADA`],
    [`${TWO} ADA`],
    [`${TWO} ADA [angry]`],
    [`${TWO} ADA (V.O.) [angry]`],
    [`${LEAD} Ada Lovelace`],
    [`${LEAD}ADA`],
    [`((play music a)) ADA`],
    [`${LEAD} ((play music a)) ADA [angry]`],
  ])("`%s` resolves ada with no character or variant warning", (cue) => {
    const { program, messages, lineIndex } = compileLine(cue);
    expect(
      messages.filter(
        (m) =>
          m.line === lineIndex &&
          (m.message.startsWith("Cannot find character") || m.message.startsWith("A variant uses")),
      ),
    ).toEqual([]);
    const context = (program as any).context;
    expect(cueCharacter(context, characterNames(context), cue)).toBe("ada");
  });

  test("an unknown name after directives warns about the name alone", () => {
    const { messages, lineIndex } = compileLine(`${TWO} BOB`);
    expect(messages.filter((m) => m.line === lineIndex && m.message.startsWith("Cannot find character"))).toEqual([
      { message: "Cannot find character named `BOB`", line: lineIndex },
    ]);
  });

  test.each([
    [`${TWO} ADA [angry]`, { directives: `${TWO} `, name: "ADA", variant: "angry" }],
    [`${LEAD} ??? as ada (O.S.)`, { directives: `${LEAD} `, name: "???", as: "as", speaker: "ada", parenthetical: "(O.S.)" }],
    [`ADA ${LEAD}`, { name: `ADA ${LEAD}` }],
    [`${LEAD}`, { name: LEAD }],
    [`${LEAD} (O.S.)`, { name: LEAD, parenthetical: "(O.S.)" }],
  ])("readCue separates the leading directives of `%s` from the name", (cue, expected) => {
    const reading = readCue(cue);
    const parts = Object.fromEntries(
      Object.entries(reading).map(([key, part]) => {
        expect(cue.slice(part.from, part.to)).toBe(part.text);
        return [key, part.text];
      }),
    );
    expect(parts).toEqual(expected);
  });
});
