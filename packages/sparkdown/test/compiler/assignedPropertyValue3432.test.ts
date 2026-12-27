import { describe, expect, test, vi } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { compileTyped } from "../typecheck/compiledTypes";

vi.setConfig({ testTimeout: 240_000 });

const URI = "file:///project/main.sd";
const STORY = "scene start\n  A coin.\nend\n\n";

const MISTYPED = /^(?:Cannot assign|Expected this to be) /;

const DEFINITIONS = {
  schemas: {
    character: { $schema: { color: ["", { $type: "color" }] } },
    style: { $schema: { opacity: [1, 0, 1], text_align: ["left", "center"] } },
  },
  optionals: {
    style: { $optional: { opacity: 1, text_align: "left" } },
  },
};

async function compile(source: string) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    definitions: DEFINITIONS,
    files: [
      { uri: URI, type: "script", name: "main", ext: "sd", text: STORY + source, version: 1, languageId: "sparkdown" },
    ],
  } as never);
  return (await compileTyped(compiler, URI)).program;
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
  test("a value whose type differs from the property's default is reported on the value", async () => {
    const program = await compile(`define character.bob {
  name = 5
}
`);
    expect(problems(program)).toContainEqual({ message: "Expected this to be 'StoryText | string', but got 'number'", line: 5, character: 9 });
  });

  test("a value of the property's own type reports nothing", async () => {
    const program = await compile(`define character.bob {
  name = "BOB"
}
`);
    expect(problems(program).filter(({ message }) => MISTYPED.test(message))).toEqual([]);
  });

  test("a variable, whose type is known only when the story runs, reports nothing", async () => {
    const program = await compile(`store shown = "Bob"

define character.bob {
  name = shown
}
`);
    expect(problems(program).filter(({ message }) => MISTYPED.test(message))).toEqual([]);
  });

  test("a string naming a definition is accepted where the default is a definition, as the builtin channels write their mixer", async () => {
    const program = await compile(`define channel.loud {
  mixer = "music"
}
`);
    expect(problems(program).filter(({ message }) => MISTYPED.test(message))).toEqual([]);
  });

  test("a colour definition assigned to a colour property is a colour annotation", async () => {
    const source = `define color.brick {
  value = "#aa3322"
}

define character.bob {
  color = color.brick
}
`;
    expect(colorTexts(await compile(source), source)).toEqual(["color.brick"]);
  });

  test("an edit far into a long define's body checks its value as a fresh compile does", async () => {
    const padding = Array.from({ length: 40 }, (_, i) => `  prop_${i} = ${i}`).join("\n");
    const before = `define color.brick {
  value = "#aa3322"
}

define color.crimson {
  value = "#991122"
}

define character.bob {
${padding}
  name = "Bob"
  color = color.brick
}
`;
    const after = before.replace('name = "Bob"', "name = 5").replace("color = color.brick", "color = color.crimson");
    const compiler = new SparkdownCompiler();
    compiler.configure({
      useBuiltinsPrelude: true,
      definitions: DEFINITIONS,
      files: [
        { uri: URI, type: "script", name: "main", ext: "sd", text: STORY + before, version: 1, languageId: "sparkdown" },
      ],
    } as never);
    await compileTyped(compiler, URI);
    const lines = (STORY + before).split("\n");
    const at = (search: string) => {
      const line = lines.findIndex((text) => text.includes(search));
      const character = lines[line]!.indexOf(search);
      return { start: { line, character }, end: { line, character: character + search.length } };
    };
    compiler.updateDocument({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [
        { range: at("color = color.brick"), text: "color = color.crimson" },
        { range: at('name = "Bob"'), text: "name = 5" },
      ],
    } as never);
    const edited = (await compileTyped(compiler, URI)).program;
    const fresh = await compile(after);
    expect(problems(fresh)).toContainEqual({ message: "Expected this to be 'StoryText | string', but got 'number'", line: 53, character: 9 });
    expect(problems(edited)).toEqual(problems(fresh));
    expect(colorTexts(edited, after)).toEqual(["color.crimson"]);
  });

  test("style values, which compile to text and accept CSS values the schema does not list, report nothing", async () => {
    const program = await compile(`define style.panel {
  opacity = 0.5
  text_align = "justify"
  isolation = "isolate"
}
`);
    expect(problems(program)).toEqual([]);
  });
});
