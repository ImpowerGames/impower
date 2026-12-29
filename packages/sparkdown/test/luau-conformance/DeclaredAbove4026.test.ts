import { beforeAll, describe, expect, test } from "vitest";
import { compileScript } from "../program/programHarness";
import {
  BLOCKS,
  closureIn,
  inBranch,
  inLocalFunction,
  inLuau,
  play,
  playPicking,
  quiet,
  textOf,
  type Case,
} from "./flowBodies";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

let luau: LuauVm;

beforeAll(async () => {
  luau = await loadOfficialLuauVm();
}, 120_000);

const branchReading = (above: string[], below: string[]) => [
  "scene start",
  ...above,
  "  branch b",
  "    plain {tostring(a)}",
  "    closure {tostring((function() return a end)())}",
  "  end",
  ...below,
  "  -> b",
  "end",
];

const functionReading = (above: string[], below: string[]) => [
  ...above,
  "local function b()",
  '  print("plain " .. tostring(a))',
  '  print("closure " .. tostring((function() return a end)()))',
  "end",
  ...below,
  "b()",
];

const CASES: Case[] = [
  [
    "a branch above the only local",
    branchReading([], ["  local a = 5"]),
    functionReading([], ["local a = 5"]),
  ],
  [
    "a branch between two locals",
    branchReading(["  local a = 1"], ["  local a = 2"]),
    functionReading(["local a = 1"], ["local a = 2"]),
  ],
  [
    "a branch between the second and the third of three locals",
    branchReading(["  local a = 1", "  local a = 2"], ["  local a = 3"]),
    functionReading(["local a = 1", "local a = 2"], ["local a = 3"]),
  ],
  [
    "a branch that assigns above the only local",
    ["scene start", "  branch b", "    & a = 9", "    in branch {a}", "    ->->", "  end", "  local a = 5", "  -> b ->", "  Back in scene {a}", "end"],
    ["local function b()", "  a = 9", '  print("in branch " .. a)', "end", "local a = 5", "b()", 'print("Back in scene " .. a)'],
  ],
  [
    "a branch that assigns between two locals",
    ["scene start", "  local a = 1", "  branch b", "    & a = 9", "    in branch {a}", "    ->->", "  end", "  local a = 2", "  -> b ->", "  Back in scene {a}", "end"],
    ["local a = 1", "local function b()", "  a = 9", '  print("in branch " .. a)', "end", "local a = 2", "b()", 'print("Back in scene " .. a)'],
  ],
  [
    "a jump back above a second local",
    ["scene start", "  local a = 1", "  local n = 0", "  label top", "  read {a}", "  local a = 2", "  & n = n + 1", "  if n < 2 then", "    -> top", "  end", "end"],
    ["local a = 1", "for n = 1, 2 do", '  print("read " .. a)', "  local a = 2", "end"],
  ],
  [
    "a scene's parameter, redeclared below a branch",
    ["scene start", "  -> S(7)", "end", "scene S(a)", "  branch b", "    read {a}", "    & a = 8", "    now {a}", "  end", "  local a = 2", "  -> b", "end"],
    ["local function S(a)", "  local function b()", '    print("read " .. a)', "    a = 8", '    print("now " .. a)', "  end", "  local a = 2", "  b()", "end", "S(7)"],
  ],
  [
    "a branch that compounds, steps and assigns several",
    ["scene start", "  local a, c = 1, 10", "  branch b", "    & a += 5", "    & a, c = c, a", "    in branch {a} {c}", "    ->->", "  end", "  local c, a = 2, 3", "  -> b ->", "  Back {a} {c}", "end"],
    ["local a, c = 1, 10", "local function b()", "  a += 5", "  a, c = c, a", '  print("in branch " .. a .. " " .. c)', "end", "local c, a = 2, 3", "b()", 'print("Back " .. a .. " " .. c)'],
  ],
  [
    "a branch that stores in a table's field",
    ["scene start", "  local t = { n = 1 }", "  branch b", "    & t.n = 5", "    & t['m'] = 6", "    in branch {t.n} {t.m}", "    ->->", "  end", "  local t = { n = 2 }", "  -> b ->", "  Back {t.n} {tostring(t.m)}", "end"],
    ["local t = { n = 1 }", "local function b()", "  t.n = 5", "  t['m'] = 6", '  print("in branch " .. t.n .. " " .. t.m)', "end", "local t = { n = 2 }", "b()", 'print("Back " .. t.n .. " " .. tostring(t.m))'],
  ],
  [
    "a branch that calls a local function and a local's method",
    ["scene start", "  local function a() return 1 end", "  local t = { get = function(self) return self.n end, n = 1 }", "  branch b", "    call {a()} {t:get()} {t.get(t)}", "  end", "  local function a() return 2 end", "  local t = { get = function(self) return self.n end, n = 2 }", "  -> b", "end"],
    ["local function a() return 1 end", "local t = { get = function(self) return self.n end, n = 1 }", "local function b()", '  print("call " .. a() .. " " .. t:get() .. " " .. t.get(t))', "end", "local function a() return 2 end", "local t = { get = function(self) return self.n end, n = 2 }", "b()"],
  ],
  [
    "a loop that redeclares the name its header and bodies read",
    ["scene start", "  local a = 2", "  for i = 1, a do", "    pass {a}", "    local a = a * 10 + i", "    inner {a}", "    for a = a, a do", "      loop {a}", "    end", "    after {a}", "  end", "  outer {a}", "end"],
    ["local a = 2", "for i = 1, a do", '  print("pass " .. a)', "  local a = a * 10 + i", '  print("inner " .. a)', "  for a = a, a do", '    print("loop " .. a)', "  end", '  print("after " .. a)', "end", 'print("outer " .. a)'],
  ],
  [
    "a generic loop whose variables redeclare a local",
    ["scene start", "  local v = 9", "  for _, v in {4, 5} do", "    item {v}", "    local v = v + 1", "    next {v}", "  end", "  outer {v}", "end"],
    ["local v = 9", "for _, v in {4, 5} do", '  print("item " .. v)', "  local v = v + 1", '  print("next " .. v)', "end", 'print("outer " .. v)'],
  ],
  [
    "the condition of a `repeat` whose body redeclares the name",
    ["store f = nil", "scene start", "  local a = 1", "  repeat", "    & f = function() return a end", "    local a = 2", "  until a == 2 and (function() return a end)() == 2", "  Got {f()} {a}", "end"],
    ["local f", "local a = 1", "repeat", "  f = function() return a end", "  local a = 2", "until a == 2 and (function() return a end)() == 2", 'print("Got " .. f() .. " " .. a)'],
  ],
  [
    "a standard library table a local below hides",
    ["scene start", "  branch b", "    {math.max(1, 2)} {math.huge} {type(1)}", "  end", "  local math = { max = function() return 9 end, huge = 0 }", "  local type = function() return 9 end", "  -> b", "end"],
    ["local function b()", '  print(math.max(1, 2) .. " " .. math.huge .. " " .. type(1))', "end", "local math = { max = function() return 9 end, huge = 0 }", "local type = function() return 9 end", "b()"],
  ],
];

describe("a name in a scene means the variable declared above it, as in Luau (I-4026)", () => {
  test.for(CASES)("in %s", ([, script, counterpart], context) => {
    expect(play(script, context)).toEqual(inLuau(luau, counterpart));
  });
});

const warningsOf = (lines: readonly string[]) =>
  quiet(() =>
    Object.values(compileScript(textOf(lines)).program.diagnostics ?? {})
      .flat()
      .map(({ message }) => (typeof message === "string" ? message : message.value)),
  );

describe("a name read in a branch above the scene's only local of it (I-4026)", () => {
  test("is reported as any undeclared name is", () => {
    const messages = warningsOf(["scene start", "  branch b", "    {a}", "  end", "  local a = 5", "  -> b", "end"]);
    expect(messages).toEqual([expect.stringContaining("Cannot find variable named `a`")]);
  });
});

describe("a closure in a branch reads the scene's local above the branch, not one of its name below it (I-4026)", () => {
  test.for(BLOCKS)("in %s", ([, open, close], context) => {
    const above = ["local a = 1"];
    const below = ["local a = 2"];
    expect(play(inBranch(closureIn(open, close, "& "), above, below), context)).toEqual(
      inLuau(luau, inLocalFunction(closureIn(open, close, ""), above, below)),
    );
  });

  const CASES: Case[] = [
    [
      "outside a block too",
      inBranch(["& f = function() return a end"], ["local a = 1"], ["local a = 2"]),
      inLocalFunction(["f = function() return a end"], ["local a = 1"], ["local a = 2"]),
    ],
    [
      "in the text of a line",
      ["scene start", "  local a = 1", "  branch B", "    Got {(function() return a end)()}.", "  end", "  local a = 2", "  -> B", "end"],
      ["local a = 1", "local function B()", '  print("Got " .. (function() return a end)() .. ".")', "end", "local a = 2", "B()"],
    ],
    [
      "in the text of a line in a block",
      ["scene start", "  local a = 1", "  branch B", "    if true then", "      Got {(function() return a end)()}.", "    end", "  end", "  local a = 2", "  -> B", "end"],
      ["local a = 1", "local function B()", '  if true then print("Got " .. (function() return a end)() .. ".") end', "end", "local a = 2", "B()"],
    ],
    [
      "in an interpolated string",
      inBranch(["& f = function() return `<{a}>` end"], ["local a = 1"], ["local a = 2"]),
      inLocalFunction(["f = function() return `<{a}>` end"], ["local a = 1"], ["local a = 2"]),
    ],
    [
      "in a function of a function",
      inBranch(["& f = function() return (function() return a end)() end"], ["local a = 1"], ["local a = 2"]),
      inLocalFunction(["f = function() return (function() return a end)() end"], ["local a = 1"], ["local a = 2"]),
    ],
    [
      "which a `local function` is",
      inBranch(
        ["local function own() return a() end", "& f = own"],
        ["local function a() return 1 end"],
        ["local function a() return 2 end"],
      ),
      inLocalFunction(
        ["local function own() return a() end", "f = own"],
        ["local function a() return 1 end"],
        ["local function a() return 2 end"],
      ),
    ],
    [
      "which calls itself",
      inBranch(
        ["& f = function() return a(3) end"],
        ["local function a(n) if n > 0 then return a(n - 1) end return 1 end"],
        ["local a = 2"],
      ),
      inLocalFunction(
        ["f = function() return a(3) end"],
        ["local function a(n) if n > 0 then return a(n - 1) end return 1 end"],
        ["local a = 2"],
      ),
    ],
    [
      "which one statement declares with others",
      inBranch(["& f = function() return a + b end"], ["local a, b = 1, 10"], ["local b, a = 20, 2"]),
      inLocalFunction(["f = function() return a + b end"], ["local a, b = 1, 10"], ["local b, a = 20, 2"]),
    ],
    [
      "or the scene's parameter, redeclared below",
      [
        "store f = nil",
        "scene start",
        "  -> S(7)",
        "end",
        "scene S(a)",
        "  branch B",
        "    if true then",
        "      & f = function() return a end",
        "    end",
        "    Got {tostring(f())}.",
        "  end",
        "  local a = 2",
        "  -> B",
        "end",
      ],
      [
        "local f",
        "local function S(a)",
        "  local function B()",
        "    if true then f = function() return a end end",
        '    print("Got " .. tostring(f()) .. ".")',
        "  end",
        "  local a = 2",
        "  B()",
        "end",
        "S(7)",
      ],
    ],
    [
      "and writes the cell a closure written beside that local shares",
      [
        "store f = nil",
        "store g = nil",
        "scene start",
        "  local a = 1",
        "  & g = function() return a end",
        "  branch B",
        "    if true then",
        "      & f = function() a = 9 end",
        "    end",
        "    & f()",
        "    Got {tostring(g())}.",
        "  end",
        "  local a = 2",
        "  -> B",
        "end",
      ],
      [
        "local f, g",
        "local a = 1",
        "g = function() return a end",
        "local function B()",
        "  if true then f = function() a = 9 end end",
        "  f()",
        '  print("Got " .. tostring(g()) .. ".")',
        "end",
        "local a = 2",
        "B()",
      ],
    ],
  ];

  test.for(CASES)("%s", ([, script, counterpart], context) => {
    expect(play(script, context)).toEqual(inLuau(luau, counterpart));
  });
});

describe("a redeclared local's declaration that runs again binds afresh (I-4026)", () => {
  test("in each pass of a loop, past a jump back to a label in its body", (context) => {
    const script = [
      "store f = nil",
      "store n = 0",
      "scene start",
      "  for i = 1, 2 do",
      "    local a = i * 10",
      "    & n = 0",
      "    label again",
      "    & f = function() return a end",
      "    Got {f()}.",
      "    local a = 5",
      "    & n = n + 1",
      "    if n < 2 then",
      "      -> again",
      "    end",
      "  end",
      "end",
    ];
    const counterpart = [
      "for i = 1, 2 do",
      "  local a = i * 10",
      "  local n = 0",
      "  while n < 2 do",
      "    local f = function() return a end",
      '    print("Got " .. f() .. ".")',
      "    local a = 5",
      "    n = n + 1",
      "  end",
      "end",
    ];
    expect(play(script, context)).toEqual(inLuau(luau, counterpart));
  });

  test("past a jump back above it, and in a scene entered again", (context) => {
    const script = [
      "store first = nil",
      "store second = nil",
      "store n = 0",
      "scene start",
      "  label again",
      "  & n = n + 1",
      "  local a = n",
      "  if n == 1 then",
      "    & first = function() return a end",
      "  else",
      "    & second = function() return a end",
      "  end",
      "  local a = 100",
      "  if n == 1 then",
      "    -> again",
      "  end",
      "  if n == 2 then",
      "    -> start",
      "  end",
      "  Got {first()} and {second()}.",
      "end",
    ];
    const counterpart = [
      "local first, second",
      "for n = 1, 3 do",
      "  local a = n",
      "  if n == 1 then first = function() return a end else second = function() return a end end",
      "  local a = 100",
      "end",
      'print("Got " .. first() .. " and " .. second() .. ".")',
    ];
    expect(play(script, context)).toEqual(inLuau(luau, counterpart));
  });
});

describe("a branch another scene enters, whose scene declared none of its locals (I-4026)", () => {
  test("reads nil through a closure over a redeclared one", (context) => {
    const script = [
      "store f = nil",
      "scene start",
      "  -> home.B",
      "end",
      "scene home",
      "  local a = 1",
      "  branch B",
      "    & f = function() return a end",
      "    Got {tostring(f())}.",
      "  end",
      "  local a = 2",
      "  -> B",
      "end",
    ];
    expect(play(script, context)).toEqual({ texts: ["Got nil."], errors: [] });
  });

  test("reads its own scene's local when a tunnel enters the scene", (context) => {
    const script = [
      "store f = nil",
      "scene start",
      "  local a = 5",
      "  Before {a}.",
      "  -> Side ->",
      "  After {a}.",
      "end",
      "scene Side",
      "  local a = 1",
      "  branch B",
      "    & f = function() return a end",
      "    Got {f()}.",
      "    ->->",
      "  end",
      "  local a = 2",
      "  -> B",
      "end",
    ];
    const counterpart = [
      "local function Side()",
      "  local a = 1",
      "  local function B()",
      "    local f = function() return a end",
      '    print("Got " .. f() .. ".")',
      "  end",
      "  local a = 2",
      "  B()",
      "end",
      "local a = 5",
      'print("Before " .. a .. ".")',
      "Side()",
      'print("After " .. a .. ".")',
    ];
    expect(play(script, context)).toEqual(inLuau(luau, counterpart));
  });
});

describe("a divert through a local redeclared below its branch (I-4026)", () => {
  const through = (go: string, below: string) => [
    "scene start",
    "  local to = -> one",
    "  branch b",
    `    ${go}`,
    "    finished",
    "  end",
    `  ${below}`,
    "  -> b",
    "end",
    "scene one",
    "  at one",
    "  ->->",
    "end",
    "scene two",
    "  at two",
    "  ->->",
    "end",
  ];

  test("tunnels to the one above", (context) => {
    expect(play(through("-> to ->", "local to = -> two"), context)).toEqual({ texts: ["at one", "finished"], errors: [] });
  });

  test("goes to the one above", (context) => {
    const script = through("-> to", "local to = -> two").filter((line) => line !== "  ->->");
    expect(play(script, context)).toEqual({ texts: ["at one"], errors: [] });
  });
});

describe("a choice's body above a second local (I-4026)", () => {
  test("reads and writes the first", (context) => {
    const script = [
      "scene start",
      "  local a = 1",
      "  branch b",
      "    choose",
      "      + Pick {a}",
      "        & a = a + 5",
      "        picked {a}",
      "    end",
      "    after {a}",
      "    ->->",
      "  end",
      "  local a = 2",
      "  -> b ->",
      "  Back {a}",
      "end",
    ];
    const { texts, errors } = playPicking(script, [0], context);
    expect(errors).toEqual([]);
    expect(texts.join("|")).toContain("picked 6");
    expect(texts.join("|")).toContain("after 6");
    expect(texts.at(-1)).toBe("Back 2");
  });
});
