import { describe, expect, test } from "vitest";
import { LOCAL_OUTSIDE_FLOW_MESSAGE } from "../../src/compiler/syntax/declarationPlacement";
import type { RecordingContext } from "../corpus/recordedStory";
import {
  MAIN_URI,
  compileScript,
  errorsOf,
  programCompiler,
  recordedScript,
  storyBeats,
} from "../program/programHarness";
import { runConformanceSource } from "./conformanceTestHarness";

const HELPERS_URI = "inmemory:///helpers.luau";
const OTHER_URI = "inmemory:///other.sd";

const TOP_LEVEL =
  "statement must be inside a scene or branch; the top level holds declarations only";
const FUNCTION_PLACEMENT = "function declaration must be at the top level";

const lines = (...text: string[]) => [...text, ""].join("\n");

const quiet = <T>(run: () => T): T => {
  const { warn, error } = console;
  console.warn = console.error = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
    console.error = error;
  }
};

const play = (files: Record<string, string>, context: RecordingContext) =>
  quiet(() => {
    expect(errorsOf(programCompiler(files).compile().program)).toEqual([]);
    const { beats, errors } = storyBeats(recordedScript(files, context));
    return { texts: beats.map((beat) => beat.text.trim()), errors };
  });

const got = (...texts: string[]) => ({ texts, errors: [] });

const inFunctionBody = (body: string[]) => ({
  [MAIN_URI]: lines(
    'store seen = ""',
    "function probe()",
    ...body.map((line) => `  ${line}`),
    "end",
    "scene start",
    "  & probe()",
    "  Got {seen}.",
    "end",
  ),
});

const inLuauFile = (body: string[]) => ({
  [MAIN_URI]: lines(
    'store seen = ""',
    "scene start",
    '  run "helpers"',
    "  Got {seen}.",
    "end",
  ),
  [HELPERS_URI]: lines(...body),
});

const functionInBlock: [string, string[], string][] = [
  [
    "a do block",
    ["do", "  local x = 1", "  function g()", "    return x", "  end", "end", "seen = tostring(g())"],
    "Got 1.",
  ],
  [
    "a do block whose local shadows an outer one",
    [
      "local x = 7",
      "do",
      "  local x = 1",
      "  function g()",
      "    return x",
      "  end",
      "end",
      'seen = tostring(g()) .. " " .. tostring(x)',
    ],
    "Got 1 7.",
  ],
  [
    "an if block",
    ["if true then", "  local x = 1", "  function g()", "    return x", "  end", "end", "seen = tostring(g())"],
    "Got 1.",
  ],
  [
    "an elseif block",
    [
      "if false then",
      "  local x = 1",
      "  function g()",
      "    return x",
      "  end",
      "elseif true then",
      "  local x = 2",
      "  function g()",
      "    return x",
      "  end",
      "end",
      "seen = tostring(g())",
    ],
    "Got 2.",
  ],
  [
    "an else block",
    [
      "if false then",
      "  local x = 1",
      "  function g()",
      "    return x",
      "  end",
      "else",
      "  local x = 3",
      "  function g()",
      "    return x",
      "  end",
      "end",
      "seen = tostring(g())",
    ],
    "Got 3.",
  ],
  [
    "a for loop",
    [
      "local kept = {}",
      "for i = 1, 2 do",
      "  local x = i * 10",
      "  function g()",
      "    return x + i",
      "  end",
      "  kept[i] = g",
      "end",
      'seen = tostring(kept[1]()) .. " " .. tostring(kept[2]()) .. " " .. tostring(g())',
    ],
    "Got 11 22 22.",
  ],
  [
    "a nested block",
    [
      "do",
      "  local x = 1",
      "  if true then",
      "    local y = 2",
      "    function g()",
      "      return x + y * 10",
      "    end",
      "  end",
      "end",
      "seen = tostring(g())",
    ],
    "Got 21.",
  ],
];

const twoOnOneLine: [string, string[]][] = [
  [
    "two named functions",
    [
      "function f() return 1 end; function g() return 2 end",
      'seen = tostring(f()) .. " " .. tostring(g())',
    ],
  ],
  [
    "two local functions",
    [
      "local function f() return 1 end; local function g() return 2 end",
      'seen = tostring(f()) .. " " .. tostring(g())',
    ],
  ],
  [
    "a closure beside a named function",
    [
      "local f = function() return 1 end; function g() return 2 end",
      'seen = tostring(f()) .. " " .. tostring(g())',
    ],
  ],
  [
    "two closures in a table",
    [
      "local t = { f = function() return 1 end, g = function() return 2 end }",
      'seen = tostring(t.f()) .. " " .. tostring(t.g())',
    ],
  ],
];

describe("a function statement in a block reads the block's local after the block ends", () => {
  test.for(functionInBlock)("in a function body, in %s", ([, body, shown], context) => {
    expect(play(inFunctionBody(body), context)).toEqual(got(shown));
  });

  test.for(functionInBlock)("at the top level of a .luau file, in %s", ([, body, shown], context) => {
    expect(play(inLuauFile(body), context)).toEqual(got(shown));
  });
});

const refusedBlocks: [string, string][] = [
  ["a do block", "do"],
  ["an if block", "if true then"],
  ["a for loop", "for i = 1, 1 do"],
];

describe("a function statement in a block outside every function is refused", () => {
  const block = (header: string) => [
    header,
    "  local x = 1",
    "  function g()",
    "    return x",
    "  end",
    "end",
  ];

  test.each(refusedBlocks)("at the top level of a script, in %s", (_, header) => {
    const { program } = quiet(() =>
      compileScript(lines(...block(header), "scene start", "  Begin.", "end")),
    );
    expect(errorsOf(program)).toEqual([
      [0, TOP_LEVEL],
      [1, LOCAL_OUTSIDE_FLOW_MESSAGE],
    ]);
  });

  test.each(refusedBlocks)("in a scene, in %s", (_, header) => {
    const { program } = quiet(() =>
      compileScript(
        lines("scene start", ...block(header).map((line) => `  ${line}`), "  Begin.", "end"),
      ),
    );
    expect(errorsOf(program)).toEqual([[3, FUNCTION_PLACEMENT]]);
  });
});

describe("a top-level function and another script's scene", () => {
  test("a top-level local the function would read is refused", () => {
    const { program } = quiet(() =>
      compileScript(
        lines("local x = 1", "function g()", "  return x", "end", "scene start", "  Got {g()}.", "end"),
      ),
    );
    expect(errorsOf(program)).toEqual([[0, LOCAL_OUTSIDE_FLOW_MESSAGE]]);
  });

  test("the function reads its script's store while the scene has a local of that name", (context) => {
    expect(
      play(
        {
          [MAIN_URI]: lines(
            "store x = 1",
            "function g()",
            "  return x",
            "end",
            "scene start",
            "  -> S",
            "end",
          ),
          [OTHER_URI]: lines("scene S", "  local x = 5", "  Got {g()} {x}.", "end"),
        },
        context,
      ),
    ).toEqual(got("Got 1 5."));
  });
});

describe("two functions on one line keep their own bodies", () => {
  test.for(twoOnOneLine)("in a function body, %s", ([, body], context) => {
    expect(play(inFunctionBody(body), context)).toEqual(got("Got 1 2."));
  });

  test.for(twoOnOneLine)("in a .luau file, %s", ([, body], context) => {
    expect(play(inLuauFile(body), context)).toEqual(got("Got 1 2."));
  });

  test.for<[string, string[], string, string]>([
    [
      "two functions of a marked line",
      ["& function f() return 1 end; function g() return 2 end"],
      "{f()} {g()}",
      "Got 1 2.",
    ],
    [
      "three functions of a marked line",
      ["& function f() return 1 end; function g() return 2 end; function h() return 3 end"],
      "{f()} {g()} {h()}",
      "Got 1 2 3.",
    ],
    [
      "a function starting on the line another ends on",
      ["& function f()", "  return 1", "end; function g()", "  return 2", "end"],
      "{f()} {g()}",
      "Got 1 2.",
    ],
    [
      "functions with parameters and closures of their own",
      [
        "& function f(a) return function() return a end end; function g(b, c) return function() return b * c end end",
      ],
      "{f(1)()} {g(2, 3)()}",
      "Got 1 6.",
    ],
    [
      "a store's function before a function",
      ["& store f = function() return 1 end; function g() return 2 end"],
      "{f()} {g()}",
      "Got 1 2.",
    ],
    [
      "a function before a store's function",
      ["& function f() return 1 end; store g = function() return 2 end"],
      "{f()} {g()}",
      "Got 1 2.",
    ],
    [
      "two functions with no semicolon",
      ["function f() return 1 end function g() return 2 end"],
      "{f()} {g()}",
      "Got 1 2.",
    ],
  ])("at the top level of a script, %s", ([, declared, read, shown], context) => {
    expect(
      play(
        { [MAIN_URI]: lines(...declared, "scene start", `  Got ${read}.`, "end") },
        context,
      ),
    ).toEqual(got(shown));
  });

  test("in a store's table", (context) => {
    expect(
      play(
        {
          [MAIN_URI]: lines(
            "store t = { f = function() return 1 end, g = function() return 2 end }",
            "scene start",
            "  Got {t.f()} {t.g()}.",
            "end",
          ),
        },
        context,
      ),
    ).toEqual(got("Got 1 2."));
  });

  test("as closures of a scene", (context) => {
    expect(
      play(
        {
          [MAIN_URI]: lines(
            "scene start",
            "  & local f = function() return 1 end; local g = function() return 2 end",
            "  Got {f()} {g()}.",
            "end",
          ),
        },
        context,
      ),
    ).toEqual(got("Got 1 2."));
  });

  test("as a define's methods", (context) => {
    expect(
      play(
        {
          [MAIN_URI]: lines(
            "define pair {",
            "  function f() return 1 end; function g() return 2 end",
            "}",
            "scene start",
            "  Got {pair.f()} {pair.g()}.",
            "end",
          ),
        },
        context,
      ),
    ).toEqual(got("Got 1 2."));
  });
});

describe("two functions on one line where a function cannot be declared", () => {
  test.each<[string, string[], [number, string][]]>([
    [
      "two functions in a scene",
      ["scene start", "  & function f() return 1 end; function g() return 2 end", "end"],
      [
        [1, FUNCTION_PLACEMENT],
        [1, FUNCTION_PLACEMENT],
      ],
    ],
    [
      "a function beside a closure in a scene",
      ["scene start", "  & local c = function() return 1 end; function g() return 2 end", "end"],
      [[1, FUNCTION_PLACEMENT]],
    ],
    [
      "a function beside a top-level local's closure",
      ["& local c = function() return 1 end; function g() return 2 end", "scene start", "end"],
      [[0, LOCAL_OUTSIDE_FLOW_MESSAGE]],
    ],
  ])("refuses %s", (_, text, errors) => {
    const { program } = quiet(() => compileScript(lines(...text)));
    expect(errorsOf(program)).toEqual(errors);
  });
});

describe("a unary operator on a literal it does not take compiles and raises Luau's error", () => {
  test.for([
    ["return -true", "attempt to perform arithmetic (unm) on boolean"],
    ["local x = -false\nreturn x", "attempt to perform arithmetic (unm) on boolean"],
    ["local y = 2\nlocal x = #1 + y\nreturn x", "attempt to get length of a number value"],
  ] as const)("%s", ([source, message], context) => {
    const r = runConformanceSource(source, context);
    expect(r.errorMessages).toEqual([expect.stringContaining(message)]);
    expect(r.errorMessages[0]).toMatch(/^RUNTIME ERROR: /);
    expect(r.returnedOK).toBe(false);
  });
});
