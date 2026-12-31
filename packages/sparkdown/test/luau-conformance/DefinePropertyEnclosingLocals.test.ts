import { describe, expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedStory";
import { compileScript, errorsOf, recordedScript, storyBeats, warningsOf } from "../program/programHarness";
import { coded } from "../reportText";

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

const run = (lines: string[], context: RecordingContext, reported: [number, string][] = []) =>
  quiet(() => {
    const source = [...lines, ""].join("\n");
    const { program } = compileScript(source);
    expect(errorsOf(program)).toEqual(reported);
    const { beats, errors } = storyBeats(recordedScript(source, context));
    return { texts: beats.map((b) => b.text.trim()), errors };
  });

const got = (...texts: string[]) => ({ texts, errors: [] });

const outer = (body: string[], call = "outer(7)", header = "function outer(v)") => [
  header,
  ...body.map((line) => `  ${line}`),
  "end",
  "scene start",
  `  Got {${call}}.`,
  "end",
];

describe("a property of a define written in a function", () => {
  test("reads the function's own local", (context) => {
    const source = outer(["local a = v", "define thing {", "  n = a", "}", "return thing.n"]);
    expect(run(source, context)).toEqual(got("Got 7."));
  });

  test("reads a local of a function further out", (context) => {
    const source = outer([
      "local a = v",
      "function inner()",
      "  define thing {",
      "    n = a",
      "  }",
      "  return thing.n",
      "end",
      "return inner()",
    ]);
    expect(run(source, context)).toEqual(got("Got 7."));
  });

  test("reads a local of a function further out through a function value", (context) => {
    const source = outer([
      "local a = v",
      "local inner = function()",
      "  define thing {",
      "    n = a",
      "  }",
      "  return thing.n",
      "end",
      "return inner()",
    ]);
    expect(run(source, context)).toEqual(got("Got 7."));
  });

  test("reads a scene's local", (context) => {
    const source = [
      "scene start",
      "  local b = 5",
      "  local function outer()",
      "    define thing {",
      "      n = b",
      "    }",
      "    return thing.n",
      "  end",
      "  Got {outer()}.",
      "end",
    ];
    expect(run(source, context)).toEqual(got("Got 5."));
  });

  test("reads a parameter that hides the define's name", (context) => {
    const source = outer(
      ["define thing {", "  n = thing", "}", 'return _G["thing"].n'],
      "outer(7)",
      "function outer(thing)",
    );
    expect(run(source, context)).toEqual(got("Got 7."));
  });

  test("reads a local in a define in another define's method", (context) => {
    const source = outer([
      "local a = v",
      "define thing {",
      "  function get()",
      "    define other {",
      "      n = a",
      "    }",
      "    return other.n",
      "  end",
      "}",
      "return thing.get()",
    ]);
    expect(run(source, context)).toEqual(got("Got 7."));
  });

  test("reads a local of the method around it in a top-level define", (context) => {
    const source = [
      "define thing {",
      "  function get()",
      "    local a = 7",
      "    define other {",
      "      n = a",
      "    }",
      "    return other.n",
      "  end",
      "}",
      "scene start",
      "  Got {thing.get()}.",
      "end",
    ];
    expect(run(source, context)).toEqual(got("Got 7."));
  });

  test("reads the `self` of the method around the define", (context) => {
    const source = outer([
      "define thing {",
      "  size = 4",
      "  function get()",
      "    define other {",
      "      n = self.size",
      "    }",
      "    return other.n",
      "  end",
      "}",
      "return thing:get()",
    ]);
    expect(run(source, context)).toEqual(got("Got 4."));
  });

  test("reads the local's value when the define's line runs, each time it runs", (context) => {
    const source = outer(
      ["local a = v", "a = a + 1", "define thing {", "  n = a", "}", "a = 100", "return thing.n"],
      "outer(1)}, {outer(5)",
    );
    expect(run(source, context)).toEqual(got("Got 2, 6."));
  });

  const FORMS: [name: string, property: string, read: string, expected: string][] = [
    ["an operator", "n = a + 1", "thing.n", "8"],
    ["a field of the local", "n = t.x", "thing.n", "3"],
    ["an index of the local", 'n = t["x"]', "thing.n", "3"],
    ["a call through the local", "n = f(2)", "thing.n", "4"],
    ["an interpolated string", "n = `is {a}`", "thing.n", "is 7"],
    ["a table", "n = { a, k = a }", "thing.n[1] + thing.n.k", "14"],
    ["a block", "n { k = a, deep { k = a } }", "thing.n.k + thing.n.deep.k", "14"],
    ["a block's list", "n { a, 2 }", "thing.n[1] + thing.n[2]", "9"],
    ["a function value", "n = function() return a end", "thing.n()", "7"],
    ["a computed key", "[key] = 6", "thing.named", "6"],
    ["one of two properties", "n = a, m = 2", "thing.n + thing.m", "9"],
  ];
  for (const [name, property, read, expected] of FORMS) {
    test(`reads locals in ${name}`, (context) => {
      const source = outer([
        "local a = v",
        'local key = "named"',
        "local t = { x = 3 }",
        "local f = function(n) return n * 2 end",
        "define thing {",
        `  ${property}`,
        "}",
        `return ${read}`,
      ]);
      expect(run(source, context)).toEqual(got(`Got ${expected}.`));
    });
  }

  const REPEATS: [name: string, members: string[], read: string, expected: string][] = [
    ["a later value that reads no local", ["n = a", "n = 1"], "thing.n", "1"],
    ["a later value that reads a local", ["n = 1", "n = a"], "thing.n", "7"],
    ["a later bracketed key", ["n = a", '["n"] = 1'], "thing.n", "1"],
    ["a method", ["n = a", "function n() return 1 end"], "thing.n()", "1"],
    ["a later property over a computed key", ["[key] = a", "n = 1"], "thing.n", "1"],
    ["a later block over a computed key", ["[key] = a", "n { x = 1 }"], "thing.n.x", "1"],
    ["a method over a computed key", ["[key] = a", "function n() return 1 end"], "thing.n()", "1"],
    ["a later computed key of a global", ["n = a", "[shared] = 1"], "thing.n", "1"],
    ["a computed key over an earlier property", ["n = 1", "[key] = a"], "thing.n", "7"],
    ["the last of two computed keys", ["[key] = a", "[key] = 1"], "thing.n", "1"],
  ];
  const REPEATED_KEYS = new Set(["a later value that reads no local", "a later value that reads a local", "a later bracketed key"]);
  const DUPLICATE: [number, string][] = [[6, coded("repeated-property", { name: "n", line: 6 })]];
  for (const [name, members, read, expected] of REPEATS) {
    test(`gives a repeated name to ${name}`, (context) => {
      const source = [
        'store shared = "n"',
        ...outer(["local a = v", 'local key = "n"', "define thing {", ...members.map((line) => `  ${line}`), "}", `return ${read}`]),
      ];
      expect(run(source, context, REPEATED_KEYS.has(name) ? DUPLICATE : [])).toEqual(got(`Got ${expected}.`));
    });
  }

  test("keeps a property's changed value beside a computed key", (context) => {
    const source = outer(
      ['local key = "m"', "define thing {", "  [key] = v", "  store count = 0", "}", "thing.count = thing.count + 1", "return thing.count + thing.m"],
      "outer(10)}, {outer(10)",
    );
    expect(run(source, context)).toEqual(got("Got 11, 12."));
  });

  test("evaluates a computed key once", (context) => {
    const source = [
      "store calls = 0",
      "function named(k)",
      "  calls = calls + 1",
      "  return k",
      "end",
      ...outer(['local key = "m"', "define thing {", "  [named(key)] = v", "  n = 1", "}", "return thing.m + calls * 10"]),
    ];
    expect(run(source, context)).toEqual(got("Got 17."));
  });

  test("evaluates a computed key of a global after a local's property when the line runs", (context) => {
    const source = [
      'store shared = "n"',
      "store calls = 0",
      "function named(k)",
      "  calls = calls + 1",
      "  return k",
      "end",
      ...outer(["define thing {", "  n = v", "  [named(shared)] = 1", "}", "return thing.n + calls * 10"], 'outer(7)}, {outer(7)'),
    ];
    expect(run(source, context)).toEqual(got("Got 11, 21."));
  });

  const GLOBAL_VALUES: [name: string, property: string, read: string, expected: string][] = [
    ["a number", "[key] = count", "thing.n", "10"],
    ["a function", "[key] = double", "thing.n(4)", "8"],
    ["a table's field beside an operator", "n = { size = options.size, more = v + 1 }", "thing.n.size + thing.n.more", "11"],
    ["a function beside an operator", "n = { run = double, more = v + 1 }", "thing.n.run(thing.n.more)", "16"],
  ];
  for (const [name, property, read, expected] of GLOBAL_VALUES) {
    test(`keeps the value of a global that holds ${name}`, (context) => {
      const source = [
        "store count = 10",
        "store options = { size = 3 }",
        "function double(n)",
        "  return n * 2",
        "end",
        ...outer(['local key = "n"', "define thing {", `  ${property}`, "}", `return ${read}`]),
      ];
      expect(run(source, context)).toEqual(got(`Got ${expected}.`));
    });
  }

  test("reads the function's variable arguments", (context) => {
    const source = outer(
      ["define thing {", "  n = ...", "}", "return thing.n"],
      "outer(7, 8)",
      "function outer(...)",
    );
    expect(run(source, context)).toEqual(got("Got 7."));
  });

  const VARIABLE_ARGUMENTS: [name: string, define: string[], read: string, expected: string][] = [
    ["as a list item", ["define thing {", "  n = { ... }", "}"], "#thing.n * 10 + thing.n[2]", "28"],
    ["at the end of a list", ["define thing {", "  n = { 1, ... }", "}"], "#thing.n * 10 + thing.n[3]", "38"],
    ["in an operation", ["define thing {", "  n = ... or 1", "}"], "thing.n", "7"],
    ["in a nested block", ["define thing {", "  n {", "    a = ...", "  }", "}"], "thing.n.a", "7"],
    ["in a bracketed key", ["define thing {", "  [...] = 5", "}"], "thing[7]", "5"],
    ["for a define of a kind", ["define robot.rob {", "  n = ...", "}"], "robot.rob.n", "7"],
    ["in a list for a define of a kind", ["define robot.rob {", "  n = { ... }", "}"], "robot.rob.n[2]", "8"],
  ];
  for (const [name, define, read, expected] of VARIABLE_ARGUMENTS) {
    test(`reads the function's variable arguments ${name}`, (context) => {
      const source = [
        "define robot {",
        "  n = 0",
        "}",
        ...outer([...define, `return ${read}`], "outer(7, 8)", "function outer(...)"),
      ];
      const { program } = compileScript([...source, ""].join("\n"));
      expect(warningsOf(program)).toEqual([]);
      expect(run(source, context)).toEqual(got(`Got ${expected}.`));
    });
  }

  test("reads a local after a bracketed key that holds an assignment", (context) => {
    const source = outer([
      "local a = v",
      "define thing {",
      '  [(function() local k = "n" return k end)()] = a',
      "}",
      "return thing.n",
    ]);
    expect(run(source, context)).toEqual(got("Got 7."));
  });

  test("takes a parenthesised key as written, not as a read of the local", (context) => {
    const source = outer([
      'local key = "n"',
      "define thing {",
      "  (key) = v",
      "}",
      'return tostring(thing[key]) .. " " .. thing.key',
    ]);
    expect(run(source, context)).toEqual(got("Got nil 7."));
  });

  test("reads a local for a define of a kind", (context) => {
    const source = [
      "define robot { }",
      ...outer(["local a = v", "define robot.rob {", "  n = a", "}", "return robot.rob.n"]),
    ];
    expect(run(source, context)).toEqual(got("Got 7."));
  });

  test("keeps a name beside the local in a table a reference", (context) => {
    const source = [
      "define robot { }",
      ...outer([
        "local a = v",
        "define robot.rob {",
        "  n = { a, image.sky }",
        "}",
        'return robot.rob.n[1] .. robot.rob.n[2]["$type"] .. robot.rob.n[2]["$name"]',
      ]),
    ];
    expect(run(source, context)).toEqual(got("Got 7imagesky."));
  });

  test("keeps the fields that read no local before the function runs", (context) => {
    const source = [
      "function outer(v)",
      "  local a = v",
      "  define thing {",
      "    m = 2",
      "    n { k = 3, j = a }",
      "  }",
      "  return thing.n.j",
      "end",
      "scene start",
      "  Before {thing.m}, {thing.n.k}, {thing.n.j}.",
      "  Got {outer(7)}, {thing.n.k}.",
      "end",
    ];
    expect(run(source, context)).toEqual(got("Before 2, 3, nil.", "Got 7, 3."));
  });

  test("keeps a block from the start when only a function in it has a local of the name", (context) => {
    const source = [
      "function outer(b)",
      "  define thing {",
      "    n { f = function() local b = 1 define inner { x = b } return inner.x end, g = 2 }",
      "  }",
      "  return b",
      "end",
      "scene start",
      "  Before {type(thing.n.f)}, {thing.n.f()}, {thing.n.g}.",
      "  Got {outer(7)}.",
      "end",
    ];
    expect(run(source, context)).toEqual(got("Before function, 1, 2.", "Got 7."));
  });

  test("reads the global that a local declared after the define hides", (context) => {
    const source = [
      "store a = 3",
      "function outer()",
      "  define thing {",
      "    n = a",
      "  }",
      "  local a = 9",
      "  return thing.n + a",
      "end",
      "scene start",
      "  Got {outer()}.",
      "end",
    ];
    expect(run(source, context)).toEqual(got("Got 12."));
  });

  test("reads the global that an ended block's local hid", (context) => {
    const source = [
      "store a = 3",
      "function outer()",
      "  do",
      "    local a = 9",
      "  end",
      "  define thing {",
      "    n = a",
      "  }",
      "  return thing.n",
      "end",
      "scene start",
      "  Got {outer()}.",
      "end",
    ];
    expect(run(source, context)).toEqual(got("Got 3."));
  });
});
