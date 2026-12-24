import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { testVm } from "../engineUnderTest";
import { runToStop } from "../vm/storyVmHarness";
import {
  MAIN_URI,
  compileScript,
  describeRoot,
  programCompiler,
  programSession,
  recordedScript,
  storyBeats,
  type RecordingContext,
} from "./programHarness";

const OTHER_URI = "inmemory:///other.sd";
const RAN = "This starting value raised an error when it ran: ";
const REFERENCE = "Property cannot reference another property.";

let logged: unknown[][];

beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...args) => {
    logged.push(args);
  });
});

afterEach(() => {
  expect(logged).toEqual([]);
  vi.restoreAllMocks();
});

const messageOf = (message: string | { value: string }) =>
  typeof message === "string" ? message : message.value;

const errorsIn = (program: SparkProgram, uri = MAIN_URI) =>
  (program.diagnostics?.[uri] ?? [])
    .filter((d) => d.severity === 1)
    .map(({ range, message }) => [
      `${range.start.line}:${range.start.character}-${range.end.line}:${range.end.character}`,
      messageOf(message),
    ]);

const scene = (line: string) => `scene start\n  ${line}\nend\n`;

const played = (program: SparkProgram) => {
  expect(program.chunks).toBeDefined();
  return runToStop(testVm(program.chunks!).vm).texts;
};

const recorded = (texts: string | Record<string, string>, context: RecordingContext) => {
  const { beats, errors } = storyBeats(recordedScript(texts, context));
  return { lines: beats.map((beat) => beat.text), raised: errors };
};

describe("a define property whose value fails when the program is built", () => {
  it("is one error on the expression, and the story plays", (context) => {
    const text = `define character.hero {\n  my_group = { sub_key = a - b }\n}\n${scene("A coin.")}`;
    const { program } = compileScript(text);
    expect(errorsIn(program)).toEqual([
      ["1:25-1:30", `${RAN}attempt to perform arithmetic (sub) on nil`],
    ]);
    expect(recorded(text, context)).toEqual({
      lines: ["A coin.\n"],
      raised: ["1: attempt to perform arithmetic (sub) on nil"],
    });
  });

  const WARE = "define ware {\n  price = 4\n}\n";
  const LAMP = "define ware.lamp {\n  price = ware.other.price\n}\n";
  const OTHER = "define ware.other {\n  price = 9\n}\n";
  const SHOWN = scene("{ware.lamp.price} {ware.other.price}");
  it.for<[string, Record<string, string>, string, string, string?]>([
    ["below it", { [MAIN_URI]: WARE + LAMP + OTHER + SHOWN }, "4:10-4:26", "4 9\n", "price"],
    ["above it", { [MAIN_URI]: WARE + OTHER + LAMP + SHOWN }, "7:10-7:26", "9 9\n"],
    ["in a second script", { [MAIN_URI]: WARE + LAMP + SHOWN, [OTHER_URI]: OTHER }, "4:10-4:26", "4 9\n", "price"],
    ["in a second script with its type", { [MAIN_URI]: LAMP + SHOWN, [OTHER_URI]: WARE + OTHER }, "1:10-1:26", "4 9\n", "other"],
  ])("that reads a definition %s keeps the program and only the compiler's own errors", ([, texts, at, shown, unread], context) => {
    for (const seedBuiltinsIntoStory of [true, false]) {
      const { program } = programCompiler(texts, { seedBuiltinsIntoStory }).compile();
      expect(errorsIn(program)).toEqual([
        [at, REFERENCE],
        [at, "Cannot assign 'string' to 'number' property"],
      ]);
      expect(errorsIn(program, OTHER_URI)).toEqual([]);
      expect(program.chunks).toBeDefined();
    }
    expect(recorded(texts, context)).toEqual({
      lines: [shown],
      raised: unread ? [`1: attempt to index nil with '${unread}'`] : [],
    });
  });

  it("is one error on the expression when it stands on the line after its `=`", () => {
    const { program } = compileScript(`define character.hero {\n  bag {\n    coins =\n      1 - nil\n  }\n}\n${scene("A.")}`);
    expect(errorsIn(program)).toEqual([
      ["3:6-3:13", `${RAN}attempt to perform arithmetic (sub) on number and nil`],
    ]);
  });

  it.each([
    ["define shop {\n  y =\n    f(1 2)\n}\n", ["2:8-2:9"]],
    ["define shop {\n  y =\n    1 +\n  z = 2\n}\n", ["3:4-3:5"]],
    ["define shop {\n  y =\n    (1 - nil) +\n  z = 2\n}\n", ["3:4-3:5"]],
    ["define shop {\n  y = f((1\n}\n", ["2:0-2:1"]],
    ["store y = f(1 2)\n", ["0:14-0:15"]],
    ["store y = (1 - nil) +\nstore = 2\n", ["1:6-1:7"]],
  ])("has only the syntax errors of a value the compiler could not read: %j", (declaration, ranges) => {
    const { program } = compileScript(declaration + scene("A."));
    expect(program.chunks).toBeDefined();
    expect(errorsIn(program).filter(([, message]) => message!.startsWith(RAN))).toEqual([]);
    expect(errorsIn(program).map(([range]) => range)).toEqual(expect.arrayContaining(ranges));
  });

  it("reads as if its line were not written, and the other properties keep their values", (context) => {
    const script = (failing: readonly string[]) =>
      [
        "define character {",
        '  name = "none"',
        "  mood = 7",
        "}",
        "define character.guard {",
        "  bag { coins = 1, keys = 2 }",
        "}",
        "define character.hero as guard {",
        '  name = "Hero"',
        ...failing.slice(0, 1),
        "  bag {",
        ...failing.slice(1, 2),
        "    keys = 5",
        "  }",
        ...failing.slice(2),
        "  last = 3",
        "}",
        scene(
          "{character.hero.name} {character.hero.mood} {character.hero.bag.coins} {character.hero.bag.keys} {character.hero.items == nil} {character.hero.last}",
        ),
      ].join("\n");
    const text = script(["  mood = 1 + nil", "    coins = 1 .. nil", "  items = { 1, 2 - nil }", '  [nil .. "x"] = 4']);
    const { program } = compileScript(text);
    const lines = ["Hero 7 nil 5 true 3\n"];
    expect(recorded(text, context)).toEqual({
      lines,
      raised: [
        "1: attempt to perform arithmetic (add) on number and nil",
        "1: attempt to concatenate number with nil",
        "1: attempt to perform arithmetic (sub) on number and nil",
        "1: attempt to concatenate nil with string",
      ],
    });
    expect(recorded(script([]), context)).toEqual({ lines, raised: [] });
    const reported = errorsIn(program).map(([range]) => Number(range!.split(":")[0]));
    expect([...new Set(reported)].sort((a, b) => a - b)).toEqual([9, 11, 14, 15]);
  });
});

describe("a property of an override or a replace whose value fails when the program is built", () => {
  it.for([
    ["override", "9 4 7 8 5\n"],
    ["replace", "9 2 nil nil 5\n"],
  ] as const)("leaves the rest of the %s in place", ([keyword, shown], context) => {
    const text = [
      "define shop {",
      "  size = 1",
      "  rent = 2",
      "}",
      "define shop.a {",
      "  size = 3",
      "  rent = 4",
      "  bag { x = 7, y = 8 }",
      "}",
      `${keyword} shop.a {`,
      "  rent = unset - 1",
      "  size = 9",
      "  bag {",
      "    x = 2 .. nil",
      "  }",
      "}",
      "store after = 5",
      scene("{shop.a.size} {shop.a.rent} {shop.a.bag.x} {shop.a.bag.y} {after}"),
    ].join("\n");
    expect(errorsIn(compileScript(text).program).map(([range]) => range).sort()).toEqual(["10:9-10:18", "10:9-10:18", "13:8-13:16"]);
    expect(recorded(text, context)).toEqual({
      lines: [shown],
      raised: [
        "1: attempt to perform arithmetic (sub) on nil and number",
        "1: attempt to concatenate number with nil",
      ],
    });
  });
});

describe("a definition with one property that names nothing and another whose value cannot be worked out", () => {
  const reportsOf = (text: string) =>
    (compileScript(text).program.diagnostics?.[MAIN_URI] ?? [])
      .filter((d) => /^(Cannot find item|Initial value must|This starting value)/.test(messageOf(d.message)))
      .map((d) => [d.range.start.line, d.severity, messageOf(d.message)])
      .sort(([a], [b]) => Number(a) - Number(b));

  it("has a report on each of the two lines of a config define, which refuses the value, and keeps the other property", (context) => {
    const text = [
      "define animation.slide {",
      "  first = nowhere.thing",
      "  second = 1 - nil",
      "  third = 3",
      "}",
      scene("{animation.slide.second} {animation.slide.third}"),
    ].join("\n");
    expect(reportsOf(text)).toEqual([
      [1, 2, "Cannot find item or path named `nowhere.thing`"],
      [2, 1, "Initial value must be a number, string, boolean, or reference"],
    ]);
    expect(recorded(text, context)).toEqual({ lines: ["nil 3\n"], raised: [] });
  });

  it("has a report on each of the two lines of an override, and keeps its other property", (context) => {
    const text = [
      "define shop.a {",
      "  bag { x = 7, y = 8 }",
      "  last = 1",
      "}",
      "override shop.a {",
      "  link = nowhere.thing",
      "  bag {",
      "    x = 2 .. nil",
      "  }",
      "  last = 9",
      "}",
      scene("{shop.a.bag.x} {shop.a.bag.y} {shop.a.last}"),
    ].join("\n");
    expect(reportsOf(text)).toEqual([
      [5, 2, "Cannot find item or path named `nowhere.thing`"],
      [7, 1, `${RAN}attempt to concatenate number with nil`],
    ]);
    expect(recorded(text, context)).toEqual({
      lines: ["7 8 9\n"],
      raised: ["1: attempt to concatenate number with nil"],
    });
  });
});

describe("a define in a function that a store calls", () => {
  it("fails in the property that reads a local as the function's own code does, and keeps the properties that read none", (context) => {
    const text = [
      "function open()",
      "  local low = 2",
      "  define shop {",
      "    size = 6",
      "    rent = 1 - nil",
      "    room = low - nil",
      "    last = 3",
      "  }",
      "  return 1",
      "end",
      "store before = 1",
      "store opened = open()",
      "store after = 5",
      scene("{shop.size} {shop.rent} {shop.room} {shop.last} {before} {opened} {after}"),
    ].join("\n");
    const { program } = compileScript(text);
    expect(errorsIn(program).map(([range]) => range).sort()).toEqual(["11:15-11:21", "4:11-4:18"]);
    expect(recorded(text, context)).toEqual({
      lines: ["6 nil nil 3 1 nil 5\n"],
      raised: [
        "1: attempt to perform arithmetic (sub) on number and nil",
        "1: attempt to perform arithmetic (sub) on number and nil",
      ],
    });
  });
});

describe("a store whose value fails when the program is built", () => {
  it("is one error on its value, and gives a program that plays", (context) => {
    const text = `store h = setmetatable({}, {})()\n${scene("A coin.")}`;
    const { program } = compileScript(text);
    expect(errorsIn(program)).toEqual([["0:10-0:32", `${RAN}attempt to call a table value`]]);
    expect(recorded(text, context)).toEqual({
      lines: ["A coin.\n"],
      raised: ["1: attempt to call a table value"],
    });
  });

  it("reads as nil, and the declarations before and after it hold their values", (context) => {
    const text = [
      "function bad()",
      '  error("bad")',
      "  return 1, 2",
      "end",
      "store before = 1",
      "store x = 3 + (1 - nil)",
      "store a, b = 2, bad()",
      "store c, d = bad()",
      'store text = "{1 - nil} t"',
      "store after = 5",
      "const LIMIT = 1 .. nil",
      "define shop {",
      "  size = 6",
      "}",
      scene("{before} {x} {a} {b} {c} {d} {text} {after} {LIMIT} {shop.size}"),
    ].join("\n");
    const { program } = compileScript(text);
    expect(recorded(text, context)).toEqual({
      lines: ["1 nil 2 nil nil nil nil 5 nil 6\n"],
      raised: [
        "1: attempt to concatenate number with nil",
        "1: attempt to perform arithmetic (sub) on number and nil",
        "1: bad",
        "1: bad",
        "1: attempt to perform arithmetic (sub) on number and nil",
      ],
    });
    expect(
      errorsIn(program)
        .map(([range]) => range)
        .sort(),
    ).toEqual(["10:14-10:22", "5:15-5:22", "6:16-6:21", "7:13-7:18", "8:15-8:22"]);
  });

  it("holds nil after a function it calls leaves scopes, text and frames open", (context) => {
    const text = [
      "function inner(n)",
      "  for i = 1, 3 do",
      "    local s = \"{i} {n.x}\"",
      "  end",
      "  return 1",
      "end",
      "function outer()",
      "  if true then",
      "    local kept = 1",
      "    return kept + inner(nil)",
      "  end",
      "end",
      "store x = outer()",
      "store after = 5",
      scene("{x} {after}"),
    ].join("\n");
    const { program } = compileScript(text);
    expect(recorded(text, context)).toEqual({
      lines: ["nil 5\n"],
      raised: ["1: attempt to index nil with 'x'"],
    });
    expect(errorsIn(program).map(([range]) => range)).toEqual(["12:10-12:17"]);
  });

  it("is reported beside another error on its line that is not on its value", () => {
    const { program } = compileScript(`store a, b = 1 - nil, function() return 1 + end\n${scene("A.")}`);
    expect(errorsIn(program).filter(([, message]) => message!.startsWith(RAN)).map(([range]) => range)).toEqual([
      "0:13-0:20",
    ]);
  });
});

describe("a statement that is no declaration's value and fails when the program is built", () => {
  it("is one error at the statement, and the declarations around it hold their values", (context) => {
    const texts = {
      [MAIN_URI]: `store before = 1\nrun "broken"\nstore after = 2\n${scene("{before} {after}")}`,
      "inmemory:///broken.luau": 'local a = 1\nerror("bad")\n',
    };
    const { program } = programCompiler(texts).compile();
    expect(errorsIn(program)).toEqual([["1:0-1:12", "This statement raised an error when it ran: bad"]]);
    expect(recorded(texts, context)).toEqual({ lines: ["1 2\n"], raised: ["1: bad"] });
  });
});

describe("an edit that breaks or repairs a declaration's value", () => {
  const TEXT = [
    "store before = 1",
    "store x = 2",
    "define shop {",
    "  size = 6",
    "  room = { width = 3 }",
    "}",
    "store after = 5",
    scene("{before} {x} {after} {shop.size} {shop.room.width}"),
  ].join("\n");

  const expectCold = (s: ReturnType<typeof programSession>) => {
    const cold = compileScript(s.text).program;
    expect(errorsIn(s.program)).toEqual(errorsIn(cold));
    expect(describeRoot(s.program.chunks!)).toEqual(describeRoot(cold.chunks!));
    expect(played(s.program)).toEqual(played(cold));
  };

  it("gives the program and the errors of a cold compile", () => {
    const s = programSession(TEXT);
    const edits: [string, string, string[], string][] = [
      ["store x = 2", "store x = 2 - nil", ["1:10-1:17"], "1 nil 5 6 3"],
      ["width = 3", "width = 3 - nil", ["1:10-1:17", "4:19-4:26"], "1 nil 5 6 nil"],
      ["store before", "\n\nstore before", ["3:10-3:17", "6:19-6:26"], "1 nil 5 6 nil"],
      ["store x = 2 - nil", "store x = 4", ["6:19-6:26"], "1 4 5 6 nil"],
      ["{before}", "Now {before}", ["6:19-6:26"], "Now 1 4 5 6 nil"],
      ["width = 3 - nil", "width = 8", [], "Now 1 4 5 6 8"],
    ];
    for (const [find, replace, ranges, shown] of edits) {
      s.edit(find, replace);
      expect(errorsIn(s.program).map(([range]) => range), replace).toEqual(ranges);
      expect(played(s.program), replace).toEqual([shown]);
      expectCold(s);
    }
  });

  it("gives a preview compile the errors of a cold one, and leaves the next compile right", () => {
    const s = programSession(TEXT);
    const preview = s.compiler.previewCompile({
      textDocument: { uri: MAIN_URI, version: 1 },
      contentChanges: [
        { range: { start: { line: 1, character: 11 }, end: { line: 1, character: 11 } }, text: " - nil" },
      ],
      root: { uri: MAIN_URI },
      startFrom: { file: MAIN_URI, line: 0 },
    }).program!;
    expect(errorsIn(preview).map(([range]) => range)).toEqual(["1:10-1:17"]);
    expect(played(preview)).toEqual(["1 nil 5 6 3"]);
    s.edit("{before}", "Now {before}");
    expect(errorsIn(s.program)).toEqual([]);
    expectCold(s);
  });
});
