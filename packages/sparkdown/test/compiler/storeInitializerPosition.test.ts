import { describe, expect, test } from "vitest";
import { SparkdownCompiler } from "../../src/compiler/SparkdownCompiler";
import { coded, reportText } from "../reportText";

const URI = "file:///project/main.sd";

const uriOf = (name: string) => `file:///project/${name}.sd`;

function diagnosticsOf(files: Record<string, string>) {
  const compiler = new SparkdownCompiler();
  compiler.configure({
    useBuiltinsPrelude: true,
    files: Object.entries(files).map(([name, text]) => ({
      uri: uriOf(name),
      type: "script",
      name,
      ext: "sd",
      text,
      version: 1,
      languageId: "sparkdown",
    })),
  });
  const { program } = compiler.compile({ textDocument: { uri: URI } });
  return program.diagnostics ?? {};
}

const initializerDiagnostics = (source: string) =>
  (diagnosticsOf({ main: source })[URI] ?? []).filter(({ code }) => String(code).startsWith("starting-value-"));

const errorsOf = (files: Record<string, string>): string[] =>
  Object.entries(diagnosticsOf(files)).flatMap(([uri, list]) =>
    (list as any[])
      .filter(({ severity }) => severity === 1)
      .map((diagnostic) => {
        const { start, end } = diagnostic.range;
        return `${uri.split("/").at(-1)} ${start.line}:${start.character}-${end.line}:${end.character} ${reportText(diagnostic)}`;
      }),
  );

describe("store initialized from another variable", () => {
  const early = (name: string, store: string) => coded("starting-value-set-later", { name, store });
  const built = (name: string, store: string) => coded("starting-value-built-later", { name, store });

  test.each<[string, Record<string, string>, string]>([
    ["a store below", { main: "store b = a\nstore a = 1\n" }, `main.sd 0:10-0:11 ${early("a", "b")}`],
    ["a store below, in parentheses", { main: "store b = (a)\nstore a = 1\n" }, `main.sd 0:11-0:12 ${early("a", "b")}`],
    ["a store below, by the globals table", { main: "store b = _G.a\nstore a = 1\n" }, `main.sd 0:10-0:14 ${early("a", "b")}`],
    ["a field of a store below", { main: "store b = a.x\nstore a = { x = 1 }\n" }, `main.sd 0:10-0:13 ${early("a", "b")}`],
    ["another name of its own line", { main: "store a, b = 1, a\n" }, `main.sd 0:16-0:17 ${early("a", "b")}`],
    ["a store of a script read later", { main: "store b = a\n", other: "store a = 1\n" }, `main.sd 0:10-0:11 ${early("a", "b")}`],
    ["a define that reads it", { main: "store b = note\ndefine note {\n  page = b\n}\n" }, `main.sd 0:10-0:14 ${built("note", "b")}`],
    [
      "a definition of a kind that reads it",
      { main: "store b = note.first\ndefine note {\n  page = 1\n}\ndefine note.first {\n  page = b\n}\n" },
      `main.sd 0:10-0:20 ${built("note.first", "b")}`,
    ],
    [
      "a field that an override fills from it",
      { main: "store b = note.page\ndefine note {\n  page = 1\n}\noverride note {\n  page = b\n}\n" },
      `main.sd 0:10-0:19 ${built("note", "b")}`,
    ],
    ["itself", { main: "store b = b\n" }, `main.sd 0:10-0:11 ${coded("starting-value-of-itself", { name: "b" })}`],
  ])("reports on a store initialized from %s, which takes its value later", (_, files, error) => {
    expect(errorsOf({ ...files, main: `${files["main"]}\nscene start\n  Hi.\nend\n` })).toEqual([error]);
  });

  const IN_NOTE = "define note { page = c }\n";
  const LISTED = "define note { items = { c, 3 } }\n";
  const NUMBERED = "define note {\n  [1] = c\n  [2] = 3\n}\n";
  const CUT = "function cut(t, page)\n  local u = t\n  u.page = page\n  return page\nend\n";
  const TWO = "function two(x)\n  return x, 2\nend\n";

  test.each<[string, Record<string, string>, string]>([
    ["the fallback of an `or`", { main: "store b = a or 0\nstore a = 10\n" }, `main.sd 0:10-0:11 ${early("a", "b")}`],
    ["a table", { main: "store b = { v = a }\nstore a = 10\n" }, `main.sd 0:16-0:17 ${early("a", "b")}`],
    ["the key of a table", { main: "store b = { [a] = 1 }\nstore a = 10\n" }, `main.sd 0:13-0:14 ${early("a", "b")}`],
    ["arithmetic, in place of the error it raises", { main: "store b = a + 0\nstore a = 10\n" }, `main.sd 0:10-0:11 ${early("a", "b")}`],
    ["a text", { main: 'store b = "v {a}"\nstore a = 10\n' }, `main.sd 0:14-0:15 ${early("a", "b")}`],
    ["the condition of an `if`", { main: "store b = if a then 1 else 2\nstore a = 10\n" }, `main.sd 0:13-0:14 ${early("a", "b")}`],
    ["an index", { main: 'store b = a["x"]\nstore a = { x = 1 }\n' }, `main.sd 0:10-0:11 ${early("a", "b")}`],
    ["what a builtin is given", { main: "store b = tostring(a)\nstore a = 10\n" }, `main.sd 0:19-0:20 ${early("a", "b")}`],
    ["what a function is given", { main: `store n, m = two(a)\nstore a = 10\n${TWO}` }, `main.sd 0:17-0:18 ${early("a", "n")}`],
    ["a call of it", { main: "store b = a()\nstore a = function() return 3 end\n" }, `main.sd 0:10-0:11 ${early("a", "b")}`],
    ["another name of its own line, in a sum", { main: "store a, b = 1, a + 1\n" }, `main.sd 0:16-0:17 ${early("a", "b")}`],
    ["a store of a script read later", { main: "store b = a or 0\n", other: "store a = 1\n" }, `main.sd 0:10-0:11 ${early("a", "b")}`],
    ["a define that reads the store, in a table", { main: "store b = { v = note.page }\ndefine note { page = b }\n" }, `main.sd 0:16-0:25 ${built("note", "b")}`],
    ["itself, in an `or`", { main: "store b = b or 1\n" }, `main.sd 0:10-0:11 ${coded("starting-value-of-itself", { name: "b" })}`],
    ["a field of a define", { main: `${IN_NOTE}store b = note.page\nstore c = 1\n` }, `main.sd 0:21-0:22 ${early("c", "note")}`],
    ["a field of a define, in an `or`", { main: `${IN_NOTE}store b = note.page or 0\nstore c = 1\n` }, `main.sd 0:21-0:22 ${early("c", "note")}`],
    ["a field of a define, with the store above the reader", { main: `${IN_NOTE}store c = 1\nstore b = note.page\n` }, `main.sd 0:21-0:22 ${early("c", "note")}`],
    ["a field of a define that two stores read", { main: `${IN_NOTE}store b = note.page\nstore d = note.page\nstore c = 1\n` }, `main.sd 0:21-0:22 ${early("c", "note")}`],
    ["a whole define", { main: `${IN_NOTE}store b = note\nstore c = 1\n` }, `main.sd 0:21-0:22 ${early("c", "note")}`],
    ["a field of a define that reads another define", { main: "define inner { p = c }\ndefine note { page = inner.p }\nstore b = note.page\nstore c = 1\n" }, `main.sd 0:19-0:20 ${early("c", "inner")}`],
    ["a nested field of a define", { main: "define note { page = { x = c, y = 3 } }\nstore b = note.page.x\nstore c = 1\n" }, `main.sd 0:27-0:28 ${early("c", "note")}`],
    ["a field that a definition inherits", { main: "define tool { power = c }\ndefine tool.axe { }\nstore b = tool.axe.power\nstore c = 1\n" }, `main.sd 0:22-0:23 ${early("c", "tool")}`],
    ["a field of a definition of a kind", { main: "define tool { power = 1 }\ndefine tool.axe { power = c }\nstore b = tool.axe.power\nstore c = 1\n" }, `main.sd 1:26-1:27 ${early("c", "tool.axe")}`],
    ["a field of a define above that reads the store", { main: "define note { page = b }\nstore b = note.page\n" }, `main.sd 1:10-1:19 ${coded("starting-value-of-itself", { name: "b" })}`],
    ["an item of a define's list", { main: `${LISTED}store b = note.items[1]\nstore c = 1\n` }, `main.sd 0:24-0:25 ${early("c", "note")}`],
    ["a numbered field of a define", { main: `${NUMBERED}store b = note[1]\nstore c = 1\n` }, `main.sd 1:8-1:9 ${early("c", "note")}`],
    ["a value past its last name, in place of the error it raises", { main: "store b = 1, a + 0\nstore a = 10\n" }, `main.sd 0:13-0:14 ${early("a", "b")}`],
    ["a value past its last name, in an `or`", { main: "store b = 1, a or 0\nstore a = 10\n" }, `main.sd 0:13-0:14 ${early("a", "b")}`],
    ["a value past the last of several names", { main: "store b, d = 1, 2, 3, a or 0\nstore a = 10\n" }, `main.sd 0:22-0:23 ${early("a", "d")}`],
    ["a field beside one that an override writes", { main: "define note { page = c, line = 1 }\noverride note { line = 2 }\nstore b = note.page\nstore c = 1\n" }, `main.sd 0:21-0:22 ${early("c", "note")}`],
    ["a field of a definition that another holds", { main: "define inner { p = 1 }\ndefine inner.one { p = c }\ndefine note { page = inner.one }\nstore b = note.page.p\nstore c = 1\n" }, `main.sd 1:23-1:24 ${early("c", "inner.one")}`],
  ])("reports on a later store that a starting value reads in %s", (_, files, error) => {
    expect(errorsOf({ ...files, main: `${files["main"]}\nscene start\n  Hi.\nend\n` })).toEqual([error]);
  });

  test.each([
    ["a store above, in an `or`", "store a = 10\nstore b = a or 0\n"],
    ["a function value that reads a later store", "store b = { f = function() return a end }\nstore a = 10\n"],
    ["a function value with a parameter of a later store's name", "store b = { f = function(a) return a end }\nstore a = 10\n"],
    ["a table that holds a function declared below", "store b = { f = two }\n" + TWO],
    ["a constant declared below, in a sum", "store b = k + 1\nconst k = 2\n"],
    ["a name nothing declares, in an `or`", "store b = nope or 1\n"],
    ["a field beside one that reads a later store", "define note {\n  page = c\n  line = 3\n}\nstore b = note.line\nstore c = 1\n"],
    ["a field beside one that reads a later store, by its key", 'define note {\n  page = c\n  line = 3\n}\nstore b = note["line"]\nstore c = 1\n'],
    ["an item beside one that reads a later store", `${LISTED}store b = note.items[2]\nstore c = 1\n`],
    ["a numbered field beside one that reads a later store", `${NUMBERED}store b = note[2]\nstore c = 1\n`],
    ["a value past its last name that reads a store above", "store a = 10\nstore b = 1, a + 0\n"],
    ["a name nothing declares, past its last name", "store b = 1, nope\n"],
    ["a nested field beside one that reads a later store", "define note { page = { x = c, y = 3 } }\nstore b = note.page.y\nstore c = 1\n"],
    ["a field through a define that reads a later store elsewhere", "define inner {\n  p = 3\n  q = c\n}\ndefine note { page = inner }\nstore b = note.page.p\nstore c = 1\n"],
    ["a field that an override fills again", `${IN_NOTE}override note { page = 2 }\nstore b = note.page\nstore c = 1\n`],
    ["a definition that is replaced", "define tool { power = 1 }\ndefine tool.axe { power = c }\nreplace tool.axe { power = 2 }\nstore b = tool.axe\nstore c = 1\n"],
    ["a field that a definition writes over its kind", "define tool { power = c }\ndefine tool.axe { power = 2 }\nstore b = tool.axe.power\nstore c = 1\n"],
    ["a method that reads a later store", "define note {\n  function read()\n    return c\n  end\n}\nstore b = note\nstore c = 1\n"],
    ["a field that an override fills from it, in an `or`", "define note { page = 1 }\nstore b = note.page or 0\noverride note { page = b }\n"],
    ["a builtin's field that an override below fills from it, in a table", "store b = { v = game.loading }\noverride game {\n  loading = { percent = b }\n}\n"],
    ["a definition that a call changes above an override, by its field alone", `${CUT}define note { page = 1 }\nstore a = cut(note, 2)\nstore b = note.page\nstore d = cut(note, 3)\noverride note { page = 5 }\n`],
    ["a definition that a call changes above an override, in a sum", `${CUT}define note { page = 1 }\nstore a = cut(note, 2)\nstore b = note.page + 0\nstore d = cut(note, 3)\noverride note { page = 5 }\n`],
    ["a define below, built from a store between", `store b = note.page\nstore c = 1\n${IN_NOTE}`],
    ["a definition's field that an override's nil removes", "define tool { power = 1 }\ndefine tool.axe { power = c }\noverride tool.axe { power = nil }\nstore b = tool.axe.power\nstore c = 1\n"],
    ["a kind's field that an override's nil removes", `${IN_NOTE}override note { page = nil }\nstore b = note.page\nstore c = 1\n`],
    ["a definition of a kind whose field an override's nil removes", "define tool { power = c }\noverride tool { power = nil }\ndefine tool.axe { size = 1 }\nstore b = tool.axe\nstore c = 1\n"],
    ["a nested field that an override's nil removes", "define note { page = { x = c, y = 3 } }\noverride note { page = { x = nil } }\nstore b = note.page\nstore c = 1\n"],
    ["a field of a kind that an override's nil shows again", "define tool { power = c }\ndefine tool.axe { power = 2 }\noverride tool.axe { power = nil }\nstore b = tool.axe.power\nstore c = 1\n"],
    ["a field beside one that an override's nil removes", "define note { page = { x = 1, y = c } }\noverride note { page = { x = nil } }\nstore b = note.page.y\nstore c = 1\n"],
    ["an item of a kind's list that an override replaces with a nil", "define bag { items: any = { c, 2 } }\noverride bag { items { [2] = nil } }\nstore b = bag.items[1]\nstore c = 1\n"],
    ["an item of a kind's list that an override replaces with fewer items", "define bag { items: any = { 10, 20, c } }\noverride bag { items { [1] = nil, [2] = 25 } }\nstore b = bag.items[3]\nstore c = 1\n"],
    ["an item of a definition's list that an override replaces with a nil", "define bag { items: any = { 1, 2 } }\ndefine bag.probe { items = { c, 20 } }\noverride bag.probe { items { [2] = nil } }\nstore b = bag.probe.items[1]\nstore c = 1\n"],
    ["an item of a definition's list that an override replaces with fewer items", "define bag { items: any = { 1, 2 } }\ndefine bag.probe { items = { 10, 20, c } }\noverride bag.probe { items { [1] = nil, [2] = 25 } }\nstore b = bag.probe.items[3]\nstore c = 1\n"],
    ["an item of a list that an override replaces with a named nil", "define bag { items: any = { c, 2 } }\noverride bag { items { a = nil } }\nstore b = bag.items[1]\nstore c = 1\n"],
    ["an item of a list that an override replaces with a named field", "define bag { items: any = { c, 2 } }\noverride bag { items = { a = 1 } }\nstore b = bag.items[1]\nstore c = 1\n"],
    ["a field that an override's nil removes from an inherited definition", "define weapon { power: any = c, weight = 3 }\ndefine weapon.axe { }\ndefine soldier { equipped = weapon.axe }\ndefine soldier.max { }\noverride soldier.max { equipped { power = nil } }\nstore b = soldier.max.equipped.power\nstore c = 1\n"],
    ["a held definition from which an override's nil removes a field", "define weapon { power: any = c, weight = 3 }\ndefine weapon.axe { }\ndefine soldier { equipped = weapon.axe }\ndefine soldier.max { equipped = weapon.axe }\noverride soldier.max { equipped { power = nil } }\nstore b = soldier.max.equipped\nstore c = 1\n"],
    ["a field of a held definition that an override fills again", "define weapon { power: any = c, weight = 3 }\ndefine weapon.axe { }\ndefine soldier { equipped = weapon.axe }\noverride weapon.axe { power = 2 }\nstore b = soldier.equipped.power\nstore c = 1\n"],
    ["a field of a definition built on another, which is replaced", "define tool { power = 1 }\ndefine tool.axe { power = c }\ndefine tool.hatchet as axe { }\nreplace tool.hatchet { size = 2 }\nstore b = tool.hatchet.power\nstore c = 1\n"],
    ["an item of a kind's list that a definition writes a table over", "define bag { items: any = { c, 2 } }\ndefine bag.probe { items = { a = 1 } }\nstore b = bag.probe.items[1]\nstore c = 1\n"],
    ["a held definition whose late field a definition writes over", "define weapon { power: any = c, weight = 3 }\ndefine weapon.axe { }\ndefine soldier { equipped = weapon.axe }\ndefine soldier.max { equipped = { power = 2 } }\nstore b = soldier.max.equipped\nstore c = 1\n"],
  ])("does not report on a store that starts with %s", (_, source) => {
    expect(errorsOf({ main: `${source}\nscene start\n  Hi.\nend\n` })).toEqual([]);
  });

  const DOUBLE = "function double(x)\n  return x * 2\nend\n";
  const NOTES = "define note {\n  page = 1\n}\ndefine note.first {\n  page = 1\n}\ndefine note.second {\n  page = 1\n}\n";

  test.each([
    ["a name nothing declares", "store a = nope\n", "not-found", "nope"],
    ["a scene", "store a = start\nscene start\n  Hi.\nend\n", "place", "start"],
    ["a function a table holds", "store t = {}\nfunction t.run(x)\n  return x\nend\nstore a = t.run\n", "running", "t.run"],
    ["a nested function, by its path", "function outer()\n  function inner()\n    return 1\n  end\nend\nstore a = outer.inner\n", "not-found", "outer.inner"],
    ["a nested function, by its name beside it", "function outer()\n  function inner()\n    return 1\n  end\n  store a = inner\nend\n", "running", "inner"],
    ["a nested function, by its name inside it", "function outer()\n  function inner()\n    store a = inner\n  end\nend\n", "running", "inner"],
    ["a local function, by its name inside it", "function outer()\n  local function inner()\n    store a = inner\n  end\nend\n", "running", "inner"],
    ["a builtin","store a = tostring\n", "builtin", "tostring"],
    ["a method a table holds", "store t = {}\nfunction t:run()\n  return 1\nend\nstore a = t.run\n", "running", "t.run"],
    ["a field a define does not hold", "define note {\n  page = 1\n}\nstore a = note.line\n", "not-found", "note.line"],
    ["a definition a kind does not hold", "define note {\n  page = 1\n}\nstore a = note.last\n", "not-found", "note.last"],
    ["a builtin kind", "store a = color\n", "builtin", "color"],
    ["the globals table", "store a = _G\n", "builtin", "_G"],
    ["a name only a scene assigns", "store a = late\nscene start\n  & late = 1\nend\n", "running", "late"],
    ["a branch", "scene start\n  branch leaf\n    Hi.\n  end\nend\nstore a = start.leaf\n", "place", "start.leaf"],
    ["a library", "store a = math\n", "builtin", "math"],
    ["a function of a library", "store a = math.floor\n", "builtin", "math.floor"],
    ["an image no script defines", "store a = image.hero\n", "not-defined", "image.hero"],
    ["a field that an override gives another definition", `${NOTES}override note.first {\n  declare line = 2\n}\nstore a = note.second.line\n`, "not-found", "note.second.line"],
    ["a name nothing declares, by the globals table, beside a parameter of the name", "function g(nope)\n  store a = _G.nope\nend\n", "not-found", "_G.nope"],
    ["a name nothing declares, by the globals table, beside a local of the name", "function g()\n  local nope = 1\n  store a = _G.nope\nend\n", "not-found", "_G.nope"],
    ["a builtin kind, by the globals table, beside a parameter of the name", "function g(color)\n  store a = _G.color\nend\n", "builtin", "_G.color"],
    ["a style", "define style.box {\n  width = 3\n}\nstore a = style.box\n", "style", "style.box"],
    ["a field of a style that reads a store", "store w = 4\ndefine style.box {\n  width = w\n}\nstore a = style.box.width\n", "style", "style.box.width"],
    ["a parameter of a function's name", `${DOUBLE}function g(double)\n  store a = double\nend\n`, "running", "double"],
  ])("reports on a store initialized from %s", (_, source, problem, name) => {
    const found = initializerDiagnostics(source);
    expect(found).toMatchObject([{ severity: 1, code: `starting-value-${problem}`, data: { values: { name, store: "a" } } }]);
    const { line, character } = found[0]!.range.start;
    expect(source.split("\n")[line]!.slice(0, character).trim()).toBe("store a =");
  });

  test.each([
    ["a function", `${DOUBLE}store a = double\n`],
    ["a function declared below", `store a = double\n${DOUBLE}`],
    ["a number", "store a = 2\n"],
    ["a string", 'store a = "text"\n'],
    ["a boolean", "store a = true\n"],
    ["a constant", "const c = 1\nstore a = c\n"],
    ["a field of a constant", "store a = c.x\nconst c = { x = 1 }\n"],
    ["a store that holds a function", `${DOUBLE}store x = double\nstore a = x\n`],
    ["a store, by the globals table, beside a parameter of the name", "store x = 1\nfunction g(x)\n  store a = _G.x\nend\n"],
    ["a store of a function's name", `${DOUBLE}store double = 3\nstore a = double\n`],
  ])("does not report a store initialized from %s", (_, source) => {
    expect(initializerDiagnostics(source)).toHaveLength(0);
  });
});

describe("a store misplaced in a scene, initialized from a name the scene declares too (I-4026)", () => {
  const startingValueErrors = (...body: string[]) =>
    errorsOf({ main: ["store a = 5", "store t = { x = 5 }", "scene start", ...body, "end", ""].join("\n") }).filter((line) => /starting-value-/.test(line));

  test.each([
    ["a local below it", ["  store b = a", "  local a = 7", "  Got {b} {a}."]],
    ["a local below it, by its field", ["  store b = t.x", "  local t = { x = 7 }", "  Got {b} {t.x}."]],
    ["a local of an arm in braces above it", ["  Shown {cycle | local a = 1 a | 2 end}.", "  store b = a", "  Got {b}."]],
  ])("has no error about its value, past %s", (_name, body) => {
    expect(startingValueErrors(...body)).toEqual([]);
  });

  test("is told that a local above it has no value yet", () => {
    expect(startingValueErrors("  local a = 7", "  store b = a", "  Got {b} {a}.")).toEqual([
      `main.sd 4:12-4:13 ${coded("starting-value-running", { name: "a", store: "b" })}`,
    ]);
  });
});
