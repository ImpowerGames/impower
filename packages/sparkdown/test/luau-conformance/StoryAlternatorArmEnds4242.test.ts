import { beforeAll, describe, expect, test } from "vitest";
import { makeRuntimeStoryFromSource, runToEnd } from "../runtime/runtimeRecordingHarness";
import { inLuau, playPicking, textOf } from "./flowBodies";
import { loadOfficialLuauVm, type LuauVm } from "./officialLuauVm";

const indented = (lines: readonly string[], by = 2) => lines.map((line) => " ".repeat(by) + line);

interface Read {
  name: string;
  top?: string[];
  luauTop?: string[];
  above?: string[];
  declared: string;
  below?: string[];
  shown: string;
}

const own = (name: string, value: string) => `local ${name} = function() return "${value}" end`;

const READS: Read[] = [
  { name: "a plain read, where a store has the name", top: ["store a = 5"], luauTop: ["a = 5"], declared: "local a = 1", shown: "a" },
  { name: "a closure, where a store has the name", top: ["store b = 5"], luauTop: ["b = 5"], declared: "local b = 1", below: ["f = function() return b end"], shown: "f()" },
  {
    name: "an assignment, which writes the store",
    top: ["store c = 5", "function readC()", "  return c", "end"],
    luauTop: ["c = 5", "function readC()", "  return c", "end"],
    declared: "local c = 1",
    below: ["c = 9"],
    shown: "readC()",
  },
  { name: "a plain read, below a local of the name", above: ["local d = 3"], declared: "local d = 1", shown: "d" },
  { name: "a closure, below a local of the name", above: ["local e = 3"], declared: "local e = 1", below: ["f = function() return e end"], shown: "f()" },
  { name: "a direct call of a top-level function", top: ["function g()", '  return "global"', "end"], declared: own("g", "own"), shown: "g()" },
  {
    name: "a closure that calls a top-level function",
    top: ["function h()", '  return "global"', "end"],
    declared: own("h", "own"),
    below: ["f = function() return h() end"],
    shown: "f()",
  },
  { name: "a direct call of a library", declared: 'local math = { abs = function() return "own" end, pi = 7 }', shown: "math.abs(-3)" },
  { name: "a library's constant", declared: "local math = { pi = 7 }", shown: "math.pi > 3 and math.pi < 4" },
  { name: "a direct call of a builtin", declared: own("type", "own"), shown: "type(1)" },
  { name: "a plain read, where nothing else has the name", declared: "local i = 1", shown: "i" },
  { name: "a closure, where nothing else has the name", declared: "local j = 1", below: ["f = function() return j end"], shown: "f()" },
  { name: "a local function's name", declared: 'local function k() return "own" end', shown: "k" },
];

type Alternator = [kind: string, lines: (declared: string) => string[]];

const ALTERNATORS: Alternator[] = [
  ...["queue", "cycle", "chain", "shuffle", "shuffle chain"].map((kind): Alternator => [
    `a \`${kind}\``,
    (declared) => [kind, `| ${declared}`, "  In.", "end"],
  ]),
  ["a `match`", (declared) => ["match 1", `| 1 => ${declared}`, "  In.", "| other => Other.", "end"]],
  ["a `plural`", (declared) => ["plural 1", `| one => ${declared}`, "  In.", "| Other.", "end"]],
  ["an arm written below its `|`", (declared) => ["cycle", "|", `  ${declared}`, "  In.", "| Other.", "end"]],
  ["an arm whose local is on an `&` line", (declared) => ["cycle", "| In.", `  & ${declared}`, "| Other.", "end"]],
];

type Place = [name: string, story: (lines: string[]) => string[], luau: (lines: string[]) => string[], lead: string[]];

const block = (name: string, open: string, close: string): Place => {
  const around = (lines: string[]) => [open, ...indented(lines), close];
  return [name, around, around, []];
};

const PLACES: Place[] = [
  ["a scene", (lines) => lines, (lines) => lines, []],
  ["a branch", (lines) => ["-> below", "branch below", ...indented(lines), "end"], (lines) => ["do", ...indented(lines), "end"], []],
  block("an `if`", "if true then", "end"),
  block("a `do` block", "do", "end"),
  block("a `for`", "for n = 1, 1 do", "end"),
  block("a `repeat`", "repeat", "until true"),
  ["a choice", (lines) => ["choose", "  + One", ...indented(lines, 4), "  + Two", "end"], (lines) => ["do", ...indented(lines), "end"], ["One"]],
  [
    "another alternator's arm",
    (lines) => ["cycle", "| Lead.", ...indented(lines), "| Second.", "end"],
    (lines) => ["do", ...indented(lines), "end"],
    ["Lead."],
  ],
];

const storyOf = (reads: readonly Read[], [, alternator]: Alternator, [, around]: Place) => [
  "store f = nil",
  ...reads.flatMap(({ top = [] }) => top),
  "scene start",
  ...indented(
    around(
      reads.flatMap(({ above = [], declared, below = [], shown }, i) => [
        ...above.map((line) => `& ${line}`),
        ...alternator(declared),
        ...below.map((line) => `& ${line}`),
        `R${i} {tostring(${shown})}.`,
      ]),
    ),
  ),
  "end",
];

const luauOf = (reads: readonly Read[], [, , around]: Place) => [
  ...reads.flatMap(({ top = [], luauTop = top }) => luauTop),
  "local function start()",
  ...indented(
    around(
      reads.flatMap(({ above = [], declared, below = [], shown }, i) => [
        ...above,
        "do",
        `  ${declared}`,
        '  print("In.")',
        "end",
        ...below,
        `print("R${i} " .. tostring(${shown}) .. ".")`,
      ]),
    ),
  ),
  "end",
  "start()",
];

const named = (texts: readonly string[], reads: readonly Read[]) =>
  texts.map((text) => text.replace(/^R(\d+)/, (_, i) => `${reads[Number(i)]!.name}:`));

describe("a local declared in a story alternator's arm ends with the arm, as Luau's does with its block (I-4242)", () => {
  let luau: LuauVm;
  beforeAll(async () => {
    luau = await loadOfficialLuauVm();
  }, 60_000);

  const sites = ALTERNATORS.flatMap((alternator) => PLACES.map((place) => [`${alternator[0]}, in ${place[0]}`, alternator, place] as const));

  test.for(sites)("below %s", { timeout: 60_000 }, ([, alternator, place], context) => {
    const { texts, errors } = playPicking(storyOf(READS, alternator, place), [0], context);
    const expected = [...place[3], ...inLuau(luau, luauOf(READS, place)).texts];
    expect({ texts: named(texts, READS), errors }).toEqual({ texts: named(expected, READS), errors: [] });
  });

  const loopAround = (alternator: string[], assign: string, condition: string) => [
    "repeat",
    ...indented([`${assign}passes = passes + 1`, ...alternator]),
    `until ${condition}`,
  ];
  const CONDITION = "(function() return z ~= nil end)() or passes >= 3";

  test.for(ALTERNATORS.filter(([kind]) => kind !== "a `queue`"))("in the condition of a `repeat` around %s", ([, alternator], context) => {
    const { texts, errors } = playPicking(
      ["store passes = 0", "scene start", ...indented([...loopAround(alternator("local z = 1"), "& ", CONDITION), "Done after {passes}."]), "end"],
      [],
      context,
    );
    const expected = inLuau(luau, ["passes = 0", ...loopAround(["do", "  local z = 1", "end"], "", CONDITION), 'print("Done after " .. passes .. ".")']);
    expect({ texts: texts.slice(-1), errors }).toEqual(expected);
  });
});

describe("a local of a story alternator's arm holds through the arm (I-4242)", () => {
  const TOP = ["store a = 5", "store passes = 0", "store f = nil"];
  const scene = (body: string[], below: string[] = []) => [...TOP, "scene start", "  & local b = 7", ...indented(body), "end", ...below];
  const arm = (...body: string[]) => ["match 1", "| 1 =>", "  & local a = 1", ...indented(body), "| other => Other.", "end"];
  const AFTER = "After {tostring(a)} {tostring(b)}.";

  const BODIES: [name: string, story: string[], expected: string[]][] = [
    ["a line after a line", scene([...arm("One {a}.", "Two {a}."), AFTER]), ["One 1.", "Two 1.", "After 5 7."]],
    [
      "a jump to a label of the arm",
      scene([...arm("label again", "& passes = passes + 1", "Pass {passes} {tostring(a)}.", "if passes < 3 then", "  -> again", "end"), AFTER]),
      ["Pass 1 1.", "Pass 2 1.", "Pass 3 1.", "After 5 7."],
    ],
    [
      "a menu",
      scene([...arm("choose", "  + One", "    Picked {a} {b}.", "then", "  Then {a}.", "end", "In {a}."), AFTER]),
      ["One", "Picked 1 7.", "Then 1.", "In 1.", "After 5 7."],
    ],
    ["a tunnel", scene([...arm("-> aside ->", "Back {a}."), AFTER], ["scene aside", "  Aside {a}.", "  ->->", "end"]), ["Aside 5.", "Back 1.", "After 5 7."]],
    ["a divert out of the arm", scene([...arm("One {a}.", "-> below"), "Skipped.", "label below", AFTER]), ["One 1.", "After 5 7."]],
    ["a divert to a branch", scene([...arm("One {a}.", "-> below"), "Skipped.", "branch below", `  ${AFTER}`, "end"]), ["One 1.", "After 5 7."]],
    ["a closure the arm leaves", scene([...arm("& f = function() a = a + 1 return a end", "In {f()} {a}."), "Kept {f()}.", AFTER]), ["In 2 2.", "Kept 3.", "After 5 7."]],
    ["an arm in the arm", scene([...arm(...arm("Inner {a}.", "& a = 2"), "Outer {a}."), AFTER]), ["Inner 1.", "Outer 1.", "After 5 7."]],
    [
      "a loop in the arm that is left",
      scene([...arm("for i = 1, 3 do", "  & local a = i + 10", "  Pass {a}.", "  break", "end", "In {a}."), AFTER]),
      ["Pass 11.", "In 1.", "After 5 7."],
    ],
    [
      "a local a choice in the arm declares",
      scene(["match 1", "| 1 =>", "  choose", "    + One", "      & local a = 1", "      Picked {a}.", "  end", "  In {a}.", "| other => Other.", "end", AFTER]),
      ["One", "Picked 1.", "In 1.", "After 5 7."],
    ],
  ];

  const menu = (...held: string[]) => scene(["choose", ...indented(held), "  + Last {tostring(a)}", "    Last {tostring(a)}.", "end", AFTER]);
  const PICKED = ["+ Held {a} {b}", "  Picked {a} {b}."];

  const OPTIONS: [name: string, story: string[], picks: number[], expected: string[]][] = [
    ["its text and body", menu(...arm(...PICKED)), [0], ["Held 1 7", "Picked 1 7.", "After 5 7."]],
    ["a later option of the arm", menu(...arm(...PICKED, "+ More {a}", "  Took {a}.")), [1], ["More 1", "Took 1.", "After 5 7."]],
    ["the option after the alternator", menu(...arm(...PICKED)), [1], ["Last 5", "Last 5.", "After 5 7."]],
    [
      "an option of a second arm",
      menu("match 2", "| 1 =>", "  & local a = 8", "  + Never {a}", "| 2 =>", "  & local a = 1", ...indented(PICKED), "end"),
      [0],
      ["Held 1 7", "Picked 1 7.", "After 5 7."],
    ],
    [
      "a label in the option's body",
      menu(...arm("+ Held", "  label again", "  & passes = passes + 1", "  Pass {passes} {a}.", "  if passes < 3 then", "    -> again", "  end")),
      [0],
      ["Held", "Pass 1 1.", "Pass 2 1.", "Pass 3 1.", "After 5 7."],
    ],
    ["a local the option's body declares", menu("match 1", "| 1 =>", "  + Held", "    & local a = 1", "    Picked {a}.", "| other => Other.", "end"), [0], ["Held", "Picked 1.", "After 5 7."]],
  ];

  test.for(OPTIONS)("in an option of the arm: %s", ([, story, picks, expected], context) => {
    expect(playPicking(story, picks, context)).toEqual({ texts: expected, errors: [] });
  });

  test.for(BODIES)("through %s", ([, story, expected], context) => {
    expect(playPicking(story, [0], context)).toEqual({ texts: expected, errors: [] });
  });

  test("through a save made in the arm and loaded", (context) => {
    const text = textOf(scene([...arm("One {a} {b}.", "Two {a} {b}."), AFTER]));
    const { story } = makeRuntimeStoryFromSource(text, context);
    expect(story.Continue()).toBe("One 1 7.\n");
    const other = makeRuntimeStoryFromSource(text, context).story;
    const save = other.store("in-the-arm", story.state.ToJson());
    expect(other.perform({ op: "loadSave", save })).toMatchObject({ ok: true, report: { exact: true } });
    expect(runToEnd(other)).toBe("Two 1 7.\nAfter 5 7.\n");
  });
});
