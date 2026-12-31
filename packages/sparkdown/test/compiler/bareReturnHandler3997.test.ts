import { describe, expect, test } from "vitest";
import { compileScript, errorsOf, programSession } from "../program/programHarness";
import { parseSource } from "./grammarSnapshot";
import { Editor, expectParity, openRegistry } from "./incrementalParity";

const URI = "inmemory:///main.sd";
const SCENE = "\n\nscene start\n  Hello.\nend\n";

const layout = (entry: string) => `store flag = 1\nstore word = "a"\n\nlayout hud {\n  ${entry}\n  text "after"\n}${SCENE}`;
const button = (body: string) => layout(`button "a" @click={${body}}`);

function nodesNamed(source: string, name: string): string[] {
  const found: string[] = [];
  parseSource(source).iterate({
    enter: (node: { name: string; from: number; to: number }) => {
      if (node.name === name) found.push(source.slice(node.from, node.to));
    },
  });
  return found;
}

const errors = (source: string) => errorsOf(compileScript(source).program);

describe("a bare return at the end of a handler", () => {
  test.each([
    " return ",
    "return",
    "\n    return\n  ",
    " return; ",
    "\n    return;\n  ",
    " return --[[why]] ",
    " return--[[why]]",
    " return -- why\n  ",
    "\n    return -- why\n  ",
    "\n    return --[[why]]\n  ",
    "\n    return\n    -- why\n  ",
    " flag = 2; return ",
    "\n    flag = 2\n    return\n  ",
    " if flag then return end ",
    "\n    if flag then\n      return\n    end\n  ",
    "\n    if flag then\n      return\n    elseif word then\n      return\n    else\n      return\n    end\n    return\n  ",
    " repeat return until true ",
    " local f = function() return end; return ",
  ])("%j closes at the handler's brace", (body) => {
    const source = button(body);
    expect(errors(source)).toEqual([]);
    expect(nodesNamed(source, "LuauSparkleHandlerClosure")).toEqual([`{${body}}`]);
  });

  test.each([
    ["an attribute after it", 'button @click={ return } #gap=2 "a"'],
    ["two handlers", 'button "a" @click={ return } @hover={ return }'],
    ["a brace body after it", 'button @click={ return } { text "a" }'],
    ["a handler in a loop", 'for i in word do\n    button "a" @click={ return }\n  end'],
  ])("%s", (_, entry) => {
    expect(errors(layout(entry))).toEqual([]);
  });

  test.each(["replace component card(t)", "replace layout dialogue"])("in a %s body", (header) => {
    expect(errors(`${header} {\n  button "a" @click={ return }\n  button "b" @click={\n    return\n  }\n}${SCENE}`)).toEqual([]);
  });
});

describe("a return with a value in a handler", () => {
  test.each([
    " return 1 ",
    " return {} ",
    " return { a = 1 } ",
    " return { function() return end } ",
    " return `x {flag}` ",
    " return flag, word ",
    "\n    return {\n      a = 1\n    }\n  ",
    "\n    return\n      1\n  ",
  ])("%j", (body) => {
    const source = button(body);
    expect(errors(source)).toEqual([]);
    expect(nodesNamed(source, "LuauSparkleHandlerClosure")).toEqual([`{${body}}`]);
  });

  test("the closing brace is not a value after a comma", () => {
    expect(errors(button(" return 1, "))).toEqual([[4, "Expected identifier when parsing expression, got '}'"]]);
  });
});

describe("a return before a closing brace nothing opened", () => {
  test.each([
    ["on that line", "function f()\n  return }\nend", 1],
    ["on the next line", "function f()\n  return\n}\nend", 2],
    ["in an if", "function f()\n  if true then return } end\nend", 1],
  ])("%s", (_, source, line) => {
    expect(errors(source + SCENE)).toEqual([[line, "Expected identifier when parsing expression, got '}'"]]);
  });
});

describe("a return where braces hold a value", () => {
  const message = "Expected identifier when parsing expression, got 'return'";

  test.each(["return", " return ", "return 1", " return 1 "])("%j", (body) => {
    expect({
      text: errors(layout(`text "a {${body}} b"`)),
      prop: errors(layout(`text #gap={${body}} "a"`)),
      condition: errors(layout(`if {${body}} then\n    text "b"\n  end`)),
      store: errors(`store s = "{${body}}"${SCENE}`),
      dialogue: errors(`scene start\n  Hello {${body}}.\nend\n`),
      local: errors(`function f()\n  local s = "{${body}}"\nend${SCENE}`),
    }).toEqual({
      text: [[4, message]],
      prop: [[4, message]],
      condition: [[4, message]],
      store: [[0, message]],
      dialogue: [[1, message]],
      local: [[1, message]],
    });
  });

  test("a function literal's own return is not a value", () => {
    expect(errors(`store s = { function() return end }${SCENE}`)).toEqual([]);
    expect(errors(`function f()\n  local s = { g = function() return end }\nend${SCENE}`)).toEqual([]);
  });
});

describe("typing a bare return into a handler", () => {
  const STEPS: [string, string][] = [
    ["@click={}", "@click={ return"],
    ["@click={ return", "@click={ return }"],
    ["@click={ return }", "@click={\n    return\n  }"],
    ["    return\n", "    flag = 2\n    return\n"],
    ["    return\n", "    return 1\n"],
    ["    return 1\n", "    return\n"],
  ];

  test("reads and reports what a new parse and compile do", () => {
    const session = programSession(button(""));
    const editor = new Editor(openRegistry(URI, session.text), URI, session.text);
    for (const [before, after] of STEPS) {
      const at = editor.text.indexOf(before);
      expect(at, before).toBeGreaterThan(0);
      editor.replace(at, at + before.length, after);
      session.edit(before, after);
      expect(session.text).toBe(editor.text);
      expectParity(editor.registry, URI, editor.text, after);
      expect(session.program.diagnostics, after).toEqual(compileScript(session.text).program.diagnostics);
    }
    expect(errorsOf(session.program)).toEqual([]);
  });

  test("typed a character at a time", () => {
    const session = programSession(button(""));
    const editor = new Editor(openRegistry(URI, session.text), URI, session.text);
    let typed = "@click={";
    for (const char of " return") {
      const at = editor.text.indexOf(typed) + typed.length;
      editor.replace(at, at, char);
      session.edit(typed, typed + char);
      typed += char;
      expectParity(editor.registry, URI, editor.text, typed);
      expect(session.program.diagnostics, typed).toEqual(compileScript(session.text).program.diagnostics);
    }
    expect(errorsOf(session.program)).toEqual([]);
  });
});
