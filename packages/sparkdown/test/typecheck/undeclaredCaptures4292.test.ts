import { describe, expect, test } from "vitest";
import { FastTier } from "../../src/compiler/documents/FastTier";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";
import { MAIN, compilerOf, edit, found, lines, missing, programOf, reported, scene, textOf, unknown } from "./undeclaredNameReports";

const LIMIT = 240_000;

const both = async (text: string, expected: string[]): Promise<void> => {
  expect(await found(text)).toEqual(expected);
  expect(reported(text, programOf(compilerOf(text)))).toEqual(expected);
};

describe("a name nothing declares, in a function the type checker does not read", { timeout: LIMIT }, () => {
  test.each<[string, string[]]>([
    ["It is {(function() return nowhere end)()}.", [missing("1:28")]],
    ["It is {(function() return nowhere() end)()}.", [missing("1:28")]],
    ["It is {(function() return nowhere.x end)()}.", [missing("1:28")]],
    ["It is {(function() return nowhere['x'] end)()}.", [missing("1:28")]],
    ["It is {(function() return nowhere:upper() end)()}.", [missing("1:28")]],
    ["It is {(function() return (nowhere)() end)()}.", [missing("1:29")]],
    ["It is {(function() nowhere.x = 1 end)()}.", [missing("1:21")]],
    ["It is {(function() local a = new nowhere; return nowhere, a end)()}.", [missing("1:35"), missing("1:51")]],
    ["It is {(function() return nowhere, nowhere() end)()}.", [missing("1:28"), missing("1:37")]],
    ["It is {(function() return `{nowhere} {{nowhere}}` end)()}.", [missing("1:30"), missing("1:41")]],
    ["It is {(function() return function() return nowhere, function() nowhere() end end end)()}.", [missing("1:46"), missing("1:66")]],
    ["It is {(function() local a = nowhere; return function(nowhere) return nowhere, a end end)()}.", [missing("1:31")]],
    ["It is {(function() local a = nowhere; local nowhere = 1; return nowhere, a end)()}.", [missing("1:31")]],
    ["It is {if tostring(function() return nowhere() end) then 1 else 2}.", [missing("1:39")]],
    ["@HERO: It is {(function() return nowhere() end)()}.", [missing("1:35")]],
    ["-> start(tostring(function() return nowhere() end))", [missing("1:38")]],
    ["é😀 {(function() return nowhere() end)()}", [missing("1:26")]],
  ])("%s is reported once for each place it is written, at the name", async (line, expected) => {
    await both(scene(line), expected);
  });

  test("is reported in an arm that a definition's functions hold", async () => {
    await both(
      lines(
        "define character.hero {",
        "  declare use = function() return (queue|{nowhere()}|2) end",
        "  function m()",
        "    return (queue|{nowhere}|{nowhere()})",
        "  end",
        "}",
      ) + scene("& character.hero.m()"),
      [missing("1:42"), missing("3:19"), missing("3:29")],
    );
  });

  test("is reported in a definition written in a function in story text, beside the locals its method reads", async () => {
    await both(
      scene(
        "queue",
        "| & local f = function(p)",
        "    local q = 2",
        "    define character.one {",
        "      declare use = function() return nowhere() end",
        "      function m()",
        "        return p, q, nowhere, nowhere()",
        "      end",
        "    }",
        "    local g = function()",
        "      define character.two {",
        "        declare use = function() return nowhere() end",
        "        function m()",
        "          return p, q, nowhere, nowhere()",
        "        end",
        "      }",
        "    end",
        "    return g()",
        "  end",
        "end",
      ),
      [missing("5:40"), missing("7:23"), missing("7:32"), missing("12:42"), missing("14:25"), missing("14:34")],
    );
  });

  test("is reported in a definition that a property's function holds, beside a capture of the name by the function around both", async () => {
    await both(
      scene(
        "queue",
        "| & local f = function()",
        "    define character.one {",
        "      declare use = function()",
        "        define character.two {",
        "          declare use = function() return nowhere end",
        "          function m()",
        "            return nowhere()",
        "          end",
        "        }",
        "      end",
        "    }",
        "    return nowhere",
        "  end",
        "end",
      ),
      [missing("6:44"), missing("8:21"), missing("13:13")],
    );
  });

  test("is reported in the arms of both kinds of alternator, a match and a choice", async () => {
    const f = "local f = function() return nowhere, nowhere() end";
    await both(scene("queue", `| & ${f}`, "| A {(function() return nowhere() end)()}", "end"), [missing("2:34"), missing("2:43"), missing("3:26")]);
    await both(scene("& local x = (", "  queue", `  | ${f}`, "    f", "  end", ")", "{x}"), [missing("3:34"), missing("3:43")]);
    await both(scene("match tostring(function() return nowhere() end)", "| 1 =>", `  & ${f}`, "end"), [missing("1:35"), missing("3:34"), missing("3:43")]);
    await both(
      scene("choose", "  * if tostring(function() return nowhere() end) then Buy {tostring(function() return nowhere end)}", "    A.", "end"),
      [missing("2:36"), missing("2:88")],
    );
  });

  test("is reported in the braces, conditions and handlers of a layout", async () => {
    await both(
      lines(
        "layout shop {",
        '  text "{(function() return nowhere() end)()}"',
        "  if (function() return nowhere() end)() then",
        '    text "a"',
        "  end",
        "  for i in (function() return nowhere() end)() do",
        '    text "b"',
        "  end",
        '  button "x" @click={ local f = function() nowhere(); return nowhere end }',
        "}",
      ) + scene("A."),
      [missing("1:28"), missing("2:24"), missing("5:30"), missing("8:43"), missing("8:61")],
    );
  });
});

describe("a name nothing declares, in a function the type checker reads", { timeout: LIMIT }, () => {
  test.each<[string, string[], string[]]>([
    [scene("& local f = function() return nowhere() end"), [unknown("1:32")], []],
    [scene("& local f = function() return nowhere end"), [unknown("1:32")], []],
    [scene("& local f = function() nowhere.x = 1; nowhere.x += 1 end"), [missing("1:25"), missing("1:40")], [missing("1:25"), missing("1:40")]],
    [scene("& print(`{(function() return nowhere() end)()}`)"), [unknown("1:31")], []],
    [scene("if (function() return nowhere() end)() then", "  A.", "end"), [unknown("1:24")], []],
    [scene("& local t = {}", "& function t:m() return self, nowhere, nowhere() end"), [unknown("2:32"), unknown("2:41")], []],
    [
      lines("function o()", "  local function i()", "    nowhere()", "    return nowhere, function() return nowhere() end", "  end", "  return i", "end") + scene("& o()"),
      [unknown("2:4"), unknown("3:11"), unknown("3:38")],
      [],
    ],
    [
      lines("define character.hero {", "  declare use = function() return nowhere() end", "  function m()", "    nowhere()", "    return nowhere, function() return nowhere() end", "  end", "}") +
        scene("& character.hero.m()"),
      [unknown("1:34"), unknown("3:4"), unknown("4:11"), unknown("4:38")],
      [],
    ],
    [
      lines("function o()", "  local f = function()", "    nowhere()", "    define character.hero {", "      declare use = function() return nowhere() end", "    }", "  end", "  return f", "end") +
        scene("& o()"),
      [unknown("2:4"), unknown("4:38")],
      [],
    ],
    [
      scene("& local f = function() (nowhere).x = 1; (nowhere :: any)[1] = 1; nowhere.a.b = 1 end"),
      [missing("1:26"), missing("1:43"), missing("1:67")],
      [missing("1:26"), missing("1:43"), missing("1:67")],
    ],
    [scene("& local f = function() local a = new nowhere; return nowhere, a end"), [missing("1:39"), unknown("1:55")], [missing("1:39")]],
    [
      scene("& local f = function()", "  define character.one {", "    declare x = nowhere", "    declare y = function() return nowhere end", "  }", "  return nowhere", "end"),
      [missing("3:18"), unknown("4:36"), unknown("6:11")],
      [missing("3:18")],
    ],
    [scene("& local f = function()", "  local y = (queue|{nowhere()}|2)", "  return y", "end"), [missing("2:22")], [missing("2:22")]],
  ])("%s has one report for each place", async (text, typed, untyped) => {
    expect(await found(text)).toEqual(typed);
    expect(reported(text, programOf(compilerOf(text)))).toEqual(untyped);
  });
});

describe("a captured name that something declares", { timeout: LIMIT }, () => {
  const READS = "It is {(function() return f, f(), function() return f() end end)()}.";
  const ON_CODE = "& local h = function() return f, f(), function() return f() end end";
  const read = (line: (text: string) => string[]) => [...line(READS), ...line(ON_CODE)];
  const plain = scene(READS, ON_CODE);
  test.each<[string, string, Record<string, string>?]>([
    ["a local", scene("& local f = print", READS, ON_CODE)],
    ["a local of the enclosing block", scene("if true then", "  & local f = print", ...read((line) => [`  ${line}`]), "end")],
    ["a parameter", scene("-> other(print)") + lines("scene other(f)", `  ${READS}`, `  ${ON_CODE}`, "end")],
    ["a parameter of the scene around a branch", scene("-> other(print)") + lines("scene other(f)", "  branch b", `    ${READS}`, `    ${ON_CODE}`, "  end", "end")],
    ["a parameter of the enclosing function", lines("function g(f)", "  return function() return f, f() end", "end") + scene("& g(print)")],
    ["a loop's variable", scene("for i, f in ipairs({}) do", `  ${READS}`, `  ${ON_CODE}`, "end")],
    ["a store", lines("store f = nil") + plain],
    ["a store in another file", plain, { other: lines("store f = nil") }],
    ["a const", lines("const f = 1") + plain],
    ["a function declared later in the file", plain + lines("function f()", "  return 1", "end")],
    ["a function in another file", plain, { other: lines("function f()", "  return 1", "end") }],
    ["a definition", lines("define f {", "  name = 1", "}") + plain],
    ["a definition in another file", plain, { other: lines("define f {", "  name = 1", "}") }],
    ["a scene", plain + lines("scene f", "  A.", "end")],
    ["a name assigned later", scene(READS, ON_CODE, "& f = print")],
    ["a name assigned only inside another nested function", scene(READS, ON_CODE, "& local g = function() return function() f = print end end")],
    ["a name assigned in the function that reads it", scene("It is {(function() f = print; return f() end)()}.")],
  ])("%s is not reported", async (_, text, others) => {
    expect(await found(text, others)).toEqual([]);
    expect(reported(text, programOf(compilerOf(text, others)))).toEqual([]);
  });

  test.each<[string, string]>([
    ["in a definition's method", lines("define character.hero {", "  function m()", "    f = print", "  end", "}") + scene(READS)],
    ["through the globals table", scene("& _G.f = print", READS)],
    ["through a key of the globals table that only the running story knows", scene('& local key = "f"', "& _G[key] = print", READS)],
  ])("a name assigned %s is not reported", async (_, text) => {
    await both(text, []);
  });

  test("a function that calls itself, `self`, a loop's item and a library name are not reported", async () => {
    await both(
      lines(
        "define character.hero {",
        "  function m()",
        "    return function() return self, math.abs(1), print, tostring(_G) end",
        "  end",
        "}",
        "layout shop {",
        "  for i, item in ipairs({ 1 }) do",
        '    button "x" @click={ local h = function() return item, i, event end }',
        "  end",
        "}",
        "component card(g) {",
        '  text "{(function() return g end)()}"',
        "}",
        "function o()",
        "  function inner()",
        "    return inner()",
        "  end",
        "  return function() return inner() end",
        "end",
      ) +
        scene(
          "& local function r(n) return n > 0 and r(n - 1) end",
          "It is {r(2)} {(function() local function s(n) return n > 0 and s(n - 1) end; return s(1) end)()}.",
          "It is {(function() return character, character.hero, table.concat({}) end)()}.",
        ),
      [],
    );
  });
});

describe("an edit", { timeout: LIMIT }, () => {
  test("gives the reports of a fresh compile when it moves, declares or hides the name", () => {
    const compiler = compilerOf(
      scene("One.", "It is {(function() return nowhere, function() nowhere() end end)()}.", "& local a = 1") +
        lines("scene two", "  B.", "end", "define character.hero {", "  function m()", "    return (queue|{nowhere}|2)", "  end", "}", "function other()", "  return 1", "end"),
    );
    const now = () => {
      const text = textOf(compiler);
      const warm = reported(text, programOf(compiler));
      expect(warm).toEqual(reported(text, programOf(compilerOf(text))));
      return warm;
    };
    const written = (line: number) => [missing(`${line}:28`), missing(`${line}:48`)];
    expect(now()).toEqual([...written(2), missing("10:19")]);
    edit(compiler, "One.", "One.\n  Two.");
    expect(now()).toEqual([...written(3), missing("11:19")]);
    edit(compiler, "function other", "function nowhere");
    expect(now()).toEqual([]);
    edit(compiler, "function nowhere", "function other");
    expect(now()).toEqual([...written(3), missing("11:19")]);
    edit(compiler, "One.", "& local nowhere = 1");
    expect(now()).toEqual([missing("11:19")]);
    edit(compiler, "local nowhere = 1", "local nobody = 1");
    expect(now()).toEqual([...written(3), missing("11:19")]);
    edit(compiler, "scene start", "scene start(nowhere)");
    expect(now()).toEqual([missing("11:19")]);
    edit(compiler, "  Two.", "end\nscene between\n  Two.");
    expect(now()).toEqual([...written(5), missing("13:19")]);
    edit(compiler, "end\nscene between\n  Two.", "  Two.");
    expect(now()).toEqual([missing("11:19")]);
    edit(compiler, "scene start(nowhere)", "scene start");
    edit(compiler, "return 1", 'return rawset(_G, "nowhere", print)');
    expect(now()).toEqual([]);
    edit(compiler, 'return rawset(_G, "nowhere", print)', "return function() nowhere = print end");
    expect(now()).toEqual([]);
    edit(compiler, "return function() nowhere = print end", "return 1");
    expect(now()).toEqual([...written(3), missing("11:19")]);
  });

  test("gives the reports of a fresh compile when another file declares the name", () => {
    const main = scene("It is {(function() return nowhere() end)()}.");
    const other = "inmemory:///other.sd";
    const compiler = compilerOf(main, { other: "store nobody = 1\n" });
    const replace = (from: number, to: number, text: string) => {
      const document = compiler.documents.get(other)!;
      compiler.updateDocument({
        textDocument: { uri: other, version: document.version + 1 },
        contentChanges: [{ range: document.range(from, to), text }],
      });
      return reported(main, programOf(compiler));
    };
    expect(reported(main, programOf(compiler))).toEqual([missing("1:28")]);
    expect(replace(6, 12, "nowhere")).toEqual([]);
    expect(replace(6, 13, "nobody")).toEqual([missing("1:28")]);
  });

  test("gives the reports of a fresh compile when a function moves between a code line and an arm", async () => {
    const compiler = compilerOf(scene("& local f = function() return nowhere() end", "A."));
    const now = async () => {
      const text = textOf(compiler);
      const warm = reported(text, programOf(compiler));
      expect(warm).toEqual(reported(text, programOf(compilerOf(text))));
      return { warm, typed: await found(text) };
    };
    expect(await now()).toEqual({ warm: [], typed: [unknown("1:32")] });
    edit(compiler, "  & local", "  queue\n  | & local");
    edit(compiler, "A.", "end\n  A.");
    expect(await now()).toEqual({ warm: [missing("2:34")], typed: [missing("2:34")] });
    edit(compiler, "  queue\n  | & local", "  & local");
    edit(compiler, "end\n  A.", "A.");
    expect(await now()).toEqual({ warm: [], typed: [unknown("1:32")] });
  });

  test("the fast tier leaves the name to the compile, as it does outside a function", () => {
    const tier = new FastTier();
    const text = scene("It is {nowhere} {(function() return nowhere() end)()}.");
    tier.documents.add({ textDocument: { uri: MAIN, languageId: "sparkdown", version: 1, text } });
    expect(tier.diagnostics(MAIN)!.diagnostics).toEqual([]);
  });
});

test("a captured name nothing declares still reads nil and still stops the story when it is called", { timeout: LIMIT }, (context) => {
  const play = (body: string) => makeRuntimeStoryFromSource(scene(`It is {(function() return ${body} end)()}.`), context).story.ContinueMaximally();
  expect(play("nowhere")).toBe("It is nil.\n");
  expect(() => play("nowhere()")).toThrow(/variable that could not be found \(nowhere\)/);
});
