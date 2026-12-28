import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { reportText } from "../reportText";

const URI = "inmemory:///main.sd";

const SCENE = "\n\nscene start\n  Hi.\nend\n";

const inScene = (line: string) => `scene start\n  ${line}\n  Hi.\nend\n`;

function compilerOf(text: string, uri = URI): SparkdownCompiler {
  const compiler = new SparkdownCompiler();
  const ext = uri.slice(uri.lastIndexOf(".") + 1);
  compiler.configure({ files: [{ uri, type: "script", name: "main", ext, text, version: 1, languageId: ext === "luau" ? "luau" : "sparkdown" }] });
  return compiler;
}

function reportsOf(compiler: SparkdownCompiler, uri: string): string[] {
  const { program } = compiler.compile({ textDocument: { uri } });
  return Object.values(program.diagnostics ?? {})
    .flat()
    .flatMap((d: any) => {
      const name = /^`(\w+)` is a builtin global, so it cannot also be the name of a scene or function$/.exec(String(reportText(d)))?.[1];
      const { start, end } = d.range;
      return name ? [`${name} ${start.line}:${start.character}-${end.line}:${end.character}`] : [];
    });
}

function insertAtTop(compiler: SparkdownCompiler, uri: string, text: string): void {
  const start = { line: 0, character: 0 };
  compiler.updateDocument({ textDocument: { uri, version: 2 }, contentChanges: [{ range: { start, end: start }, text }] });
}

const collisionsOf = (text: string): string[] => reportsOf(compilerOf(text), URI);

describe("a scene, function or orphan branch named after a builtin global is refused (I-3392)", () => {
  test.each([
    ["within a scene", "scene start\n  local function mixer()\n    return 1\n  end\n  Result: {mixer()}\nend\n"],
    ["in top-level code", `local function game()\n  return 1\nend${SCENE}`],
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
    ["an attributed function below its attribute", `@native\nfunction game()\n  return 1\nend${SCENE}`, "game 1:9-1:13"],
    ["an attributed function below a comment holding its name", `@native -- config\nfunction config()\n  return 1\nend${SCENE}`, "config 1:9-1:15"],
    ["a function named on the line after its keyword", `function\n  game()\n  return 1\nend${SCENE}`, "game 1:2-1:6"],
    ["a function after a block comment holding its name", `& --[[ game ]] function game()\n  return 1\nend${SCENE}`, "game 0:24-0:28"],
    ["a function after a local function of its name", inScene("local function game() return 1 end function game() return 2 end"), "game 1:46-1:50"],
  ])("%s is reported at its name", (_, text, report) => {
    expect(collisionsOf(text)).toEqual([report]);
  });

  test.each([
    ["outside any scene", `branch game\n  Ho.\nend${SCENE}`, ["game 0:7-0:11"]],
    ["after another orphan branch", `branch deep\n  Ho.\nend\nbranch game\n  Ho.\nend${SCENE}`, ["game 3:7-3:11"]],
    ["after a function", `function a() return 1 end\nbranch game\n  Ho.\nend${SCENE}`, ["game 1:7-1:11"]],
    ["within a scene", "scene start\n  Hi.\n  branch game\n    Ho.\n  end\nend\n", []],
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
    ["after a store of the same name", `store game = 1 --[[c]] function game() return 1 end${SCENE}`, ["game 0:32-0:36"]],
    ["named on the line after its keyword", `store x = 1 --[[c]] function\n  game()\n  return 1\nend${SCENE}`, ["game 1:2-1:6"]],
    ["after a store whose value spans lines", `store x = (\n  1\n) --[[c]] function game() return 1 end${SCENE}`, ["game 2:19-2:23"]],
    ["after a store below a scene's external", "scene start\n  external foo()\n  store x = 1 --[[c]] function game() return 1 end\nend\n", ["game 2:31-2:35"]],
    ["after a local below a scene's external", "scene start\n  external foo()\n  local x = 1 --[[c]] function game() return 1 end\nend\n", ["game 2:31-2:35"]],
    ["on a marked line whose store runs into an assignment", `& store x = 1 --[[c]] x = 2; function game() return 1 end${SCENE}`, []],
    ["on a marked line that also calls a function", `& function game() return 1 end; store x = 1 --[[c]] foo()${SCENE}`, []],
    ["on a marked line that also assigns", `& function game() return 1 end; const x = 1 --[[c]] y = 2${SCENE}`, []],
  ])("a function joined to another statement by a block comment is reported when the story holds it: %s", (_, text, reports) => {
    expect(collisionsOf(text)).toEqual(reports);
  });

  test("functions of one name on one line are each reported at their own name", () => {
    expect(collisionsOf(`& function game() return 1 end; function game() return 2 end${SCENE}`)).toEqual(["game 0:11-0:15", "game 0:41-0:45"]);
  });

  test("a function is reported at its name after an edit moves it down", () => {
    const compiler = compilerOf(`@native -- config\nfunction config()\n  return 1\nend${SCENE}`);
    expect(reportsOf(compiler, URI)).toEqual(["config 1:9-1:15"]);
    insertAtTop(compiler, URI, "store x = 1\n\n");
    expect(reportsOf(compiler, URI)).toEqual(["config 3:9-3:15"]);
  });

  test.each([
    ["below a comment holding its name", "@native -- config\nfunction config()\n  return 1\nend\n", ["config 1:9-1:15"], ["config 2:9-2:15"]],
    ["below its attribute", "@native\nfunction game()\n  return 1\nend\n", ["game 1:9-1:13"], ["game 2:9-2:13"]],
    ["twice on one line", "function game() return 1 end function game() return 2 end\n", ["game 0:9-0:13", "game 0:38-0:42"], ["game 1:9-1:13", "game 1:38-1:42"]],
  ])("a function of a .luau script is reported at its name, and after an edit moves it: %s", (_, text, reports, moved) => {
    const uri = "inmemory:///helpers.luau";
    const compiler = compilerOf(text, uri);
    expect(reportsOf(compiler, uri)).toEqual(reports);
    insertAtTop(compiler, uri, "\n");
    expect(reportsOf(compiler, uri)).toEqual(moved);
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
      .flatMap(({ code, data }) => (String(code).endsWith("-named-as-builtin-type") ? [data.values.name] : []));
  };

  test("the type's name as a store, a local and an unnamed function's parameter", () => {
    expect(conflictsOf(`store character = 1${SCENE}`)).toEqual(["character"]);
    expect(conflictsOf(inScene(`local character = 1`))).toEqual(["character"]);
    expect(conflictsOf(`store f = function(character) return 1 end${SCENE}`)).toEqual(["character"]);
  });

  test("a name no builtin type carries draws no report", () => {
    expect(conflictsOf(`store mood = 1${SCENE}`)).toEqual([]);
  });
});
