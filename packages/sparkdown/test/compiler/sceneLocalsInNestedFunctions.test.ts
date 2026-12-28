import { describe, expect, it } from "vitest";
import { testCompiler } from "../engineUnderTest";
import { compileTyped } from "../typecheck/compiledTypes";
import { coded, reportText } from "../reportText";

const URI = "inmemory:///main.sd";

const UNKNOWN = /(?:unresolved|refused)-(?:variable|path)|Unknown global/;

function compiler(text: string) {
  const c = testCompiler();
  c.configure({
    files: [{ uri: URI, type: "script", name: "main", ext: "sd", text, version: 1, languageId: "sparkdown" }],
  } as never);
  return c;
}

function unknownNames(program: any): string[] {
  return ((program.diagnostics?.[URI] ?? []) as any[])
    .map((d) => `${d.range.start.line + 1}: ${reportText(d)}`)
    .filter((message) => UNKNOWN.test(message));
}

const compile = async (text: string) => unknownNames((await compileTyped(compiler(text), URI)).program);

describe("a function written in a flow reads the flow's locals declared above it (I-1746)", () => {
  it.each([
    [
      "a local function reading a local named like a library",
      "scene main\n  local table = { nogetn = function() return 1 end }\n  local function g()\n    return table.nogetn()\n  end\n  & g()\nend\n",
    ],
    [
      "a local function reading a local named like a builtin function",
      "scene main\n  local type = function() return 1 end\n  local function g()\n    return type()\n  end\n  & g()\nend\n",
    ],
    [
      "a function value",
      "scene main\n  local table = { nogetn = function() return 1 end }\n  local f = function()\n    return table.nogetn()\n  end\n  & f()\nend\n",
    ],
    ["a local function", "scene main\n  local foo = 5\n  local function g()\n    return foo\n  end\n  & g()\nend\n"],
    [
      "a function passed as an argument",
      "scene main\n  local table = { nogetn = function() return 1 end }\n  & pcall(function() return table.nogetn() end)\nend\n",
    ],
    [
      "a colon call on a local named like a library",
      "scene main\n  local table = { nogetn = function(self) return 1 end }\n  local function g()\n    return table:nogetn()\n  end\n  & g()\nend\n",
    ],
    ["a local function writing the local", "scene main\n  local foo = 5\n  local function g()\n    foo = foo + 1\n  end\n  & g()\nend\n"],
    [
      "a function nested in a local function",
      "scene main\n  local foo = 5\n  local function g()\n    local function h()\n      return foo\n    end\n    return h()\n  end\n  & g()\nend\n",
    ],
    [
      "a local function in a branch reading its scene's parameter",
      "\nscene main(foo)\n  branch b\n    local function g()\n      return foo\n    end\n    & g()\n  end\nend\nscene start\n  -> main(5)\nend\n",
    ],
    ["a branch's own line reading its scene's parameter", "\nscene main(foo)\n  branch b\n    Got {foo}.\n  end\nend\nscene start\n  -> main(5)\nend\n"],
    ["a branch's own line reading its scene's local", "scene main\n  local foo = 5\n  branch b\n    Got {foo}.\n  end\nend\n"],
    [
      "a branch's own line reading its scene's locals declared together, in a choice's `then` body and as a local function",
      "scene main\n  & local first = 5; local second = 7\n  choose\n    + [Go]\n      Went.\n  then\n    local chosen = 9\n  end\n  local function helper() return first end\n  branch b\n    local result = second\n    local picked = chosen\n    local helped = helper()\n    Got {first} {result} {picked} {helped}.\n  end\nend\n",
    ],
    [
      "a local function in a branch reading its scene's local",
      "scene main\n  local foo = 5\n  branch b\n    local function g()\n      return foo\n    end\n    & g()\n  end\nend\n",
    ],
    [
      "a function value in a branch reading its scene's local",
      "scene main\n  local foo = 5\n  branch b\n    local f = function() return foo end\n    & f()\n  end\nend\n",
    ],
    [
      "a local function of the scene, written after a branch, reading the scene's local",
      "scene main\n  local foo = 5\n  branch b\n    Branch.\n  end\n  local function g()\n    return foo\n  end\n  & g()\nend\n",
    ],
    [
      "a local function in a choice body",
      "scene main\n  local foo = 5\n  choose\n    + choice\n      local function g()\n        return foo\n      end\n      & g()\n  end\nend\n",
    ],
    ["a local function in a `do` block", "scene main\n  local foo = 5\n  do\n    local function g() return foo end\n    & g()\n  end\nend\n"],
    ["a local function in an `if` block", "scene main\n  local foo = 5\n  if true then\n    local function g() return foo end\n    & g()\n  end\nend\n"],
    ["a local function reading a local of its block", "scene main\n  do\n    local bar = 1\n    local function g() return bar end\n    & g()\n  end\nend\n"],
    [
      "a function value in an `if` block reading a local named like a library",
      "scene main\n  local table = { nogetn = function() return 1 end }\n  if true then\n    & pcall(function() return table.nogetn() end)\n  end\nend\n",
    ],
  ])("%s", async (_, source) => {
    expect(await compile(source)).toEqual([]);
  });

  it.each([
    [
      "a local declared below the function",
      "scene main\n  local function g()\n    return foo\n  end\n  local foo = 5\n  & g()\nend\n",
      ["3: Unknown global 'foo'; consider assigning to it first"],
    ],
    [
      "a top-level function reading a scene's local",
      "scene main\n  local foo = 5\nend\nfunction h()\n  return foo\nend\n",
      [`5: ${coded("unresolved-variable", { name: "foo" })}`],
    ],
    [
      "a function in one scene reading another scene's local",
      "scene a\n  local foo = 5\nend\nscene main\n  local function g()\n    return foo\n  end\n  & g()\nend\n",
      ["6: Unknown global 'foo'; consider assigning to it first"],
    ],
    [
      "a name no local declares, read in a block",
      "scene main\n  do\n    local function g() return nope end\n    & g()\n  end\nend\n",
      ["3: Unknown global 'nope'; consider assigning to it first"],
    ],
    [
      "a local declared below the block",
      "scene main\n  do\n    local function g() return foo end\n    & g()\n  end\n  local foo = 5\nend\n",
      ["3: Unknown global 'foo'; consider assigning to it first"],
    ],
    [
      "another scene's local, read in a block",
      "scene a\n  local foo = 5\nend\nscene main\n  do\n    local function g() return foo end\n    & g()\n  end\nend\n",
      ["6: Unknown global 'foo'; consider assigning to it first"],
    ],
    [
      "a local function of the scene, written after a branch, reading the branch's local",
      "scene main\n  branch b\n    local foo = 5\n  end\n  local function g()\n    return foo\n  end\n  & g()\nend\n",
      ["6: Unknown global 'foo'; consider assigning to it first"],
    ],
    [
      "a define's method reading a scene local named like a library",
      "scene main\n  local table = { nogetn = function() return 1 end }\n  define thing {\n    function get() return table.nogetn() end\n  }\nend\n",
      [`4: ${coded("unresolved-variable", { name: "table" })}`],
    ],
  ])("still reports %s", async (_, source, expected) => {
    expect(await compile(source)).toEqual(expected);
  });

  it.each([
    ["a function in a branch", "scene main(bar)\n  Hello.\n  branch b\n    local function g()\n      return foo\n    end\n    & g()\n  end\nend\n", 5],
    ["a block in a branch holding the function", "scene main(bar)\n  Hello.\n  branch b\n    do\n      local function g() return foo end\n      & g()\n    end\n  end\nend\n", 5],
  ])("follows an edit that adds or removes the scene's parameter read in %s", async (_, text, line) => {
    const storyLine = 1;
    const c = compiler(text);
    let version = 1;
    const edit = async (line: number, from: number, to: number, replacement: string) => {
      c.updateDocument({
        textDocument: { uri: URI, version: ++version },
        contentChanges: [{ range: { start: { line, character: from }, end: { line, character: to } }, text: replacement }],
      } as never);
      return unknownNames((await compileTyped(c, URI)).program);
    };
    const missing = [`${line}: Unknown global 'foo'; consider assigning to it first`];
    expect(unknownNames((await compileTyped(c, URI)).program)).toEqual(missing);
    expect(await edit(storyLine, 7, 8, "!")).toEqual(missing);
    expect(await edit(0, 11, 14, "foo")).toEqual([]);
    expect(await edit(0, 11, 14, "bar")).toEqual(missing);
  });
});
