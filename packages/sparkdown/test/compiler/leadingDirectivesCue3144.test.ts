import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "file:///main.sd";

const DEFS = `define ada as character with
  name = "ADA"
end

define a as image with
  src = "https://example.com/a.png"
end
`;

function characterOf(line: string): string | undefined {
  const text = `${DEFS}
scene start
  ${line}
end
`;
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as any);
  const program = compiler.compile({ textDocument: { uri: URI } }).program;
  const match = JSON.stringify(program.chunks).match(/"target","dialogue","character","((?:[^"\\]|\\.)*)"/);
  return match ? JSON.parse(`"${match[1]}"`) : undefined;
}

const DIRECTIVES = "[[show illustration a]] [[animate backdrop with shake]]";

describe("leading directives before a speaker with a cue (#3144)", () => {
  test.each([
    ["ADA [receive]", `${DIRECTIVES} ADA [receive]`],
    ["ADA [angry]", `${DIRECTIVES} ADA [angry]`],
    ["ADA (V.O.) [receive]", `${DIRECTIVES} ADA (V.O.) [receive]`],
    ["??? as ada [receive]", `${DIRECTIVES} ??? as ada [receive]`],
    ["ADA", `${DIRECTIVES} ADA`],
  ])("the compiled character keeps every directive, the speaker and the cue of `%s`", (cue, expected) => {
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
