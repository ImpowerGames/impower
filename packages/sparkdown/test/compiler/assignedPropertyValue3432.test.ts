import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";

const URI = "file:///project/main.sd";
const STORY = "scene start\n  A coin.\nend\n\n";

const DEFINITIONS = {
  schemas: {
    character: { $schema: { color: ["", { $type: "color" }] } },
    style: { $schema: { opacity: [1, 0, 1], text_align: ["left", "center"] } },
  },
  optionals: {
    style: { $optional: { opacity: 1, text_align: "left" } },
  },
};

function compile(source: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    definitions: DEFINITIONS,
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: STORY + source, version: 1, languageId: "sparkdown" },
    ],
  } as never);
  return compiler.compile({ textDocument: { uri: URI } } as never).program;
}

const problems = (program: SparkProgram) =>
  (program.diagnostics?.[URI] ?? []).map(({ message, range }) => ({
    message: typeof message === "string" ? message : message.value,
    line: range.start.line,
    character: range.start.character,
  }));

const colorTexts = (program: SparkProgram, text: string) => {
  const lines = (STORY + text).split("\n");
  return (program.colorAnnotations?.[URI] ?? []).map((range) =>
    lines[range.start.line]!.slice(range.start.character, range.end.character),
  );
};

describe("a define property's value is checked against the property it is assigned to", () => {
  test("a value whose type differs from the property's default is reported on the value", () => {
    const program = compile(`define bob as character with
  name = 5
end
`);
    expect(problems(program)).toContainEqual({ message: "Cannot assign 'number' to 'string' property", line: 5, character: 9 });
  });

  test("a value of the property's own type reports nothing", () => {
    const program = compile(`define bob as character with
  name = "BOB"
end
`);
    expect(problems(program).filter(({ message }) => message.startsWith("Cannot assign"))).toEqual([]);
  });

  test("a variable, whose type is known only when the story runs, reports nothing", () => {
    const program = compile(`store shown = "Bob"

define bob as character with
  name = shown
end
`);
    expect(problems(program).filter(({ message }) => message.startsWith("Cannot assign"))).toEqual([]);
  });

  test("a string naming a definition is accepted where the default is a definition, as the builtin channels write their mixer", () => {
    const program = compile(`define loud as channel with
  mixer = "music"
end
`);
    expect(problems(program).filter(({ message }) => message.startsWith("Cannot assign"))).toEqual([]);
  });

  test("a colour definition assigned to a colour property is a colour annotation", () => {
    const source = `define brick as color with
  value = "#aa3322"
end

define bob as character with
  color = color.brick
end
`;
    expect(colorTexts(compile(source), source)).toEqual(["color.brick"]);
  });

  test("an edit far into a long define's body checks its value as a fresh compile does", () => {
    const padding = Array.from({ length: 40 }, (_, i) => `  prop_${i} = ${i}`).join("\n");
    const before = `define brick as color with
  value = "#aa3322"
end

define crimson as color with
  value = "#991122"
end

define bob as character with
${padding}
  name = "Bob"
  color = color.brick
end
`;
    const after = before.replace('name = "Bob"', "name = 5").replace("color.brick", "color.crimson");
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true,
      definitions: DEFINITIONS,
      files: [
        { uri: URI, type: "script", name: "main", ext: "sd", text: STORY + before, version: 1, languageId: "sparkdown" },
      ],
    } as never);
    compiler.compile({ textDocument: { uri: URI } } as never);
    const lines = (STORY + before).split("\n");
    const at = (search: string) => {
      const line = lines.findIndex((text) => text.includes(search));
      const character = lines[line]!.indexOf(search);
      return { start: { line, character }, end: { line, character: character + search.length } };
    };
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [
        { range: at("color.brick"), text: "color.crimson" },
        { range: at('name = "Bob"'), text: "name = 5" },
      ],
    } as never);
    const edited = compiler.compile({ textDocument: { uri: URI } } as never).program;
    const fresh = compile(after);
    expect(problems(fresh)).toContainEqual({ message: "Cannot assign 'number' to 'string' property", line: 53, character: 9 });
    expect(problems(edited)).toEqual(problems(fresh));
    expect(colorTexts(edited, after)).toEqual(["color.crimson"]);
  });

  test("style values, which compile to text and accept CSS values the schema does not list, report nothing", () => {
    const program = compile(`style panel {
  opacity = 0.5
  text_align = justify
  isolation = isolate
}
`);
    expect(problems(program)).toEqual([]);
  });
});
