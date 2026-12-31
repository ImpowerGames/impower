import { describe, expect, test } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { testCompiler } from "../engineUnderTest";
import { diagnoseDetailed, diagnoseFilesDetailed, lintMessagesInFunction } from "../luau-conformance/diagnosticTestHarness";

const found = (source: string) => diagnoseDetailed(source).filter((d) => d.code === "GlobalUsedAsLocal");
const messages = (source: string) => found(source).map((d) => d.message);
const programFound = (sources: Record<string, string>) =>
  diagnoseFilesDetailed(sources)
    .filter((d) => d.code === "GlobalUsedAsLocal")
    .map((d) => `${d.file}: ${d.message}`);
const only = (name: string, fn: string) => `Global '${name}' is only used in the enclosing function '${fn}'; consider changing it to local`;
const onlyAt = (name: string, line: number) => `Global '${name}' is only used in the enclosing function defined at line ${line}; consider changing it to local`;
const never = (name: string) => `Global '${name}' is never read before being written. Consider changing it to local`;

const SCORE = "function f()\n  score = 1\n  return score\nend\n& f()\n";
const SCORE_TWICE = "function f()\n  score = 1\n  return score\nend\nfunction g()\n  score = 2\n  return score\nend\n& f()\n& g()\n";

describe("GlobalUsedAsLocal in one function", () => {
  test("warns at the global's first reference, as a warning", () => {
    expect(found(SCORE)).toEqual([
      {
        file: "main.sd",
        code: "GlobalUsedAsLocal",
        message: only("score", "f"),
        severity: 2,
        range: { start: { line: 1, character: 2 }, end: { line: 1, character: 7 } },
      },
    ]);
  });

  test("a top-level story function is a function, so it is the one named", () => {
    expect(messages("function story()\n  local function helper() score = 1 end\n  helper()\n  return score\nend\n& story()\n")).toEqual([only("score", "story")]);
  });

  test("the innermost function that holds every reference is named", () => {
    expect(messages("function story()\n  local f = function()\n    score = 1\n    return score\n  end\n  return f()\nend\n& story()\n")).toEqual([onlyAt("score", 2)]);
  });

  test("a global function defined and called only in one function", () => {
    expect(messages("function outer()\n  function helper() return 1 end\n  return helper()\nend\n& outer()\n")).toEqual([only("helper", "outer")]);
  });

  test("a read before the write still uses it only in the function", () => {
    expect(messages("function f()\n  score = (score or 0) + 1\nend\n& f()\n")).toEqual([only("score", "f")]);
  });

  test.each([
    ["a member's name", "function f(t)\n  score = t.score\n  return score\nend\n& f({})\n"],
    ["a method's name", "function f(t)\n  score = t:score()\n  return score\nend\n& f({})\n"],
    ["a table's record key", "function f()\n  score = 1\n  local t = {score = 7}\n  return score, t\nend\n& f()\n"],
    ["a table type's property", "function f(t: {score: number})\n  score = t\n  return score\nend\n& f({score = 1})\n"],
    ["a member of a parameter named _G", "function f(_G)\n  score = _G.score\n  return score\nend\n& f({})\n"],
    ["a member of a table in parentheses", "function f(t)\n  score = (t).score\n  return score\nend\n& f({})\n"],
  ])("%s of the same spelling is a field, not a use", (_label, source) => {
    expect(messages(source)).toEqual([only("score", "f")]);
  });

  test.each([
    ["a local function", "local function run()"],
    ["a generic function", "local function run<T>(value: T)"],
    ["a function with a comment before its name", "local function --[[name]] run()"],
  ])("%s the author names run is reported, unlike the harness's wrapper", (_label, header) => {
    const outer = `function outer()\n  ${header}\n    score = 1\n    return score\n  end\n  return run(1)\nend\n`;
    expect(messages(`${outer}& outer()\n`)).toEqual([only("score", "run")]);
    expect(lintMessagesInFunction(`\n${outer}return outer()`, "GlobalUsedAsLocal")).toEqual([only("outer", "run"), only("score", "run")]);
  });

  test("a script the author begins with function run() keeps its warning", () => {
    expect(messages("function run()\n  score = 1\n  return score\nend\n& run()\n")).toEqual([only("score", "run")]);
  });

  test("the harness hides the warning of a global only the wrapper it wrote holds", () => {
    expect(lintMessagesInFunction("\nscore = 1\nreturn score", "GlobalUsedAsLocal")).toEqual([]);
  });

  test("a compound write alone assigns nothing", () => {
    expect(messages("function f()\n  score += 1\n  return score\nend\n& f()\n")).toEqual([]);
  });
});

describe("GlobalUsedAsLocal leaves out a use inside a type", () => {
  test.each([
    ["a type alias", `${SCORE}type T = typeof(score)\nlocal x: T? = nil\n& print(x)\n`],
    ["a type alias before the function", `type T = typeof(score)\n${SCORE}`],
    ["a parameter annotation of the same function", "function f(x: typeof(score)?)\n  score = 1\n  print(score)\nend\n& f()\n"],
    ["a return annotation of the same function", "function f(): typeof(score)\n  score = 1\n  return score\nend\n& f()\n"],
    ["an annotation of another function", `${SCORE}function g(x: typeof(score)?)\nend\n& g()\n`],
    ["a local's annotation in another function", `${SCORE}function g()\n  local x: typeof(score)? = nil\n  return x\nend\n& g()\n`],
    ["a type assertion in another function", `${SCORE}function g(x)\n  return x :: typeof(score)\nend\n& g(1)\n`],
    ["a function written in a type", `${SCORE}type T = typeof(function() score = 2 return score end)\n`],
  ])("%s", (_label, source) => {
    const [warning, ...rest] = found(source);
    expect(rest).toEqual([]);
    expect(warning?.message).toBe(only("score", "f"));
    const line = source.split("\n").indexOf("  score = 1");
    expect(warning?.range).toEqual({ start: { line, character: 2 }, end: { line, character: 7 } });
  });

  test("a type in another script", () => {
    expect(programFound({ "main.sd": SCORE, "other.sd": "type T = typeof(score)\n" })).toEqual([`main.sd: ${only("score", "f")}`]);
  });

  test("a type outside the functions that each write the global first", () => {
    expect(messages(`${SCORE_TWICE}type T = typeof(score)\n`)).toEqual([never("score")]);
  });

  test("a use outside the function still silences the warning beside a type", () => {
    expect(messages(`${SCORE}type T = typeof(score)\n& print(score)\n`)).toEqual([]);
  });

  test("a global written only inside a type gets no warning from a read in one function", () => {
    expect(messages("type T = typeof(function() score = 1 return score end)\nfunction f()\n  return score\nend\n& f()\n")).toEqual([]);
  });
});

describe("GlobalUsedAsLocal is silent for a use outside the function", () => {
  test.each([
    ["an interpolation", "Score: {score}\n"],
    ["a narrative logic line", "& print(score)\n"],
    ["a write in a narrative logic line", "& score = 0\n"],
    ["a scene's Luau", "== s\n& print(score)\n"],
    ["a Sparkle handler's statements", "replace layout main {\n button @click={ print(score) }\n}\n"],
    ["a bare Sparkle handler", "replace layout main {\n button @click=score\n}\n"],
    ["a Luau string", "& print(\"score\")\n"],
    ["a member of the globals table", "& print(_G.score)\n"],
    ["a member of the globals table in parentheses", "& print((_G).score)\n"],
    ["a member of the globals table in nested parentheses", "& print(((_G)).score)\n"],
    ["a member of the globals table under a type assertion", "& print((_G :: any).score)\n"],
    ["an index of the globals table", "& print(_G[\"score\"])\n"],
    ["another function", "function g()\n  return score\nend\n& g()\n"],
  ])("%s", (_label, use) => {
    expect(messages(`${SCORE}${use}`)).toEqual([]);
  });

  test("a read in another script", () => {
    expect(programFound({ "main.sd": SCORE, "other.sd": "scene other\n  Score: {score}\nend\n" })).toEqual([]);
  });
});

describe("GlobalUsedAsLocal is silent for a declared or unknown global", () => {
  test.each([
    ["a store", "store score = 0\n"],
    ["a top-level const", "const score = 0\n"],
    ["a local in a script's outermost block", "local score = 0\n"],
  ])("%s", (_label, declaration) => {
    expect(messages(`${declaration}${SCORE}`)).toEqual([]);
  });

  test("a local in another script's outermost block", () => {
    expect(programFound({ "main.sd": SCORE, "other.sd": "scene other\n  & local score = 0\nend\n" })).toEqual([]);
  });

  test("a built-in", () => {
    expect(messages("function f()\n  print = 1\n  return print\nend\n& f()\n")).toEqual([]);
  });

  test("the placeholder", () => {
    expect(messages("function f()\n  _ = 1\n  return _\nend\n& f()\n")).toEqual([]);
  });

  test("a function written in a type", () => {
    expect(messages("type T = typeof(function() score = 1 return score end)\n")).toEqual([]);
  });

  test("a statement holding a syntax error", () => {
    expect(messages("function f()\n  score = 1\n  return score +\nend\n& f()\n")).toEqual([]);
  });

  test("a keyword the grammar reads in place of the name", () => {
    const source = "function f()\n  match = 1\n  return match\nend\n& f()\n";
    expect(messages(source)).toEqual([only("match", "f")]);
    expect(messages(`${source}& match(1)\n`)).toEqual([]);
  });
});

describe("GlobalUsedAsLocal for a global every function writes first", () => {
  test("warns once, in the first script by URI", () => {
    expect(messages(SCORE_TWICE)).toEqual([never("score")]);
    expect(programFound({ "main.sd": "function f()\n  score = 1\n  return score\nend\n& f()\n& g()\n", "other.sd": "function g()\n  score = 2\n  return score\nend\n" })).toEqual([`main.sd: ${never("score")}`]);
  });

  test.each([
    ["a write inside an if", "function h()\n  if true then score = 3 end\n  return score\nend\n& h()\n"],
    ["a write inside a loop", "function h()\n  for i = 1, 2 do score = i end\n  return score\nend\n& h()\n"],
    ["a read by the write's own values", "function h()\n  score = score or 3\nend\n& h()\n"],
    ["a read in a nested function", "function h()\n  local read = function() return score end\n  score = 3\n  return read()\nend\n& h()\n"],
    ["a read before the write", "function h()\n  print(score)\n  score = 3\nend\n& h()\n"],
  ])("a read that may see the old value silences it: %s", (_label, third) => {
    expect(messages(`${SCORE_TWICE}${third}`)).toEqual([]);
  });

  test("a write outside every function silences it", () => {
    expect(messages(`${SCORE_TWICE}== s\n& score = 0\n`)).toEqual([]);
  });
});

describe("GlobalUsedAsLocal over the program", () => {
  test("a .sdm file's mention of the name is a use", () => {
    const compiler = testCompiler();
    compiler.configure({
      files: [
        { uri: "inmemory:///main.sd", type: "script", name: "main", ext: "sd", text: `run "helpers"\n${SCORE}`, version: 1, languageId: "sparkdown" },
        { uri: "inmemory:///helpers.sdm", type: "script", name: "helpers", ext: "sdm", text: "print(score)\n", version: 1, languageId: "sparkdown" },
      ],
    } as never);
    const program: SparkProgram = compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } }).program;
    const all = Object.values(program.diagnostics ?? {}).flat();
    expect(all.filter((d) => d.code === "GlobalUsedAsLocal")).toEqual([]);
  });

  test("an unchanged script gains and loses its warning as another script changes", () => {
    const compiler = testCompiler();
    const file = (path: string, text: string) => ({ uri: `inmemory:///${path}`, type: "script" as const, name: path.replace(/\.sd$/, ""), ext: "sd", text, version: 1, languageId: "sparkdown" });
    compiler.configure({ files: [file("main.sd", "& f()\nReady.\n"), file("subject.sd", "function f()\n  score = 1\n  return score\nend\n"), file("use.sd", "scene use\n  Score: {score}\nend\n")] });
    const count = () => {
      const program: SparkProgram = compiler.compile({ textDocument: { uri: "inmemory:///main.sd" } }).program;
      return (program.diagnostics?.["inmemory:///subject.sd"] ?? []).filter((d) => d.code === "GlobalUsedAsLocal").length;
    };
    const update = (text: string, version: number) => compiler.updateDocument({ textDocument: { uri: "inmemory:///use.sd", version }, contentChanges: [{ text }] });
    expect(count()).toBe(0);
    const tree = compiler.documents.tree("inmemory:///subject.sd");
    update("scene use\n  Ready.\nend\n", 2);
    expect(count()).toBe(1);
    update("scene use\n  Score: {score}\nend\n", 3);
    expect(count()).toBe(0);
    expect(compiler.documents.tree("inmemory:///subject.sd")).toBe(tree);
  });
});
