import { describe, expect, test } from "vitest";
import { programListing } from "../programListing";
import { compileScript, programSession, recordedScript, storyRun, type RecordingContext } from "./programHarness";

const script = (lines: readonly string[]) => [...lines, ""].join("\n");
const indented = (lines: readonly string[], by = 2) => lines.map((line) => " ".repeat(by) + line);

const JUMP = 0;
const RUN = 1;
const MATH = "local math = { abs = function() return 5 end }";
const READ = "Got {math.abs(-1)}.";
const CHOICES = ["choose", "  + [Jump]", "    -> skip", "  + [Run]", "    Run.", "end"];

const PLACES: [name: string, build: (lines: string[]) => string[]][] = [
  ["an `if`", (lines) => ["if true then", ...indented(lines), "end"]],
  ["a scene", (lines) => lines],
  ["a choice", (lines) => ["choose", "  + [Only]", ...indented(lines, 4), "end"]],
];

const twice = (...lines: string[]) => ["while n < 2 do", "  & n = n + 1", ...indented(lines), "end"];

interface Loop {
  name: string;
  lines: string[];
  jumped: string[];
  ran: string[];
}

const BELOW: Loop[] = [
  {
    name: "a label on a line",
    lines: twice(READ, "label skip", "Tail."),
    jumped: ["Tail.", "Got 1.", "Tail.", "Got 1.", "Tail."],
    ran: ["Got 5.", "Tail.", "Got 5.", "Tail."],
  },
  {
    name: "a label on a choice",
    lines: twice(READ, "choose", "  + label skip", "    [Labeled]", "    Tail.", "end"),
    jumped: ["Tail.", "Got 1.", "Tail.", "Got 1.", "Tail."],
    ran: ["Got 5.", "Tail.", "Got 5.", "Tail."],
  },
  {
    name: "a label on a `then`",
    lines: twice(READ, "choose", "  + [Plain]", "    Plain.", "then", "  label skip", "  Tail.", "end"),
    jumped: ["Tail.", "Got 1.", "Plain.", "Tail.", "Got 1.", "Plain.", "Tail."],
    ran: ["Got 5.", "Plain.", "Tail.", "Got 5.", "Plain.", "Tail."],
  },
  {
    name: "a label in a nested block",
    lines: twice(READ, "do", "  label skip", "  Tail.", "end"),
    jumped: ["Tail.", "Got 1.", "Tail.", "Got 1.", "Tail."],
    ran: ["Got 5.", "Tail.", "Got 5.", "Tail."],
  },
  {
    name: "an outer label, from an inner loop",
    lines: twice("for i = 1, 1 do", `  ${READ}`, "end", "label skip", "Tail."),
    jumped: ["Tail.", "Got 1.", "Tail.", "Got 1.", "Tail."],
    ran: ["Got 5.", "Tail.", "Got 5.", "Tail."],
  },
  {
    name: "a label, from a closure",
    lines: twice("& f = function() return math.abs(-1) end", "Got {f()}.", "label skip", "Tail."),
    jumped: ["Tail.", "Got 1.", "Tail.", "Got 1.", "Tail."],
    ran: ["Got 5.", "Tail.", "Got 5.", "Tail."],
  },
  {
    name: "a label, from the head of the `while`",
    lines: ["while math.abs(n) < 2 do", "  & n = n + 1", "  label skip", "  Tail.", "end"],
    jumped: ["Tail.", "Tail.", "Tail."],
    ran: [],
  },
  {
    name: "an outer label, from an inner `until`",
    lines: twice("repeat", "  & passes = passes + 1", "  Pass.", "until math.abs(passes) > 1", "label skip", "Tail."),
    jumped: ["Tail.", "Pass.", "Pass.", "Tail.", "Pass.", "Tail."],
    ran: ["Pass.", "Tail.", "Pass.", "Tail."],
  },
];

const sceneOf = (place: (lines: string[]) => string[], lines: string[]) => [
  "store n = 0",
  "store passes = 0",
  "store f = nil",
  "scene start",
  ...indented([...CHOICES, ...place(lines)]),
  "end",
];

const play = (lines: readonly string[], context: RecordingContext, pick: number) => {
  const { beats, errors } = storyRun(recordedScript(script(lines), context), [pick, 0, 0, 0]);
  return { texts: beats.map((beat) => beat.text.trim()), errors };
};

const NIL_CALL = expect.stringContaining("attempt to index nil with 'abs'");

describe.each(PLACES)("a call through a library's name above a label of its loop, with the local in %s (I-1468)", (_name, place) => {
  test.for(BELOW)("calls the library on the pass after a jump to $name", ({ lines, jumped }, context) => {
    expect(play(sceneOf(place, [MATH, ...lines]), context, JUMP)).toEqual({ texts: jumped, errors: [] });
  });

  test.for(BELOW)("calls the local on a run into $name", ({ lines, ran }, context) => {
    expect(play(sceneOf(place, [MATH, ...lines]), context, RUN)).toEqual({ texts: ["Run.", ...ran], errors: [] });
  });

  test.for([
    ["below the loop", [...twice(READ), "label skip", "Tail."]],
    ["below a line in no loop", [READ, "label skip", "Tail."]],
    ["in a loop below the line", [READ, ...twice("label skip", "Tail.")]],
  ] as [string, string[]][])("calls the local alone with a label %s, so one that holds nil raises an error", ([, lines], context) => {
    const { texts, errors } = play(sceneOf(place, ["local math = nil", ...lines]), context, RUN);
    expect({ texts, errors }).toEqual({ texts: ["Run.", "Got"], errors: [NIL_CALL] });
  });

  test("calls the local alone where the loop declares it on every pass above the label", (context) => {
    const { texts, errors } = play(sceneOf(place, twice("local math = nil", READ, "label skip", "Tail.")), context, RUN);
    expect({ texts, errors }).toEqual({ texts: ["Run.", "Got"], errors: [NIL_CALL] });
  });
});

describe("an incremental compile of a call above the line that is edited (I-1468)", () => {
  const far = (name: string) => Array.from({ length: 6 }, (_, line) => `${name} ${line}.`);
  const counted = (open: string) => [
    open,
    "  & n = n + 1",
    ...indented([...far("Above"), READ, ...far("Between"), "do", "  Deep.", "end", "Mark.", ...far("Below")]),
    "end",
  ];
  const withLabel = (lines: string[]) => lines.map((line) => line.replace("Mark.", "label here"));

  const FLOWS: [name: string, build: (lines: string[]) => string[]][] = [
    ["a scene", (lines) => ["scene start", ...indented(lines), "end"]],
    ["a branch", (lines) => ["scene start", "  -> later", "  branch later", ...indented(lines, 4), "  end", "end"]],
    ["an `if`", (lines) => ["scene start", "  if true then", ...indented(lines, 4), "  end", "end"]],
  ];

  const WHILE = "while n < 2 do";
  const bare = ["Open.", ...indented(["Count.", ...far("Above"), READ, ...far("Between"), "label here", ...far("Below")]), "Close."];
  const EDITS: { edit: string; lines: string[]; changes: [string, string][] }[] = [
    { edit: "a label below it", lines: counted(WHILE), changes: [["Mark.\n", "label here\n"]] },
    { edit: "a label in a block below it", lines: counted(WHILE), changes: [["Deep.\n", "label here\n"]] },
    { edit: "a loop in place of the `if` around it", lines: withLabel(counted("if n < 2 then")), changes: [["if n < 2 then\n", `${WHILE}\n`]] },
    { edit: "a `while` around existing lines", lines: bare, changes: [["Open.\n", `${WHILE}\n`], ["Count.\n", "& n = n + 1\n"], ["Close.\n", "end\n"]] },
    { edit: "a `for` around existing lines", lines: bare, changes: [["Open.\n", "for i = 1, 2 do\n"], ["Close.\n", "end\n"]] },
    { edit: "a `repeat` around existing lines", lines: bare, changes: [["Open.\n", "repeat\n"], ["Close.\n", "until true\n"]] },
  ];

  const reachesLibrary = (listing: readonly string[]) => listing.includes("GetVar math.abs");

  test.for(FLOWS.flatMap(([flow, build]) => EDITS.map((edit) => ({ flow, build, ...edit }))))(
    "lowers the call again when $edit comes and goes, in $flow",
    ({ build, lines, changes }) => {
      const text = script(["store n = 0", ...build([MATH, ...far("First"), ...lines])]);
      const changed = changes.reduce((source, [find, replacement]) => source.replace(find, replacement), text);
      const cold = (source: string) => programListing(compileScript(source).program.chunks!);
      const session = programSession(text);
      expect(reachesLibrary(programListing(session.root))).toBe(false);

      const made = programListing(changes.map(([find, replacement]) => session.edit(find, replacement)).at(-1)!);
      expect(session.text).toBe(changed);
      expect(made).toEqual(cold(changed));
      expect(reachesLibrary(made)).toBe(true);

      const undone = programListing(changes.toReversed().map(([find, replacement]) => session.edit(replacement, find)).at(-1)!);
      expect(session.text).toBe(text);
      expect(undone).toEqual(cold(text));
      expect(reachesLibrary(undone)).toBe(false);
    },
  );
});
