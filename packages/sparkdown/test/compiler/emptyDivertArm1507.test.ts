import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { getParser } from "./grammarSnapshot";
import { compareEnginesFull, formatDivergences } from "./scopeEquality";

const URI = "inmemory:///main.sd";
const EMPTY_DIVERT = "Empty diverts (->) are only valid on choices (e.g. `* ->`).";

const inBraces = (set: string) => `scene start\n  Value {${set}}.\n  After.\nend\n`;

const nodesNamed = (name: string, text: string) => {
  const found: [number, string][] = [];
  getParser()
    .parse(text)
    .iterate({
      enter: (ref) => {
        if (ref.name === name) found.push([ref.from, text.slice(ref.from, ref.to)]);
      },
    });
  return found;
};

const arrowsOf = (text: string) => [...text.matchAll(/->/g)].map((match): [number, string] => [match.index, "->"]);

const problemsOf = (text: string) => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  const program = compiler.compile({ textDocument: { uri: URI } } as never).program as {
    diagnostics?: Record<
      string,
      { message: string | { value: string }; range: { start: { line: number; character: number }; end: { line: number; character: number } } }[]
    >;
  };
  return (program.diagnostics?.[URI] ?? []).map(({ message, range }) => ({
    message: typeof message === "string" ? message : message.value,
    at: [range.start.line, range.start.character, range.end.line, range.end.character],
  }));
};

const EMPTY: [string, string][] = [
  ["a first arm", 'cycle | -> | "b" end'],
  ["a last arm", 'cycle | "a" | -> end'],
  ["the only arm, unclosed", "cycle | ->"],
  ["an arm with spaces around the mark", 'cycle | "a" |   ->   | "b" end'],
  ["an arm with no spaces", 'cycle |->|"b" end'],
  ["after an arm's value", 'cycle | "a" -> | "b" end'],
  ["a named arm", 'match 1 | other => -> | x => "b" end'],
  ["an arm named by text holding a quote", String.raw`match "a" | "a\"b" => -> | x => "b" end`],
  ["an arm named by a number", 'match 1 | 1 => -> | x => "b" end'],
];

describe("an empty divert in an alternator's arm (I-1507)", () => {
  test.each(EMPTY)("%s holds a node of its own, reported at its mark", (_, set) => {
    const text = inBraces(set);
    const [[offset]] = arrowsOf(text) as [[number, string]];
    const column = offset - text.lastIndexOf("\n", offset) - 1;
    expect(nodesNamed("LuauEmptyDivertMark", text)).toEqual(arrowsOf(text));
    expect(nodesNamed("LuauEmptyDivert", text)).toHaveLength(1);
    expect(problemsOf(text).filter((problem) => problem.message === EMPTY_DIVERT)).toEqual([
      { message: EMPTY_DIVERT, at: [1, column, 1, column + 2] },
    ]);
  });

  test.each([
    ["a divert to a scene", 'cycle | -> start | "b" end'],
    ["a minus before a value", 'cycle | -5 | "b" end'],
    ["a mark before a value that is no target", "cycle | -> 5 | 2 end"],
  ])("%s holds none", (_, set) => {
    expect(nodesNamed("LuauEmptyDivert", inBraces(set))).toEqual([]);
  });

  test("a function's arm keeps Luau's reading of the mark", () => {
    const messages = problemsOf("function f()\n  cycle | -> | 2 end\nend\nscene start\n  & f()\nend\n").map((problem) => problem.message);
    expect(messages).toContain("Expected identifier when parsing expression, got '->'");
    expect(messages).not.toContain(EMPTY_DIVERT);
  });

  test.each(
    ["-- note", "// note", "/* note */", "--[[ note ]]"].flatMap((comment) => [
      [`${comment}, before a bar`, `cycle | -> ${comment} | "b" end`],
      [`${comment}, before end`, `cycle | "a" | -> ${comment} end`],
      [`${comment}, at a line's end`, `cycle\n    | -> ${comment}\n    | "b"\n  end`],
      [`${comment}, on the last line`, `cycle\n    | "a"\n    | -> ${comment}\n  end`],
    ]),
  )("a block's empty divert before %s gives its one warning", (_, set) => {
    expect(problemsOf(`scene start\n  ${set}\n  After.\nend\n`).map((problem) => problem.message)).toEqual([EMPTY_DIVERT]);
  });

  test.each([
    ...EMPTY,
    ["a sequential arm written like an assignment", "cycle | n = n + 1 | 2 end"],
    ["a compact nested set", 'cycle match("x") | x => "a" end| n => "b" end'],
    ["names that are values", `match n | -1 => "a" | 1.5e+2 => "b" | "c d" => "c" | 'e' => "d" | true => "e" | false => -> end`],
    ["a comparison, which is no name", 'match n | 1 == 1 | "a" == "b" end'],
  ])("both engines read %s alike", async (_, set) => {
    for (const source of [
      inBraces(set),
      `scene start\n  ${set}\nend\n`,
      `scene start\n  ${set.replaceAll(" | ", "\n    | ").replace(/ end$/, "\n  end")}\nend\n`,
      `store s = ${set}\n`,
      `function f()\n  ${set}\nend\n`,
    ]) {
      const { divergences } = await compareEnginesFull(source);
      expect(divergences, formatDivergences(source, divergences)).toEqual([]);
    }
  });
});
