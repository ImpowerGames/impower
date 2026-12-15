import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const URI = "inmemory:///main.sd";

const SCENE = "\n\nscene start\n  Hi.\nend\n";

const inScene = (line: string) => `scene start\n  ${line}\n  Hi.\nend\n`;

function collisionsOf(text: string): string[] {
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }] });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return Object.values(program.diagnostics ?? {})
    .flat()
    .flatMap((d: any) => {
      const name = /^`(\w+)` is a builtin global, so it cannot also be the name of a scene or function$/.exec(String(d.message?.value ?? d.message))?.[1];
      const { start, end } = d.range;
      return name ? [`${name} ${start.line}:${start.character}-${end.line}:${end.character}`] : [];
    });
}

describe("a scene, function or orphan branch named after a builtin global is refused (I-3392)", () => {
  test.each([
    ["inside a scene", "scene start\n  local function mixer()\n    return 1\n  end\n  Result: {mixer()}\nend\n"],
    ["at the top level", `local function game()\n  return 1\nend${SCENE}`],
    ["after `&` inside a scene", inScene("& local function game() return 1 end")],
  ])("a local function %s draws no report", (_, text) => {
    expect(collisionsOf(text)).toEqual([]);
  });

  test("a function inside another function draws no report", () => {
    expect(collisionsOf(`function outer()\n  function game() return 1 end\n  return 2\nend${SCENE}`)).toEqual([]);
  });

  test.each([
    ["a function inside a scene", inScene("function game() return 1 end"), "game 1:11-1:15"],
    ["an attributed function on its attribute's line", `@native function game() return 1 end${SCENE}`, "game 0:17-0:21"],
    ["an attributed function below its attribute", `@native\nfunction game()\n  return 1\nend${SCENE}`, "game 0:0-3:3"],
    ["an attributed function below a comment holding its name", `@native -- config\nfunction config()\n  return 1\nend${SCENE}`, "config 0:11-0:17"],
    ["a function named on the line after its keyword", `function\n  game()\n  return 1\nend${SCENE}`, "game 0:0-3:3"],
  ])("%s is reported at the name on its first line, or across the function", (_, text, report) => {
    expect(collisionsOf(text)).toEqual([report]);
  });

  test.each([
    ["outside any scene", `branch game\n  Ho.\nend${SCENE}`, ["game 0:7-0:11"]],
    ["after another orphan branch", `branch deep\n  Ho.\nend\nbranch game\n  Ho.\nend${SCENE}`, ["game 3:7-3:11"]],
    ["after a function", `function a() return 1 end\nbranch game\n  Ho.\nend${SCENE}`, ["game 1:7-1:11"]],
    ["inside a scene", "scene start\n  Hi.\n  branch game\n    Ho.\n  end\nend\n", []],
    ["after a scene has closed", "scene start\n  Hi.\nend\nbranch game\n  Ho.\nend\n", []],
    ["after a scene and an external", "scene start\n  Hi.\nend\nexternal foo()\nbranch game\n  Ho.\nend\n", ["game 4:7-4:11"]],
  ])("a branch %s is reported only when no scene holds it", (_, text, reports) => {
    expect(collisionsOf(text)).toEqual(reports);
  });

  test.each([
    ["alone", "& function game()\n  return 1\nend", ["game 0:11-0:15"]],
    ["with const", "& const function game()\n  return 1\nend", ["game 0:17-0:21"]],
    ["after another function", "& function a() return 1 end; function game() return 2 end", ["game 0:38-0:42"]],
    ["after a store", "& store x = 1; function game()\n  return 1\nend", ["game 0:24-0:28"]],
    ["after a statement that declares nothing", "& x = 2; function game() return 1 end", []],
    ["before a local", "& function game() return 1 end; local b = 2", []],
    ["with an attribute", "& @native function game() return 1 end", ["game 0:19-0:23"]],
    ["after an empty statement", "& function a() return 1 end; ; function game() return 1 end", []],
  ])("at the top level, a function marked with `&` is reported when its whole line declares: %s", (_, marked, reports) => {
    expect(collisionsOf(`${marked}${SCENE}`)).toEqual(reports);
  });

  test.each([
    ["alone", "& function game() return 1 end", ["game 1:13-1:17"]],
    ["with an attribute", "& @native function game() return 1 end", ["game 1:21-1:25"]],
    ["before a statement that does not parse", "& function game() return 1 end; scene late", ["game 1:13-1:17"]],
    ["before a local", "& function game() return 1 end; local b = 2", []],
    ["before a store", "& function game() return 1 end; store b = 2", []],
    ["after a function", "& function a() return 1 end; function game() return 2 end", []],
    ["after a statement with no separator", "& x = 2 function game() return 1 end", []],
  ])("inside a scene, a function marked with `&` is reported when its line runs one statement: %s", (_, marked, reports) => {
    expect(collisionsOf(inScene(marked))).toEqual(reports);
  });

  test.each([
    ["alone on its line", "scene game\n  Hi.\nend\n", ["game 0:6-0:10"]],
    ["indented, with a parameter of the same name", "  scene game(game)\n    Hi.\n  end\n", ["game 0:8-0:12"]],
    ["without its `end`", "scene config", ["config 0:6-0:12"]],
    ["twice", "scene game\n  Hi.\nend\nscene game\n  Ho.\nend\n", ["game 0:6-0:10", "game 3:6-3:10"]],
    ["beside a function of the same name", "scene game\n  Hi.\nend\nfunction game() return 1 end\n", ["game 0:6-0:10", "game 3:9-3:13"]],
    ["under a name no builtin has", "scene intro\n  Hi.\nend\n", []],
  ])("a scene is reported at its name: %s", (_, text, reports) => {
    expect(collisionsOf(text).sort()).toEqual(reports);
  });

  test.each([
    ["after a store", `store x = 1 --[[c]] function game() return 1 end${SCENE}`, ["game 0:29-0:33"]],
    ["after a constant", `const x = 1 --[[c]] function game() return 1 end${SCENE}`, ["game 0:29-0:33"]],
    ["after a store of the same name", `store game = 1 --[[c]] function game() return 1 end${SCENE}`, ["game 0:6-0:10"]],
    ["named on the line after its keyword", `store x = 1 --[[c]] function\n  game()\n  return 1\nend${SCENE}`, ["game 0:20-3:3"]],
    ["after a store whose value spans lines", `store x = (\n  1\n) --[[c]] function game() return 1 end${SCENE}`, ["game 2:19-2:23"]],
    ["after a store below a scene's external", "scene start\n  external foo()\n  store x = 1 --[[c]] function game() return 1 end\nend\n", ["game 2:31-2:35"]],
    ["after a local below a scene's external", "scene start\n  external foo()\n  local x = 1 --[[c]] function game() return 1 end\nend\n", ["game 2:31-2:35"]],
    ["on a marked line whose store runs into an assignment", `& store x = 1 --[[c]] x = 2; function game() return 1 end${SCENE}`, []],
    ["on a marked line that also calls a function", `& function game() return 1 end; store x = 1 --[[c]] foo()${SCENE}`, []],
    ["on a marked line that also assigns", `& function game() return 1 end; const x = 1 --[[c]] y = 2${SCENE}`, []],
  ])("a function joined to another statement by a block comment is reported when the story holds it: %s", (_, text, reports) => {
    expect(collisionsOf(text)).toEqual(reports);
  });

  test("functions of one name on one line share a single report at the name's first place on the line", () => {
    expect(collisionsOf(`& function game() return 1 end; function game() return 2 end${SCENE}`)).toEqual(["game 0:11-0:15"]);
    expect(collisionsOf(inScene("local function game() return 1 end function game() return 2 end"))).toEqual(["game 1:17-1:21"]);
  });
});

describe("a declaration named after a builtin type is refused (I-3392)", () => {
  const conflictsOf = (text: string) => {
    const compiler = new SparkdownCompiler();
    compiler.configure({
      definitions: { builtins: { character: {} } },
      files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
    } as never);
    const { program } = compiler.compile({ textDocument: { uri: URI } });
    return Object.values(program.diagnostics ?? {})
      .flat()
      .flatMap((d: any) => /Conflicts with builtin type `(\w+)`/.exec(String(d.message?.value ?? d.message))?.[1] ?? []);
  };

  test.each([["character"], ["toString"], ["constructor"]])("`%s` as a store, a local and an unnamed function's parameter", (name) => {
    expect(conflictsOf(`store ${name} = 1${SCENE}`)).toEqual([name]);
    expect(conflictsOf(inScene(`local ${name} = 1`))).toEqual([name]);
    expect(conflictsOf(`store f = function(${name}) return 1 end${SCENE}`)).toEqual([name]);
  });

  test("a name no builtin type carries draws no report", () => {
    expect(conflictsOf(`store mood = 1${SCENE}`)).toEqual([]);
  });
});
