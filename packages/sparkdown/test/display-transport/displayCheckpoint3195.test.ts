import { expect, test } from "vitest";
import { testCompiler, testStory } from "../engineUnderTest";
import { ObjectValue, StringValue } from "../../src/runtime/Value";
import {
  DIRECTIVE,
  PARENTHETICAL_CLOSE,
  PARENTHETICAL_OPEN,
  readDirectiveCode,
} from "../../src/display/displayStyle";

const uri = "inmemory:///main.sd";

const compile = (lines: string[]) => {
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
        text: [...lines, ""].join("\n"),
      },
    ],
  });
  return compiler.compile({ textDocument: { uri } }).program;
};

const fields = (table: ObjectValue): Record<string, unknown> =>
  Object.fromEntries(
    [...(table.value ?? [])].map(([key, value]): [string, unknown] => [
      String(key),
      value instanceof ObjectValue
        ? fields(value)
        : value instanceof StringValue
          ? value.value
          : value,
    ]),
  );

test("a save made mid-line keeps the cue table, the carried directives and the parenthetical marks (#3195)", () => {
  const program = compile([
    "scene start",
    "  [[show backdrop room]] MIA (whispering) [<]:",
    "    (softly)",
    "    Look [[show portrait mia]] here. ((play music chime))",
    "  Afterwards.",
    "  done",
    "end",
  ]);
  const original = testStory(program.chunks);
  original.Continue();
  const first = original.currentStyledText ?? "";
  const tables = original.currentDisplayInstructions.map(fields);
  expect(first).toContain(`${PARENTHETICAL_OPEN}(softly)${PARENTHETICAL_CLOSE}`);
  expect(readDirectiveCode(first, first.indexOf(DIRECTIVE))?.directive.names).toEqual(["mia"]);
  expect(readDirectiveCode(first, first.lastIndexOf(DIRECTIVE))?.directive.names).toEqual(["chime"]);
  const cue = tables[0]?.["cue"] as { directives: string };
  expect(cue).toMatchObject({ name: "MIA", parenthetical: "(whispering)", variant: "left" });
  expect(readDirectiveCode(cue.directives, 0)?.directive.names).toEqual(["room"]);
  const json = original.state.ToJson() as string;
  const portable = original.toSave();
  const restored = testStory(program.chunks);
  restored.state.LoadJson(json);
  const restoredPortable = testStory(program.chunks);
  restoredPortable.loadSave(portable);
  for (const story of [restored, restoredPortable]) {
    expect(story.currentStyledText).toBe(first);
    expect(story.currentDisplayInstructions.map(fields)).toEqual(tables);
    story.Continue();
    expect(story.currentText?.trim()).toBe("Afterwards.");
  }
});
