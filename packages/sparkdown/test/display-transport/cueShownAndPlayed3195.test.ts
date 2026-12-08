import { expect, test } from "vitest";
import { testCompiler, testStory } from "../engineUnderTest";
import { ObjectValue, StringValue } from "../../src/runtime/Value";
import { DIRECTIVE, readDirectiveCode } from "../../src/display/displayStyle";

const uri = "inmemory:///main.sd";

const cuesOf = (lines: string[]): Record<string, string>[] => {
  const compiler = testCompiler();
  compiler.configure({
    files: [
      {
        uri,
        type: "script",
        name: "main",
        ext: "sd",
        version: 1,
        languageId: "sparkdown",
        text: ["scene start", ...lines, "  done", "end", ""].join("\n"),
      },
    ],
  });
  const story = testStory(compiler.compile({ textDocument: { uri } }).program.chunks);
  const cues: Record<string, string>[] = [];
  while (story.canContinue) {
    story.Continue();
    for (const table of story.currentDisplayInstructions) {
      const cue = table instanceof ObjectValue ? table.value?.get("cue") : undefined;
      if (!(cue instanceof ObjectValue)) continue;
      cues.push(
        Object.fromEntries(
          [...(cue.value ?? [])].map(([key, value]): [string, string] => [
            String(key),
            value instanceof StringValue ? (value.value ?? "") : String(value),
          ]),
        ),
      );
    }
  }
  return cues;
};

const directiveNames = (played: string | undefined): string[][] => {
  const names: string[][] = [];
  for (let at = played?.indexOf(DIRECTIVE) ?? -1; played && at >= 0; at = played.indexOf(DIRECTIVE, at + 1)) {
    const code = readDirectiveCode(played, at);
    if (code) names.push(code.directive.names);
  }
  return names;
};

test("a cue table holds its name and parenthetical as shown and, apart from them, as played (#3195)", () => {
  const [first, second] = cuesOf([
    "  [[show backdrop room]] MIA [[show portrait first]] HART (very [[show portrait second]] softly): First. > Second. >",
  ]);
  expect(first).toMatchObject({ name: "MIA HART", parenthetical: "(very softly)" });
  expect(first!["name"]).not.toContain(DIRECTIVE);
  expect(first!["parenthetical"]).not.toContain(DIRECTIVE);
  expect(directiveNames(first!["directives"])).toEqual([["room"]]);
  expect(directiveNames(first!["name_played"])).toEqual([["first"]]);
  expect(directiveNames(first!["parenthetical_played"])).toEqual([["second"]]);
  expect(second).toEqual({ name: "MIA HART", parenthetical: "(very softly)" });
});

test("a directive after a cue's name leaves no space at the end of the name, shown or played (#3195)", () => {
  const [first, second] = cuesOf(["  STRANGER [[show portrait first]]: First. > Second. >"]);
  expect(first!["name"]).toBe("STRANGER");
  expect(first!["name_played"]).toMatch(/^STRANGER/);
  expect(directiveNames(first!["name_played"])).toEqual([["first"]]);
  expect(second).toEqual({ name: "STRANGER" });
});

test("a later beat of a cue that writes only leading directives carries no cue table (#3195)", () => {
  const cues = cuesOf(["  [[show portrait first]]: First. > Second. >"]);
  expect(cues).toHaveLength(1);
  expect(directiveNames(cues[0]!["directives"])).toEqual([["first"]]);
});

test("a cue with no directive in its name or parenthetical has no played copy of them (#3195)", () => {
  const [first] = cuesOf(["  [[show backdrop room]] MIA (softly): First. >"]);
  expect(first).toMatchObject({ name: "MIA", parenthetical: "(softly)" });
  expect(first).not.toHaveProperty("name_played");
  expect(first).not.toHaveProperty("parenthetical_played");
});
