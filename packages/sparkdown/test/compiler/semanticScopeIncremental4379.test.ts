import { describe, it } from "vitest";
import { parityEditor } from "../program/coldParity";
import { Editor, expectParity, openRegistry } from "./incrementalParity";

type Edit = readonly [from: number, to: number, insert: string];

const URI = "file:///main.sd";

function expectSameAsColdParse(text: string, edits: readonly Edit[]) {
  const editor = new Editor(openRegistry(URI, text), URI, text);
  const compiled = parityEditor(text);
  for (const [from, to, insert] of edits) {
    compiled.edit([{ from, to, insert }]);
    editor.replace(from, to, insert);
    expectParity(editor.registry, URI, editor.text, `after ${JSON.stringify([from, to, insert])}`);
  }
}

const EDITED_IN_BROKEN_TEXT: readonly (readonly [text: string, edit: Edit])[] = [
  [
    "  function mber local a = 9\n    local w: number\n      & number = a\n      & number = a --[[note]] local d = 1\n    return w\n  end\n  store function k(): number\na=",
    [128, 157, ""],
  ],
  [
    "  function f(ok)\n    local a, g = 0, 0\n    if ok then\n      a, g = 1,\n      a, g = 2,\n    end\n    a, g = 3,\n    return ax\n  end\n  scene one\na=",
    [128, 140, ""],
  ],
  [
    "function(v: { x: number }\n  type T = { x: number }\n    & { y: string }\n  >-- note\nstore s = 1\n    & { z: boolean }\n  local t: T\ns=",
    [128, 128, "scene zz(a)\n"],
  ],
  [
    "e s0\n  function f(ok)\n    local a, g = 0, 0\n    if ok then\n      a, g = 1,\n    else\n      a, g = 2,\n    end\n    a, g = 3,\n  end\n  scene one\na=",
    [128, 140, ""],
  ],
  [
    "function h()\n  type V = number\n  & number local a = 9\n  & {}local c = 9\n  type V4 = {}\n  & {}function g() end\n  type store = {}\na=",
    [128, 128, "  end\n"],
  ],
  [
    "cene s0-\n  function f(c)\n    local d = if c\n    then\n      1\n    else\n      2\n    local e = if c\n      then if a\n        then 1\nif c",
    [128, 128, "end\n"],
  ],
  [
    " if trust then\n  function function@x(for@k, in@v)\n    return end@x\n  end\n  function sites(t, n, ok)\n    end\n    local pick = matn",
    [128, 128, "("],
  ],
  [
    "function(a\n  a:b()[1], c = 1, 2\n  a:b()[1] = 1\n  a:b(g(1), \")\").c = 1; a.b:c()().d += 2\n  a : b().c = 1\n  c, a:b().d = 1, 2\nend\nscene start\nc=a",
    [128, 140, ""],
  ],
  [
    "function f(c.)\n    local a = if (c)then\n    else 2\n    local b = if \"a\"then\n      2\n    else 3\n    local d = if ...then\n      3\nif(c",
    [128, 128, "scene zz(\n  a\n)\n"],
  ],
  [
    "function f(c)\n  local g\n: any = function() return 5 end\n  local h\n  : number = a\n  local i\n| string = 5\n  local j\n: {\nx: number\n}, k\ns=i",
    [128, 133, "scene zz\n"],
  ],
  [
    "scene s0\n  function f(c)\n    for i = 1) x@for\n    local after = 1\n  end\n  queue\n  function f(c)\n    while c] x@while\n    do end\n  endend& c",
    [128, 133, ""],
  ],
];

describe("the names an edited document colours", () => {
  it("does not know a function's locals after the function, over two edits in broken text", () => {
    const text =
      "T\nfunction f(...)\n  local s = 0\n  local a = {1}\n  lo(not ...), (if fd return 2 end then (not t[a[1]]) el ]]  l for i = 1, 2 do s +end s=";
    const bracket = text.indexOf("then (not") + "then (".length;
    const body = text.indexOf("do s +") + "do ".length + 1;
    expectSameAsColdParse(text, [
      [bracket, bracket, "]"],
      [body, body + 2, "end"],
    ]);
  });

  it.each(EDITED_IN_BROKEN_TEXT)("does not know a function's locals after the function: %j", (text, edit) => {
    expectSameAsColdParse(text, [edit]);
  });

  it("keeps a local that has its function's name", () => {
    const text = [
      "function f(first, second, third)",
      "  local alpha = first + second + third",
      "  local beta = alpha + first + second",
      "  local const f = beta + 1",
      ...Array.from({ length: 12 }, (_, i) => `  print(alpha + ${i}, beta + ${i})`),
      "  print(f, alpha)",
      "end",
      "",
    ].join("\n");
    const at = text.indexOf("print(f") + "print(".length;
    expectSameAsColdParse(text, [[at, at, "beta, "]]);
  });

  it("moves the names below an edit into the scopes that hold them now", () => {
    expectSameAsColdParse(
      "function s()\nend\nfunction f(s, ...)\n  local function h(a)\n  local t = if a te b\n  local b, c = a, s\n  do\n  local const b = 2\n  local function h(a)\nend\nscene two\na=",
      [[14, 21, "end\n"]],
    );
  });
});
