import { describe, expect, test, vi } from "vitest";
import { FAST_TIER_ORIGIN } from "../../src/compiler/types/diagnosticTypes";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { CompilationAnnotator } from "../../src/compiler/documents/annotators/CompilationAnnotator";
import { LoweredScript } from "../../src/compiler/documents/LoweredScript";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { NO_START_SCENE_MESSAGE } from "../../src/compiler/diagnostics/compilerDiagnostics";
import { playRefusalOf } from "../../src/compiler/workspace/programSummary";

const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;
const OTHER = `${ROOT}other.sd`;

const quiet = <T>(fn: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return fn();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

const lines = (...text: string[]) => text.join("\n") + "\n";

const positionOf = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const changeOf = (text: string, find: string, by: string) => {
  const from = text.indexOf(find);
  expect(from).toBeGreaterThanOrEqual(0);
  return { range: { start: positionOf(text, from), end: positionOf(text, from + find.length) }, text: by };
};

const project = (texts: Record<string, string>) => {
  const current = { ...texts };
  const compiler = new SparkdownCompiler();
  compiler.configure({
    files: Object.entries(texts).map(([uri, text]) => ({
      uri,
      type: "script",
      name: uri.slice(uri.lastIndexOf("/") + 1, uri.lastIndexOf(".")),
      ext: "sd",
      text,
      version: 1,
      languageId: "sparkdown",
    })) as never,
  });
  let version = 1;
  const compile = () => quiet(() => compiler.compile({ textDocument: { uri: MAIN } }).program);
  return {
    compiler,
    compile,
    edit(uri: string, find: string, by: string) {
      const change = changeOf(current[uri]!, find, by);
      current[uri] = current[uri]!.replace(find, () => by);
      version += 1;
      compiler.updateDocument({ textDocument: { uri, version }, contentChanges: [change] } as never);
      return compile();
    },
  };
};

const wordsOf = (message: string | { value: string }) => (typeof message === "string" ? message : message.value);

const reportsIn = (program: SparkProgram, uri: string) =>
  (program.diagnostics?.[uri] ?? []).map((d) => ({
    at: `${d.range.start.line}:${d.range.start.character}`,
    message: wordsOf(d.message as string | { value: string }),
    origin: d.origin,
  }));

const START = ["", "scene start", "  Hi.", "end"];

describe("a store declaration's syntax errors (#3452)", () => {
  const ADD = lines("store add = function(a, b)", "  local c = )", "  return a", "end", ...START);
  const EXPECTED = "Expected identifier when parsing expression, got ')'";

  test.each([
    ["the root script", MAIN],
    ["another script", OTHER],
  ])("in %s come from the fast tier, once", (_, uri) => {
    const program = project({ [MAIN]: lines(...START), [uri]: uri === MAIN ? ADD : ADD.replace("scene start", "scene second") }).compile();
    expect(reportsIn(program, uri).filter(({ message }) => message === EXPECTED)).toEqual([{ at: "1:12", message: EXPECTED, origin: FAST_TIER_ORIGIN }]);
  });

  const UNFINISHED = lines(
    "store items = {3, 1, 2}",
    "",
    "store obj = setmetatable({}, { __index = function(t, k)",
    "  table.sort(items, compare)",
    "compare })",
    "",
    "function read_item()",
    "  local value = obj.missing",
    "end",
    ...START,
  );
  const unclosed = (program: SparkProgram) => reportsIn(program, MAIN).filter(({ message }) => message.startsWith("Expected 'end' (to close 'function' at line 3)"));

  test("are not doubled by an edit further down the same declaration", () => {
    const { compile, edit } = project({ [MAIN]: UNFINISHED });
    const before = unclosed(compile());
    expect(before).toHaveLength(1);
    expect(unclosed(edit(MAIN, "obj.missing", "obj.miss"))).toEqual(before);
    expect(unclosed(edit(MAIN, "obj.miss\n", "obj.mis\n"))).toEqual(before);
  });

  test("match a fresh compile after each edit that closes and reopens the declaration from below", () => {
    const { compile, edit } = project({ [MAIN]: UNFINISHED });
    compile();
    const closed = edit(MAIN, "compare })", "end })");
    expect(reportsIn(closed, MAIN)).toEqual(reportsIn(project({ [MAIN]: UNFINISHED.replace("compare })", "end })") }).compile(), MAIN));
    expect(unclosed(closed)).toEqual([]);
    const reopened = edit(MAIN, "end })", "compare })");
    expect(reportsIn(reopened, MAIN)).toEqual(reportsIn(project({ [MAIN]: UNFINISHED }).compile(), MAIN));
  });

  test("are not hidden by a warning over the same text", () => {
    const text = lines("", "local return: Callback<number, number, end> = function(i) return true, 4 end");
    const reports = reportsIn(project({ [MAIN]: text }).compile(), MAIN);
    expect(reports.map(({ message }) => message)).toEqual(
      expect.arrayContaining([expect.stringContaining("Unknown tag"), "Expected identifier when parsing expression, got 'end'"]),
    );
  });

  const UNCLOSED = "This function is missing its closing `end` keyword.";

  test.each<[string, string[], string[]]>([
    ["an if expression with no else", ["store x = if a then 1"], ["0:10 Expected 'else' when parsing if then else expression"]],
    [
      "a value that is missing inside a function",
      ["store f = function(a, b)", "  function inner = )", "end"],
      [`0:10 ${UNCLOSED}`, "1:17 Expected '(' when parsing function, got '='", "1:19 Expected identifier when parsing expression, got ')'"],
    ],
    ["a function that is never closed", ["store x = function() return 1"], [`0:10 ${UNCLOSED}`]],
    ["a value that is missing at the end of the line", ["store x = not"], ["0:13 Expected identifier when parsing expression, got <eof>"]],
    [
      "a method with no name",
      ["store x = a:"],
      ["0:11 Expected identifier when parsing method name, got <eof>", "0:12 Expected identifier when parsing method name, got <eof>"],
    ],
    [
      "a type that is a number",
      ["store a: 1 ) 3 4"],
      [
        "0:8 Expected type, got '1'",
        "0:9 Expected identifier when parsing expression, got '1'",
        "0:11 Expected identifier when parsing expression, got ')'",
        "0:11 statement must be inside a scene or branch; the top level holds declarations only",
        "0:13 Expected identifier when parsing expression, got '3'",
        "0:15 Expected identifier when parsing expression, got '4'",
      ],
    ],
  ])("leave out what the compile already says, and nothing else: %s", (_, declared, expected) => {
    const { diagnostics } = project({ [MAIN]: lines(...declared, ...START) }).compile();
    const errors = (diagnostics?.[MAIN] ?? []).filter((d) => d.severity === DiagnosticSeverity.Error);
    const found = errors.map((d) => `${d.range.start.line}:${d.range.start.character} ${wordsOf(d.message)}`.replace(/(keyword\.) Without it.*/, "$1"));
    expect(found.sort()).toEqual([...expected].sort());
  });
});

describe("a story with no start scene (#3452)", () => {
  const NO_START = lines("store gold = 1", "", "scene other", "  Other.", "end");

  test("refuses PLAY on a compile and on a preview, and the edit that adds the scene lifts both", () => {
    const { compiler, compile, edit } = project({ [MAIN]: NO_START });
    const preview = (text: string, version: number) =>
      quiet(
        () =>
          compiler.previewCompile({
            root: { uri: MAIN },
            textDocument: { uri: MAIN, version },
            contentChanges: [changeOf(text, "Other.", "Another.")],
          } as never).program,
      );
    expect(playRefusalOf(compile())).toBe(NO_START_SCENE_MESSAGE);
    expect(playRefusalOf(preview(NO_START, 1))).toBe(NO_START_SCENE_MESSAGE);
    expect(playRefusalOf(edit(MAIN, "scene other", "scene start"))).toBeUndefined();
    expect(playRefusalOf(preview(NO_START.replace("scene other", "scene start"), 2))).toBeUndefined();
  });
});

describe("a function or an orphan branch named for a builtin global (#3452)", () => {
  const FUNCTION = ["function game()", "  return 1", "end"];
  const BRANCH = ["branch game", "  Ho.", "end"];
  const collisions = (program: SparkProgram, uri: string) =>
    reportsIn(program, uri)
      .filter(({ message }) => message.includes("`game` is a builtin global"))
      .map(({ at, origin }) => ({ at, origin }));

  test.each([
    ["function", FUNCTION, 9],
    ["branch", BRANCH, 7],
  ])("a %s is reported by the fast tier, in any script", (_, declared, character) => {
    const program = project({ [MAIN]: lines(...declared, ...START), [OTHER]: lines(...declared) }).compile();
    for (const uri of [MAIN, OTHER]) {
      expect(collisions(program, uri)).toEqual([{ at: `0:${character}`, origin: FAST_TIER_ORIGIN }]);
    }
  });

  test.each([
    ["a line comment above a function", ["-- helper function", ...FUNCTION, ...START], "1:9"],
    ["a block comment above a function", ["--[[ helper function ]]", ...FUNCTION, ...START], "1:9"],
    ["a comment between the keyword and the name", ["function --[[ the function ]] game()", "  return 1", "end", ...START], "0:30"],
    ["a line comment above a branch", ["-- next branch", ...BRANCH, ...START], "1:7"],
    ["a line of story above a function", ["scene start", "  This is a function", "  function game() return 1 end", "end"], "2:11"],
  ])("is reported when the word function or branch stands right before it: %s", (_, script, at) => {
    expect(collisions(project({ [MAIN]: lines(...script) }).compile(), MAIN)).toEqual([{ at, origin: FAST_TIER_ORIGIN }]);
  });

  test("stays reported when an edit puts such a comment above it", () => {
    const { compile, edit } = project({ [MAIN]: lines(...FUNCTION, ...START) });
    compile();
    expect(collisions(edit(MAIN, "function game", "-- helper function\nfunction game"), MAIN)).toEqual([{ at: "1:9", origin: FAST_TIER_ORIGIN }]);
  });

  test("is looked for in reasonable time after the word function and a long rule of dashes", () => {
    const { compile } = project({ [MAIN]: lines("scene start", `  A function ${"-".repeat(200)}`, "  [[clear]]", "  function game() return 1 end", "end") });
    expect(collisions(compile(), MAIN)).toEqual([{ at: "3:11", origin: FAST_TIER_ORIGIN }]);
  });
});

describe("finding the function or branch a builtin's name declares in a long script (#3452)", () => {
  const STORY = Array.from({ length: 100 }, (_, i) => [`  Line ${i} of dialogue.`, `  & count = ${i}`, "  [[show backdrop room]]"]).flat();
  const HELPERS = Array.from({ length: 100 }, (_, i) => [`function helper_${i}()`, `  return ${i}`, "end"]).flat();

  test.each<[string, string[], string[], number]>([
    ["a branch of a long scene is not one", ["scene start", ...STORY, "  branch shadow", "    Ho.", "  end", "end"], [], 2],
    ["nor is one after other branches", ["scene start", "  branch first", ...STORY, "  end", "  branch shadow", "    Ho.", "  end", "end"], [], 3],
    ["an orphan branch after many functions is", [...HELPERS, "branch shadow", "  Ho.", "end"], ["shadow"], 1],
    ["a function between the two is", ["scene start", ...STORY, "end", ...HELPERS, "function shadow()", "  return 1", "end"], ["shadow"], 1],
  ])("%s, and only the statements that can hold it are lowered", (_, script, names, lowered) => {
    const text = lines(...script);
    const tree = project({ [MAIN]: text }).compiler.documents.tree(MAIN)!;
    const entered = vi.spyOn(CompilationAnnotator.prototype, "enter");
    try {
      const story = new LoweredScript(tree, (from, to) => text.slice(from, to), {
        uri: MAIN,
        builtinNames: new Set(["shadow"]),
        builtinTypes: new Set(),
      });
      const at = tree.topNode.childAfter(text.search(/(?:branch|function) shadow/))!.from;
      expect(story.flowsAt(at).map(({ name }) => name)).toEqual(names);
      expect(entered.mock.calls.length).toBeLessThanOrEqual(lowered);
    } finally {
      entered.mockRestore();
    }
  });
});

describe("a stream whose layout is not declared (#3452)", () => {
  const STREAM = ["define stream.phone {", "  advance = \"auto\"", "}"];
  const unnamed = (...text: string[]) =>
    reportsIn(project({ [MAIN]: lines(...text, ...START) }).compile(), MAIN).filter(({ message }) => message === "No layout is named `phone`.");

  test("is reported at its name", () => {
    expect(unnamed(...STREAM).map(({ at }) => at)).toEqual(["0:14"]);
  });

  test("is not reported while an unfinished define above it takes it in", () => {
    expect(unnamed("define character.raffles {", '  name = "Raffles"', "", ...STREAM)).toEqual([]);
  });
});

describe("the statements a change to the layouts evaluates (#3452)", () => {
  const LAYOUT = lines("layout tray {", "  text clock", "  text gauge", "}");
  const scene = (name: string, ...body: string[]) => ["", `scene ${name}`, ...body.map((line) => `  ${line}`), "end"];
  const STORY = lines(
    ...scene("start", "Hi."),
    ...scene("asks_old", "@clock: 12:00"),
    ...scene("asks_new", "@dial: 12:00"),
    ...scene("asks_other", "@gauge: 7"),
    ...scene("asks_layout", "[[hide tray]]"),
  );

  test("after an element is renamed are the ones that asked about its old or its new name", () => {
    const { compiler, compile, edit } = project({ [MAIN]: STORY, [OTHER]: LAYOUT });
    const missing = (program: SparkProgram) => reportsIn(program, MAIN).filter(({ message }) => message.includes("No layout element")).map(({ at }) => at);
    const before = missing(compile());
    const after = missing(edit(OTHER, "text clock", "text dial"));
    expect([before, after]).toEqual([["10:3"], ["6:3"]]);
    const evaluated = new Set(
      compiler.validationRunner.evaluations.flatMap((evaluation) => {
        if (evaluation.kind !== "validator") return [];
        const text = (evaluation.item as { text?: () => string }).text?.();
        return text === undefined ? [] : [text.trim()];
      }),
    );
    const asked = [...evaluated].filter((text) => STORY.includes(text));
    expect(asked.sort()).toEqual(["clock", "dial"]);
  });
});
