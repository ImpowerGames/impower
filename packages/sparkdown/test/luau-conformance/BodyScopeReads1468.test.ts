import { beforeAll, describe, expect, test } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import { compileScript, programSession } from "../program/programHarness";
import { programListing } from "../programListing";
import {
  BLOCKS,
  closureIn,
  inBranch,
  inLocalFunction,
  inLuau,
  play,
  played,
  playPicking,
  rootOf,
  textOf,
  type Case,
} from "./flowBodies";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

let luau: LuauVm;

beforeAll(async () => {
  luau = await loadOfficialLuauVm();
}, 120_000);

describe("a closure in a block of a branch reads the scene's local written above the branch (I-1468)", () => {
  test.for(BLOCKS)("not the one written below it, in %s", ([, open, close], context) => {
    const below = ["local a = 5"];
    expect(play(inBranch(closureIn(open, close, "& "), [], below), context)).toEqual(
      inLuau(luau, inLocalFunction(closureIn(open, close, ""), [], below)),
    );
  });

  test("and the store of the name where only a local below declares it", (context) => {
    const [open, close] = [["if true then"], ["end"]];
    const below = ["local a = 2"];
    expect(play(["store a = 1", ...inBranch(closureIn(open, close, "& "), [], below)], context)).toEqual(
      inLuau(luau, ["a = 1", ...inLocalFunction(closureIn(open, close, ""), [], below)]),
    );
  });
});

describe("a call in a block reads the local that takes a builtin's name there (I-1468)", () => {
  const mine = 'function(v) return "mine" end';
  const CASES: Case[] = [
    [
      "a local of the block",
      ["scene start", "  if true then", `    local type = ${mine}`, "    Got {type(1)}.", "  end", "end"],
      ["if true then", `  local type = ${mine}`, '  print("Got " .. type(1) .. ".")', "end"],
    ],
    [
      "a local of a block around it",
      ["scene start", "  if true then", `    local type = ${mine}`, "    do", "      Got {type(1)}.", "    end", "  end", "end"],
      ["if true then", `  local type = ${mine}`, "  do", '    print("Got " .. type(1) .. ".")', "  end", "end"],
    ],
    [
      "a generic loop's variable",
      ["scene start", `  for _, type in {${mine}} do`, "    Got {type(1)}.", "  end", "end"],
      [`for _, type in {${mine}} do`, '  print("Got " .. type(1) .. ".")', "end"],
    ],
    [
      "a local named like a library, through its member",
      ["scene start", "  if true then", `    local math = { abs = ${mine} }`, "    Got {math.abs(-1)}.", "  end", "end"],
      ["if true then", `  local math = { abs = ${mine} }`, '  print("Got " .. math.abs(-1) .. ".")', "end"],
    ],
  ];

  test.for(CASES)("%s", ([, script, counterpart], context) => {
    expect(play(script, context)).toEqual(inLuau(luau, counterpart));
  });

  const ENDED: Case[] = [
    [
      "a block that has ended",
      ["scene start", "  do", `    local type = ${mine}`, "  end", "  if true then", "    Got {type(1)}.", "  end", "end"],
      ["do", `  local type = ${mine}`, "end", "if true then", '  print("Got " .. type(1) .. ".")', "end"],
    ],
    [
      "another arm of the `if`",
      ["scene start", "  if false then", `    local type = ${mine}`, "  else", "    Got {type(1)}.", "  end", "end"],
      ["if false then", `  local type = ${mine}`, "else", '  print("Got " .. type(1) .. ".")', "end"],
    ],
    [
      "the block, below the call",
      ["scene start", "  if true then", "    Got {type(1)}.", `    local type = ${mine}`, "  end", "end"],
      ["if true then", '  print("Got " .. type(1) .. ".")', `  local type = ${mine}`, "end"],
    ],
    [
      "the statement whose value calls it",
      ["scene start", "  local type = function(v) return type(v) end", "  Got {type(1)}.", "end"],
      ["local type = function(v) return type(v) end", 'print("Got " .. type(1) .. ".")'],
    ],
    [
      "a statement of the block whose value calls it",
      ["scene start", "  if true then", "    local type, n = function(v) return type(v) end, 1", "    Got {type(n)}.", "  end", "end"],
      ["if true then", "  local type, n = function(v) return type(v) end, 1", '  print("Got " .. type(n) .. ".")', "end"],
    ],
  ];

  test.for(ENDED)("and the builtin past a local of %s", ([, script, counterpart], context) => {
    expect(play(script, context)).toEqual(inLuau(luau, counterpart));
  });
});

describe("choices in a block of a choose block (I-1468)", () => {
  const GATES: [name: string, open: string[], close: string[]][] = [
    ["an `if`", ["if true then"], ["end"]],
    ["an `elseif`", ["if false then", "  + Never", "elseif true then"], ["end"]],
    ["an `else`", ["if false then", "  + Never", "else"], ["end"]],
    ["a `do` block", ["do"], ["end"]],
    ["a numeric `for`", ["for i = 1, 1 do"], ["end"]],
    ["a generic `for`", ["for _, v in {1} do"], ["end"]],
    ["a `while`", ["while n < 1 do", "  & n = n + 1"], ["end"]],
    ["a `repeat`", ["repeat"], ["until true"]],
    ["an `if` in a `do` block", ["do", "if true then"], ["end", "end"]],
  ];
  const PICKS: [name: string, picked: number][] = [
    ["the first", 0],
    ["the second", 1],
  ];
  const own = 'local math = { abs = function(v) return "own" end }';
  const shared = 'local type = function(v) return "shared" end';
  const cases = GATES.flatMap(([gate, open, close]) =>
    PICKS.map(([name, picked]) => [name, gate, open, close, picked] as const),
  );

  test.for(cases)("%s reads its own locals and the block's, not the other choice's, in %s", ([, , open, close, picked], context) => {
    const script = [
      "store n = 0",
      "scene start",
      "  choose",
      ...open.map((line) => `    ${line}`),
      `      ${shared}`,
      "      + First",
      `        ${own}`,
      "        One {math.abs(-1)} {type(1)}.",
      "      + Second",
      "        Two {math.abs(-1)} {type(1)}.",
      ...close.map((line) => `    ${line}`),
      "  end",
      "end",
    ];
    const counterpart = [
      "do",
      `  ${shared}`,
      `  if ${picked} == 0 then`,
      '    print("First")',
      `    ${own}`,
      '    print("One " .. math.abs(-1) .. " " .. type(1) .. ".")',
      "  else",
      '    print("Second")',
      '    print("Two " .. math.abs(-1) .. " " .. type(1) .. ".")',
      "  end",
      "end",
    ];
    expect(playPicking(script, [picked], context)).toEqual(inLuau(luau, counterpart));
  });
});

describe("a method of a define in a closure reads the flow's local of a builtin's or a function's name (I-1468)", () => {
  const READS: [name: string, local: string, read: string][] = [
    ["a builtin", 'local type = function(v) return "mine" end', "type(1)"],
    ["a library", 'local math = { abs = function(v) return "mine" end }', "math.abs(-1)"],
    ["a function of the script", 'local helper = function() return "mine" end', "helper()"],
  ];
  const PLACES: [name: string, open: string[], close: string[]][] = [
    ["a scene", [], []],
    ["an `if` block", ["  if true then"], ["  end"]],
    ["a branch", ["  -> inner", "  branch inner"], ["  end"]],
  ];
  const cases = PLACES.flatMap(([place, open, close]) =>
    READS.map(([name, local, read]) => [name, place, open, close, local, read] as const),
  );

  test.for(cases)("%s, in %s", ([, , open, close, local, read], context) => {
    const helper = ["function helper()", '  return "global"', "end"];
    const script = [
      ...helper,
      "scene start",
      ...open,
      `    ${local}`,
      "    local f = function()",
      "      define thing {",
      "        get()",
      `          return ${read}`,
      "        end",
      "      }",
      "      return thing:get()",
      "    end",
      "    Got {f()}.",
      ...close,
      "end",
    ];
    const counterpart = [
      ...helper,
      local,
      "local f = function()",
      `  local thing = { get = function(self) return ${read} end }`,
      "  return thing:get()",
      "end",
      'print("Got " .. f() .. ".")',
    ];
    expect(play(script, context)).toEqual(inLuau(luau, counterpart));
  });
});

describe("a closure in a block a jump to a label runs again (I-1468)", () => {
  test("reads the global of a name the flow declares below the block", (context) => {
    const script = [
      "store n = 0",
      "store f = nil",
      "scene start",
      "  label again",
      "  if n == 1 then",
      "    & f = function() return a end",
      "    Got {tostring(f())}.",
      "    -> Finish",
      "  end",
      "  local a = 5",
      "  & n = n + 1",
      "  -> again",
      "end",
      "scene Finish",
      "  Over.",
      "end",
    ];
    const counterpart = [
      "local n, f = 0, nil",
      "while true do",
      "  if n == 1 then",
      "    f = function() return a end",
      '    print("Got " .. tostring(f()) .. ".")',
      "    break",
      "  end",
      "  local a = 5",
      "  n = n + 1",
      "end",
      'print("Over.")',
    ];
    expect(play(script, context)).toEqual(inLuau(luau, counterpart));
  });
});

describe("a function in the value of a local a jump runs again (I-1468)", () => {
  test("reads the global, not the local its last run declared", (context) => {
    const script = [
      "store n = 0",
      "scene start",
      "  label again",
      "  & n = n + 1",
      "  local a = function() return type(a) end",
      "  Got {a()}.",
      "  if n < 2 then",
      "    -> again",
      "  end",
      "end",
    ];
    const counterpart = [
      "for n = 1, 2 do",
      "  local a = function() return type(a) end",
      '  print("Got " .. a() .. ".")',
      "end",
    ];
    expect(play(script, context)).toEqual(inLuau(luau, counterpart));
  });
});

describe("an incremental compile of a block's closure (I-1468)", () => {
  const base = textOf(inBranch(closureIn(["if true then"], ["end"], "& "), ["local a = 1", "local b = 3"], ["local c = 2"]));

  const EDITS: [name: string, edits: [string, string][], expected: string][] = [
    ["a local of the name inserted above it", [["local b = 3", "local b = 3\n  local a = 4"]], "Got 4."],
    ["the local it reads removed", [["  local a = 1\n", ""]], "Got nil."],
    ["the local it reads renamed", [["local a = 1", "local d = 1"]], "Got nil."],
    ["the local it reads moved below the branch", [["  local a = 1\n", ""], ["  local c = 2", "  local a = 1\n  local c = 2"]], "Got nil."],
    ["a local of the block inserted above it", [["    if true then\n", "    if true then\n      local a = 6\n"]], "Got 6."],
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

describe("an incremental compile of a function name that is cut short (I-1468)", () => {
  const script = (local: string) =>
    textOf(["scene start", `  local ${local} = 1`, "  Plain line.", "  function t.()", "    return 1", "  end", "end"]);

  test.each([
    ["a local above it takes the name before the dot", "x", "t"],
    ["the local above it gives up the name before the dot", "t", "x"],
  ])("compiles as a cold compile does once %s", (_, before, after) => {
    const session = programSession(script(before));
    const edited = programListing(session.edit(`local ${before} = 1`, `local ${after} = 1`));
    expect(session.text).toBe(script(after));
    expect(edited).toEqual(programListing(compileScript(script(after)).program.chunks!));
  });
});

describe("a closure over a local its scene declares again (I-1468)", () => {
  test("reads the value of its own run past a jump back above it, and in a scene entered again", (context) => {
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

  test("reads nil in a branch another scene enters", (context) => {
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

  test("reads the earlier one where the later is in a block of its own", (context) => {
    const body = ["local a = 1", "local g = function() return a end", "if true then", "  local a = 2", "end"];
    const script = ["scene start", ...body.map((line) => `  ${line}`), "  Got {g()}.", "end"];
    expect(play(script, context)).toEqual(inLuau(luau, [...body, 'print("Got " .. g() .. ".")']));
  });
});
