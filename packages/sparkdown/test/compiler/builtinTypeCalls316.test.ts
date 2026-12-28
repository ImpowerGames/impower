import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { reportText } from "../reportText";

const MAIN = "inmemory:///main.sd";
const OTHER = "inmemory:///other.sd";
const HELPERS = "inmemory:///helpers.luau";

const MODES: [string, boolean][] = [
  ["unseeded", false],
  ["seeded", true],
];

const compilerOf = (texts: Record<string, string>, seedBuiltinsIntoStory: boolean): SparkdownCompiler => {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    seedBuiltinsIntoStory,
    files: Object.entries(texts).map(([uri, text]) => {
      const ext = uri.slice(uri.lastIndexOf(".") + 1);
      return {
        uri,
        type: "script",
        name: uri.slice(uri.lastIndexOf("/") + 1, uri.lastIndexOf(".")),
        ext,
        text,
        version: 1,
        languageId: ext === "luau" ? "luau" : "sparkdown",
      };
    }),
  });
  return compiler;
};

const compile = (compiler: SparkdownCompiler): SparkProgram => compiler.compile({ textDocument: { uri: MAIN } }).program;

const callReports = (program: SparkProgram, uri = MAIN): string[] =>
  (program.diagnostics?.[uri] ?? []).flatMap(({ code, data, message, range: { start, end }, severity }) => {
    const text = reportText({ code, message, data });
    return text.includes("cannot be called") ? [`${severity} ${start.line}:${start.character}-${end.line}:${end.character} ${text}`] : [];
  });

const inScene = (...lines: string[]): string => `scene start\n${lines.map((line) => `  ${line}\n`).join("")}  Done.\nend\n`;

const refused = (name: string, at: string): string => `1 ${at} \`${name}\` is a builtin type, so it cannot be called`;

const CALLABLE = "function() return 7 end";

describe.each(MODES)("a call of a builtin type, %s (I-316)", (_, seeded) => {
  const reportsOf = (text: string): string[] => callReports(compile(compilerOf({ [MAIN]: text }, seeded)));

  test.each([
    ["with an argument", inScene('& local c = color("red")'), [refused("color", "1:14-1:19")]],
    ["as a statement", inScene("& game()"), [refused("game", "1:4-1:8")]],
    ["with a string and no parentheses", inScene('& local c = color "red"'), [refused("color", "1:14-1:19")]],
    ["with the name in parentheses", inScene("& local c = (game)()"), [refused("game", "1:15-1:19")]],
    ["inside another call", inScene("& local c = tostring(game())"), [refused("game", "1:23-1:27")]],
    ["in story text", inScene("Hi {game()}."), [refused("game", "1:6-1:10")]],
    ["in the call shorthand of story text", inScene("Hi {{game}}."), [refused("game", "1:7-1:11")]],
    ["in the call shorthand of a string", inScene('& local c = "Hi {{game}}"'), [refused("game", "1:20-1:24")]],
    ["in a choice", inScene("choose", "  + [Go {game()}]", "    Gone.", "end"), [refused("game", "2:11-2:15")]],
    ["in a condition", inScene("if game() then", "  Yes.", "end"), [refused("game", "1:5-1:9")]],
    ["in a function", `function f()\n  return color("red")\nend\n${inScene("Hi {f()}.")}`, [refused("color", "1:9-1:14")]],
    ["in layout text", `layout main {\n  text "{game()}"\n}\n${inScene("Hi.")}`, [refused("game", "1:9-1:13")]],
    ["under strict types", `---\ntypecheck: strict\n---\n${inScene("& game()")}`, [refused("game", "4:4-4:8")]],
    ["when the script extends the type", `define game {\n  x = 1\n}\n${inScene("& game()")}`, [refused("game", "4:4-4:8")]],
    ["before a local of its name", inScene("Hi {game()}.", `& local game = ${CALLABLE}`), [refused("game", "1:6-1:10")]],
    ["after the block of a local of its name", inScene(`& do local game = ${CALLABLE} end`, "Hi {game()}."), [refused("game", "2:6-2:10")]],
    ["when only other tables are callable", inScene(`& local t = setmetatable({}, { __call = ${CALLABLE} })`, "Hi {t()} {game()}."), [refused("game", "2:12-2:16")]],
    ["when only another global is stored through the globals table", inScene(`& _G.other = ${CALLABLE}`, "& game()"), [refused("game", "2:4-2:8")]],
    ["when only another global is stored under a quoted key", inScene(`& _G["other"] = ${CALLABLE}`, "& game()"), [refused("game", "2:4-2:8")]],
    ["twice", inScene("& game()", 'Hi {color("red")}.'), [refused("game", "1:4-1:8"), refused("color", "2:6-2:11")]],
  ])("is an error on its name: %s", (_, text, reports) => {
    expect(reportsOf(text).sort()).toEqual([...reports].sort());
  });

  test("replaces the report that the compile stopped at a declaration that makes the call", () => {
    const { diagnostics } = compile(compilerOf({ [MAIN]: `store x = color("red")\n${inScene("Hi.")}` }, seeded));
    expect((diagnostics?.[MAIN] ?? []).map(({ code, data, message }) => (reportText({ code, message, data })))).toEqual([
      "`color` is a builtin type, so it cannot be called",
    ]);
  });

  test.each([
    ["a local", inScene(`& local game = ${CALLABLE}`, "Hi {game()}.")],
    ["a local function", inScene("& local function game() return 7 end", "Hi {game()}.")],
    ["a local in the call shorthand", inScene(`& local game = ${CALLABLE}`, "Hi {{game}}.")],
    ["a parameter of a function", `function f(color)\n  return color("red")\nend\n${inScene("Hi {f(tostring)}.")}`],
    ["a parameter a closure captures", `function f(color)\n  return (function() return color("red") end)()\nend\n${inScene("Hi {f(tostring)}.")}`],
    ["a parameter of a scene", `scene start\n  -> two(${CALLABLE})\nend\nscene two(game)\n  Hi {game()}.\nend\n`],
    ["a parameter of a branch's scene", `scene start\n  -> two(${CALLABLE})\nend\nscene two(game)\n  branch b\n    Hi {game()}.\n  end\nend\n`],
    ["a loop variable", inScene(`& for i, color in ipairs({ ${CALLABLE} }) do color() end`)],
    ["a field of a table", inScene(`& local t = { color = ${CALLABLE} }`, "Hi {t.color()}.")],
    ["an assigned global", inScene(`& game = ${CALLABLE}`, "Hi {game()}.")],
    ["a global stored through the globals table", inScene(`& _G.game = ${CALLABLE}`, "Hi {game()}.")],
    ["a global stored under a quoted key", inScene(`& _G["game"] = ${CALLABLE}`, "Hi {game()}.")],
    ["any global when a script takes the function environment", inScene("& local env = getfenv()", "Hi {game()}.")],
    ["a global stored under a computed key", inScene('& local k = "game"', `& _G[k] = ${CALLABLE}`, "Hi {game()}.")],
    ["a declared function, which is refused itself", `function game()\n  return 7\nend\n${inScene("Hi {game()}.")}`],
    ["a store, which is refused itself", `store game = ${CALLABLE}\n${inScene("Hi {game()}.")}`],
    ["the type made callable", inScene(`& setmetatable(game, { __call = ${CALLABLE} })`, "Hi {game()}.")],
    ["the type made callable through a local", inScene("& local g = game", `& setmetatable(g, { __call = ${CALLABLE} })`, "Hi {game()}.")],
    ["a type passed to its own method in a program with a `__call` handler", inScene(`& local handlers = { __call = ${CALLABLE} }`, "& game:become(handlers)", "Hi {game()}.")],
    ["a read of the type", inScene("Hi {game.loading.percent}.")],
    ["the words in story text", inScene("The game(over) and color(red) are text.")],
    ["a call in a type", `type T = typeof(color("red"))\n${inScene("Hi.")}`],
  ])("draws no report for %s", (_, text) => {
    expect(reportsOf(text)).toEqual([]);
  });

  test("reports each script's own calls, and none of a type another script assigns", () => {
    const texts = {
      [MAIN]: `run "helpers.luau"\n${inScene("& game()", "& mixer()")}`,
      [OTHER]: `scene other\n  & mixer = ${CALLABLE}\n  & color()\nend\n`,
      [HELPERS]: "function help()\n  return theme()\nend\n",
    };
    const program = compile(compilerOf(texts, seeded));
    expect(callReports(program)).toEqual([refused("game", "2:4-2:8")]);
    expect(callReports(program, OTHER)).toEqual([refused("color", "2:4-2:9")]);
    expect(callReports(program, HELPERS)).toEqual([refused("theme", "1:9-1:14")]);
  });

  test("follows an edit that moves the call, assigns the type and takes the assignment away", () => {
    const compiler = compilerOf({ [MAIN]: inScene("& game()") }, seeded);
    expect(callReports(compile(compiler))).toEqual([refused("game", "1:4-1:8")]);
    const start = { line: 0, character: 0 };
    const assignment = `scene first\n  & game = ${CALLABLE}\nend\n`;
    const edit = (version: number, text: string, end = start) => {
      compiler.updateDocument({ textDocument: { uri: MAIN, version }, contentChanges: [{ range: { start, end }, text }] });
      return callReports(compile(compiler));
    };
    expect(edit(2, assignment)).toEqual([]);
    expect(edit(3, "\n", { line: 3, character: 0 })).toEqual([refused("game", "2:4-2:8")]);
  });
});

test("a compile without the builtins refuses no call of their names (I-316)", () => {
  const compiler = compilerOf({ [MAIN]: inScene("& game()") }, false);
  compiler.configure({ useBuiltinsPrelude: false });
  expect(callReports(compile(compiler))).toEqual([]);
});
