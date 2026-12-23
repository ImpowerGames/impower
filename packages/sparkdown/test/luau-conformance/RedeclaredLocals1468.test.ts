import { beforeAll, describe, expect, test } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import { StoryRefs } from "../../src/ts-vm/storyVm/StoryRefs";
import { variablesOf } from "../../src/ts-vm/storyVm/debugView";
import { programSession, recordedScript } from "../program/programHarness";
import { programListing } from "../programListing";
import {
  BLOCKS,
  closureIn,
  inBranch,
  inLocalFunction,
  inLuau,
  play,
  played,
  quiet,
  rootOf,
  textOf,
  type Case,
} from "./flowBodies";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

let luau: LuauVm;

beforeAll(async () => {
  luau = await loadOfficialLuauVm();
}, 120_000);

describe("a closure in a branch reads the scene's local above the branch, not one of its name below it (I-1468)", () => {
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

describe("a redeclared local's declaration that runs again binds afresh (I-1468)", () => {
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

describe("a branch another scene enters, whose scene declared none of its locals (I-1468)", () => {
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

const HELD = [
  "store f = nil",
  "scene start",
  "  local a = 1",
  "  First {a}.",
  "  branch B",
  "    if true then",
  "      & f = function() return a end",
  "    end",
  "    Built {tostring(f())}.",
  "    Again {tostring(f())}.",
  "  end",
  "  local a = 2",
  "  Below {a}.",
  "  -> B",
  "end",
];

describe("the cell of a redeclared local (I-1468)", () => {
  test.for([
    ["before the later local", 1, ["Below 2.", "Built 1.", "Again 1."]],
    ["below the later local", 2, ["Built 1.", "Again 1."]],
    ["once the closure is built", 3, ["Again 1."]],
  ] as const)("comes back from a save written %s", ([, beats, rest], context) => {
    rootOf(textOf(HELD));
    const story = quiet(() => recordedScript(textOf(HELD), context));
    story.onError = () => {};
    for (let beat = 0; beat < beats; beat++) quiet(() => story.Continue());
    const save = quiet(() => story.state.toJson());
    const loaded = quiet(() => recordedScript(textOf(HELD), context));
    quiet(() => loaded.state.LoadJson(save));
    expect(played(loaded)).toEqual({ texts: rest, errors: [] });
  });

  const stoppedBelow = () => {
    const story = new ProgramStory(rootOf(textOf(HELD)));
    quiet(() => story.Continue());
    quiet(() => story.Continue());
    return story;
  };

  test("leaves a closure built from a save without it nil, and reports nothing", () => {
    const story = stoppedBelow();
    const cells = story.state.callStack.elements.flatMap(({ temporaryScopes }) =>
      temporaryScopes.flatMap((scope) =>
        [...scope.keys()].filter((name) => name.startsWith("a$")).map((name) => ({ scope, name })),
      ),
    );
    expect(cells).toHaveLength(1);
    for (const { scope, name } of cells) scope.delete(name);
    expect(played(story)).toEqual({ texts: ["Built nil.", "Again nil."], errors: [] });
  });

  test("is made for the local a closure reads past a later one", () => {
    expect(JSON.stringify(programListing(rootOf(textOf(HELD))))).toContain("a$1$");
  });

  test("is not among the variables a debugger lists", () => {
    const story = stoppedBelow();
    const thread = story.state.callStack.currentThread.threadIndex;
    const listed = variablesOf(story, { kind: "frame", thread, frame: 0 }, new StoryRefs());
    expect(listed!.map(({ name }) => name)).toEqual(["a"]);
  });

  test.each([
    ["no closure reads the earlier one", ["local a = 1", "Got {a}.", "local a = 2", "local g = function() return a end", "Got {g()}."]],
    ["the later one is in a block of its own", ["local a = 1", "local g = function() return a end", "if true then", "  local a = 2", "end", "Got {g()}."]],
    ["the closure's own local has the name", ["local a = 1", "local g = function() local a = 3; return a end", "local a = 2", "Got {g()} {a}."]],
  ])("is not made where %s", (_, body) => {
    const listing = programListing(rootOf(textOf(["scene start", ...body.map((line) => `  ${line}`), "end"])));
    expect(JSON.stringify(listing)).not.toContain("a$");
  });
});

describe("an incremental compile of a redeclared local's closure (I-1468)", () => {
  const base = textOf(inBranch(closureIn(["if true then"], ["end"], "& "), ["local a = 1", "local b = 3"], ["local a = 2"]));

  const EDITS: [name: string, edits: [string, string][], expected: string][] = [
    ["a local of the name inserted above it", [["local b = 3", "local b = 3\n  local a = 4"]], "Got 4."],
    ["the local below it removed", [["  local a = 2\n", ""]], "Got 1."],
    ["the local below it removed, then written again", [["  local a = 2\n", ""], ["  -> B", "  local a = 2\n  -> B"]], "Got 1."],
    ["the closure's read changed, then restored", [["return a", "return b"], ["return b", "return a"]], "Got 1."],
    ["the closure's read changed", [["return a", "return b"]], "Got 3."],
    ["the closure removed, then written again", [["      & f = function() return a end\n", ""], ["    if true then\n", "    if true then\n      & f = function() return a end\n"]], "Got 1."],
  ];

  test.each(EDITS)("shows what a cold compile shows with %s", (_, edits, expected) => {
    const session = programSession(base);
    let root = session.root;
    for (const [before, after] of edits) root = session.edit(before, after);
    const cold = rootOf(session.text);
    expect(programListing(root)).toEqual(programListing(cold));
    expect(played(new ProgramStory(root))).toEqual(played(new ProgramStory(cold)));
    expect(played(new ProgramStory(root)).texts).toEqual([expected]);
  });
});
