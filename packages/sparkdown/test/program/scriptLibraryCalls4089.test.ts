import { describe, expect, test } from "vitest";
import { programListing } from "../programListing";
import {
  compileScript,
  errorsOf,
  programSession,
  recordedScript,
  storyRun,
  warningsOf,
  type RecordingContext,
} from "./programHarness";

const script = (lines: readonly string[]) => [...lines, ""].join("\n");

const play = (lines: readonly string[], context: RecordingContext, picks: readonly number[] = []) => {
  const { beats, errors } = storyRun(recordedScript(script(lines), context), picks);
  return { texts: beats.map((beat) => beat.text.trim()), errors };
};

const got = (...texts: string[]) => ({ texts, errors: [] });

type Row = [name: string, lines: string[], picks: number[], shown: string[]];

const shows = (rows: Row[]) =>
  test.for<Row>(rows)("%s", ([, lines, picks, shown], context) => {
    expect(errorsOf(compileScript(script(lines)).program)).toEqual([]);
    expect(play(lines, context, picks)).toEqual(got(...shown));
  });

const MATH = "local math = { abs = function() return 5 end, pi = 3 }";
const READ = "Got {math.abs(-1)} {math.pi} {-math.pi}.";
const OWN = "Got 5 3 -3.";
const LIBRARY = "Got 1 3.141592653589793 -3.141592653589793.";

const sceneChoosing = (first: string, last: string, then: string[], after: string[] = []) => [
  "scene start",
  "  choose",
  "    + [A]",
  `      ${first}`,
  "    + [B]",
  `      ${last}`,
  "  then",
  ...then.map((line) => `    ${line}`),
  "  end",
  ...after.map((line) => `  ${line}`),
  "end",
];

const enteringLate = (target: string, ...two: string[]) => [
  "scene start",
  "  choose",
  "    + [A]",
  `      -> ${target}`,
  "    + [B]",
  "      B.",
  "  end",
  "  -> two",
  "end",
  "scene two",
  `  ${MATH}`,
  ...two.map((line) => `  ${line}`),
  "end",
];

describe("a call through a library's name that a local takes on some paths", () => {
  const readings = [READ, "local f = function() return math.abs(-1) end", "Closure {f()}."];
  const inLast = sceneChoosing("A.", MATH, readings, ["After {math.abs(-1)}."]);
  const inFirst = sceneChoosing(MATH, "B.", readings, ["After {math.abs(-1)}."]);
  const inBlock = [
    "scene start",
    "  if true then",
    ...sceneChoosing("A.", MATH, [READ]).slice(1, -1).map((line) => `  ${line}`),
    "  end",
    "end",
  ];
  const afterLabel = [
    "scene start",
    "  choose",
    "    + [A]",
    "      -> skip",
    "    + [B]",
    "      B.",
    "  end",
    `  ${MATH}`,
    "  label skip",
    `  ${READ}`,
    "end",
  ];
  const inBranch = enteringLate("two.b", "-> b", "branch b", `  ${READ}`, "end");
  const afterThenLabel = enteringLate("two.late", "choose", "  + [C]", "    C.", "then", "  label late", `  ${READ}`, "end");
  const inLabeledChoice = enteringLate("two.late", "choose", "  + label late", "    [C]", `    ${READ}`, "end");

  shows([
    ["calls the library when the last choice declares the local and another is picked", inLast, [0], ["A.", LIBRARY, "Closure 1.", "After 1."]],
    ["calls the local when the last choice declares it and is picked", inLast, [1], [OWN, "Closure 5.", "After 5."]],
    ["calls the local when the first choice declares it and is picked", inFirst, [0], [OWN, "Closure 5.", "After 5."]],
    ["calls the library when the first choice declares the local and another is picked", inFirst, [1], ["B.", LIBRARY, "Closure 1.", "After 1."]],
    ["calls the library in a block's choices when another choice is picked", inBlock, [0], ["A.", LIBRARY]],
    ["calls the local in a block's choices when its choice is picked", inBlock, [1], [OWN]],
    ["calls the library after a jump over the local to a label", afterLabel, [0], [LIBRARY]],
    ["calls the local at the label the scene runs into", afterLabel, [1], ["B.", OWN]],
    ["calls the library in a branch another scene enters", inBranch, [0], [LIBRARY]],
    ["calls the scene's local in a branch the scene enters", inBranch, [1], ["B.", OWN]],
    ["calls the library in a labeled `then` another scene enters", afterThenLabel, [0], [LIBRARY]],
    ["calls the scene's local in the `then` its choice reaches", afterThenLabel, [1, 0], ["B.", "C.", OWN]],
    ["calls the library in a labeled choice another scene enters", inLabeledChoice, [0], [LIBRARY]],
    ["calls the scene's local in the choice the player picks", inLabeledChoice, [1, 0], ["B.", OWN]],
  ]);

  const bare = (first: string, last: string) => sceneChoosing(first, last, ["Got {tostring(1)}."]);
  const TOSTRING = 'local tostring = function() return "own" end';

  shows([
    ["calls a local of a builtin function's name the first choice declares", bare(TOSTRING, "B."), [0], ["Got own."]],
    ["calls the builtin function the first choice's local does not take", bare(TOSTRING, "B."), [1], ["B.", "Got 1."]],
    ["calls the builtin function the last choice's local does not take", bare("A.", TOSTRING), [0], ["A.", "Got 1."]],
  ]);

  test("calls nothing when the local's table has no such member", (context) => {
    const lines = sceneChoosing("local math = { pi = 3 }", "B.", ["Got {math.abs(-1)}."]);
    expect(play(lines, context, [0]).errors).toEqual([
      "1: attempt to call a nil value",
    ]);
  });

  const colon = sceneChoosing(
    "local math = { abs = function(self, n) return self.pi + n end, pi = 3 }",
    "B.",
    ["Got {math:abs(-1)}."],
  );

  shows([
    ["passes the local's table to a colon call", colon, [0], ["Got 2."]],
    ["calls the library with a colon when another choice is picked", colon, [1], ["B.", "Got 1."]],
  ]);
});

describe("a call through a library's name in the block that declares a local of the name", () => {
  shows([
    ["calls the local in an `if` and the library after it", ["scene start", "  if true then", `    ${MATH}`, `    ${READ}`, "  end", `  ${READ}`, "end"], [], [OWN, LIBRARY]],
    [
      "calls the local in a `match` arm and the library in what follows",
      ["scene start", "  & local n = 1", "  match n", "  | 1 =>", `    & ${MATH}`, `    ${READ}`, "    & local f = function() return math.abs(-1) end", "    Closure {f()}.", "  end", `  ${READ}`, "end"],
      [],
      [OWN, "Closure 5.", LIBRARY],
    ],
    ["calls the local in a `queue` arm", ["scene start", "  queue", `  | & ${MATH}`, `    ${READ}`, "  | Two.", "  end", "end"], [], [OWN]],
  ]);
});

const COUNT = '{ turns = function(t) return "T " .. type(t) end, visits = function(t) return "V " .. type(t) end, visited = function(t) return "D " .. type(t) end }';
const COUNTS = [
  "A {count.turns()}.",
  "B {count.turns(-> start)}.",
  "C {count.visits(-> start)}.",
  "D {count.visited(-> start)} {not count.visited(-> start)}.",
];
const OWN_COUNTS = ["A T nil.", "B T function.", "C V function.", "D D function false."];

describe("a `count` call with a divert target when the script has a `count` of its own", () => {
  const OVERWRITTEN = "Built-in global 'count' is overwritten here; consider using a local or changing the name";

  test.for<[string, string[], [number, string][]]>([
    ["a store", [`store count = ${COUNT}`, "scene start", ...COUNTS, "end"], [[0, OVERWRITTEN]]],
    ["a const", [`const count = ${COUNT}`, "scene start", ...COUNTS, "end"], [[0, OVERWRITTEN]]],
    ["an assigned global", ["scene start", `& count = ${COUNT}`, ...COUNTS, "end"], [[1, OVERWRITTEN]]],
    ["a local", ["scene start", `& local count = ${COUNT}`, ...COUNTS, "end"], []],
  ])("calls the script's functions (%s)", ([, lines, warnings], context) => {
    const { program } = compileScript(script(lines));
    expect(errorsOf(program)).toEqual([]);
    expect(warningsOf(program)).toEqual(warnings);
    expect(play(lines, context)).toEqual(got(...OWN_COUNTS));
  });

  const chosen = sceneChoosing(`& local count = ${COUNT}`, "B.", COUNTS);

  shows([
    ["calls the builtins until the assignment runs", ["scene start", "C {count.visits(-> start)} {count.visited(-> start)}.", `& count = ${COUNT}`, "C {count.visits(-> start)} {count.visited(-> start)}.", "end"], [], ["C 1 true.", "C V function D function."]],
    [
      "calls what the name held before an argument that replaces the library",
      [
        "function place()",
        `  count = ${COUNT}`,
        "  return -> start",
        "end",
        "scene start",
        "  C {count.visits(place())} {count.visits(-> start)}.",
        '  & count = { visits = function() return "first" end }',
        "  C {count.visits(place())} {count.visits(-> start)}.",
        "end",
      ],
      [],
      ["C 1 V function.", "C first V function."],
    ],
    ["calls the local a picked choice declares", chosen, [0], OWN_COUNTS],
    ["calls the builtins when another choice is picked", chosen, [1], ["B.", "A 1.", "B 1.", "C 1.", "D true false."]],
    [
      "gives the script's function what any function of the script receives",
      ["store seen = nil", "store count = { visits = function(t) return t == seen end }", "function keep(t)", "  seen = t", "end", "scene start", "  & keep(-> start)", "  Same {count.visits(-> start)}.", "end"],
      [],
      ["Same true."],
    ],
    [
      "passes the script's functions any arguments",
      ["store count = { visits = function(a, b) return a + b end, turns = function(a) return a end }", "scene start", '  Got {count.visits(1, 2)} {count.turns("x")}.', "end"],
      [],
      ["Got 3 x."],
    ],
    [
      "runs the script's `visited` written as a statement",
      ["store called = 0", "store count = { visited = function() called = called + 1 end }", "scene start", "  & count.visited(-> start)", "  Called {called}.", "end"],
      [],
      ["Called 1."],
    ],
  ]);

  test("calls nothing when the script's table has no such member", (context) => {
    expect(play(["store count = {}", "scene start", "Got {count.visits(-> start)}.", "end"], context).errors).toEqual([
      "1: attempt to call a nil value",
    ]);
  });

  test("reports arguments the builtin does not take only when the script has no `count`", () => {
    const calling = ["scene start", "Got {count.visits(1, 2)}.", "end"];
    expect(errorsOf(compileScript(script(calling)).program)).toEqual([
      [1, "`count.visits` takes the scene, branch or label to check, written with `->` before its name, as in `count.visits(-> my_scene)`."],
    ]);
    expect(errorsOf(compileScript(script([`store count = ${COUNT}`, ...calling])).program)).toEqual([]);
  });
});

const declarations: [kind: string, declare: (name: string, table: string, ...body: string[]) => string[]][] = [
  ["a store", (name, table, ...body) => [`store ${name} = ${table}`, "scene start", ...body, "end"]],
  ["a const", (name, table, ...body) => [`const ${name} = ${table}`, "scene start", ...body, "end"]],
  ["an assigned global", (name, table, ...body) => ["scene start", `& ${name} = ${table}`, ...body, "end"]],
  ["a local", (name, table, ...body) => ["scene start", `& local ${name} = ${table}`, ...body, "end"]],
];

describe("a colon call through a library's name whose argument replaces the library", () => {
  shows([
    [
      "calls the library's function, then the script's",
      [
        "function swap()",
        '  math = { floor = function() return "new" end }',
        "  return 1.5",
        "end",
        "scene start",
        "  Got {math:floor(swap())} {math:floor(1.5)}.",
        "end",
      ],
      [],
      ["Got 1 new."],
    ],
    [
      "calls the library's function where the argument leaves no table",
      ["function swap()", "  math = 42", "  return 1.5", "end", "scene start", "  Got {math:floor(swap())}.", "end"],
      [],
      ["Got 1."],
    ],
    ...[
      ["when another choice than the one that declares a local of the name is picked", 1, ["B.", "Got 1 new."]],
      ["unless the picked choice declares a local of the name", 0, ["Got local local."]],
    ].map(
      ([name, pick, shown]): Row => [
        `calls the library's function ${name}`,
        [
          "function swap()",
          '  math = { floor = function() return "new" end }',
          "  return 1.5",
          "end",
          ...sceneChoosing('& local math = { floor = function() return "local" end }', "B.", ["Got {math:floor(swap())} {math:floor(1.5)}."]),
        ],
        [pick as number],
        shown as string[],
      ],
    ),
    [
      "counts with the library's function",
      [
        "function place()",
        `  count = ${COUNT}`,
        "  return -> start",
        "end",
        "scene start",
        "  C {count:visits(place())}.",
        "end",
      ],
      [],
      ["C 1."],
    ],
  ]);

  test("tests what the name held on either side of the arguments", () => {
    const listed = (line: string) => programListing(compileScript(script(["scene start", "  & type = 1", "  & math = {}", line, "end"])).program.chunks!).join("|");
    expect(listed("  & local r = type(1)")).toContain("CallValue 1 callee-last");
    expect(listed("  & local r = math.floor(1)")).not.toContain("callee-last");
  });
});

describe("a colon call through a library's name when the script has a table of the name", () => {
  test.for(declarations)("passes the table as `self` (%s)", ([, declare], context) => {
    const own = 'function(self, t) return self.name .. " " .. type(t) end';
    const math = `{ name = "mine", abs = ${own} }`;
    const count = `{ name = "mine", turns = ${own}, visits = ${own}, visited = ${own} }`;
    expect(play(declare("math", math, "Got {math:abs(1)}."), context)).toEqual(got("Got mine number."));
    expect(
      play(
        declare("count", count, "Got {count:turns()} {count:turns(-> start)} {count:visits(-> start)} {count:visited(-> start)}."),
        context,
      ),
    ).toEqual(got("Got mine nil mine function mine function mine function."));
  });

  test.for(declarations)("calls nothing when the table has no such member (%s)", ([, declare], context) => {
    expect(play(declare("math", "{ pi = 3 }", "Got {math:abs(1)}."), context).errors).toEqual([
      "1: attempt to call missing method 'abs' of table",
    ]);
  });

  test.for(declarations)("calls a table's builtin method on it (%s)", ([, declare], context) => {
    expect(
      play(declare("table", "{ 3, 1, 2 }", "Got {#table:sort()} {#table:insert(9)} {table:concat('-')}."), context),
    ).toEqual(got("Got 3 4 3-1-2."));
  });

  shows([
    [
      "calls the library until the assignment runs",
      ["scene start", "Got {math:abs(-1)}.", "& math = { abs = function(self, n) return self.pi + n end, pi = 3 }", "Got {math:abs(-1)}.", "end"],
      [],
      ["Got 1.", "Got 2."],
    ],
    [
      "runs the script's method written as a statement",
      ["store called = 0", "store math = { max = 1, abs = function(self, n) called = called + n end }", "scene start", "  & math:abs(2)", "  & math:abs(3)", "  Called {called}.", "end"],
      [],
      ["Called 5."],
    ],
  ]);
});

describe("the code of a call whose target is certain while compiling", () => {
  const values = "& local r = { math.abs(-1), math.pi, tostring(1), count.turns(-> start), (count.visited(-> start)) }";
  const listingOf = (...lines: string[]) => {
    const { program } = compileScript(script(["scene start", ...lines, "end"]));
    expect(errorsOf(program)).toEqual([]);
    return programListing(program.chunks!);
  };

  test("is the builtin's alone when nothing of the script can take the name", () => {
    expect(listingOf(values)).toEqual([
      "Int 1",
      "Int -1",
      "Native math.abs/1 flags 1",
      "Int 2",
      "Num 3.141592653589793 float",
      "Int 3",
      "Int 1",
      "CallStd tostring/1",
      "Int 4",
      'Sym "start"',
      "CountOf flags 1",
      "Int 5",
      'Sym "start"',
      "CountOf flags 2",
      "Int 0",
      "Native >/2",
      "MakeTable 5 spread",
      "SetVar r flags 1",
      "Done",
    ]);
  });

  test("is the builtin's alone for a colon call nothing of the script can take", () => {
    expect(listingOf("& local r = { math:abs(-1), count:turns(), (count:visited(-> start)) }")).toEqual([
      "Int 1",
      "Int -1",
      "Native math.abs/1 flags 1",
      "Int 2",
      "CallStd count.turns/0",
      "Int 3",
      'Sym "start"',
      "CountOf flags 2",
      "Int 0",
      "Native >/2",
      "MakeTable 3 spread",
      "SetVar r flags 1",
      "Done",
    ]);
  });

  test("reads the local alone when every path binds it", () => {
    const local = "& local math = { pi = 3 }";
    const before = listingOf(local).length;
    expect(listingOf(local, "& local r = math.pi").slice(before - 1)).toEqual(["GetVar math.pi", "SetVar r flags 1", "Done"]);
  });
});

describe("an incremental compile", () => {
  const base = script(["scene start", "  Before.", `  ${MATH}`, "  & local other = 1", `  ${READ}`, "end"]);

  test("builds what a cold compile builds when a label comes and goes between the local and its calls", () => {
    const session = programSession(base);
    const listings = [
      programListing(session.root),
      programListing(session.edit("& local other = 1", "label here")),
      programListing(session.edit("label here", "& local other = 1")),
    ];
    const cold = [base, base.replace("& local other = 1", "label here"), base].map((text) =>
      programListing(compileScript(text).program.chunks!),
    );
    expect(listings).toEqual(cold);
    expect(cold[1]).not.toEqual(cold[0]);
  });
});
