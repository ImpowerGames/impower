import { describe, expect, test } from "vitest";
import { programListing } from "../programListing";
import { compileScript, programSession, recordedScript, storyRun, type RecordingContext } from "./programHarness";

const script = (lines: readonly string[]) => [...lines, ""].join("\n");
const indented = (lines: readonly string[], by = 2) => lines.map((line) => " ".repeat(by) + line);

const play = (lines: readonly string[], context: RecordingContext, picks: readonly number[] = []) => {
  const { beats, errors } = storyRun(recordedScript(script(lines), context), picks);
  return { texts: beats.map((beat) => beat.text.trim()), errors };
};

const MATH = 'local math = { abs = function() return "own" end, pi = 3 }';
const READ = "Got {math.abs(-1)} {math.pi == 3}.";
const OWN = "Got own true.";
const LIBRARY = "Got 1 false.";

const BLOCKS: [name: string, open: string[], close: string[]][] = [
  ["an `if`", ["if true then"], ["end"]],
  ["an `else`", ["if false then", "  No.", "else"], ["end"]],
  ["a `do`", ["do"], ["end"]],
  ["a `for`", ["for i = 1, 1 do"], ["end"]],
  ["a `while`", ["while passes < 1 do", "  & passes = passes + 1"], ["end"]],
  ["a `repeat`", ["repeat"], ["until true"]],
];

const inBlock = ([, open, close]: (typeof BLOCKS)[number], body: readonly string[]) => [
  "store passes = 0",
  "scene start",
  ...indented([...open, ...indented(body), ...close]),
  "end",
];

const jumpingOver = (...reading: string[]) => ["choose", "  + [A]", "    -> skip", "  + [B]", "    B.", "end", MATH, ...reading];

describe("a call through a library's name that a local of a block takes (I-1468)", () => {
  test.for(BLOCKS)("calls the local alone where every path binds it, in %s", (block, context) => {
    const lines = inBlock(block, [MATH, READ]);
    expect(play(lines, context)).toEqual({ texts: [OWN], errors: [] });
  });

  test.for(BLOCKS)("raises an error where the local holds nil, as in a scene, in %s", (block, context) => {
    const { texts, errors } = play(inBlock(block, ["local math = nil", "Got {math.abs(-1)}."]), context);
    expect(texts).toEqual(["Got"]);
    expect(errors).toEqual([expect.stringContaining("attempt to index nil with 'abs'")]);
  });

  test.for(BLOCKS)("calls the library after a jump over the local to a label, in %s", (block, context) => {
    expect(play(inBlock(block, jumpingOver("label skip", READ)), context, [0])).toEqual({ texts: [LIBRARY], errors: [] });
  });

  test.for(BLOCKS)("calls the local at the label the block runs into, in %s", (block, context) => {
    expect(play(inBlock(block, jumpingOver("label skip", READ)), context, [1])).toEqual({ texts: ["B.", OWN], errors: [] });
  });

  test("calls the library after a jump to a label in a block below the local", (context) => {
    const body = jumpingOver("if true then", "  label skip", "end", READ);
    expect(play(["scene start", ...indented(body), "end"], context, [0])).toEqual({ texts: [LIBRARY], errors: [] });
  });
});

describe("an incremental compile of a library call in a block (I-1468)", () => {
  const lines = ["scene start", "  if true then", "    Before.", `    ${MATH}`, "    Between.", "    do", `      ${READ}`, "    end", `    & local f = function() return math.abs(-1) end`, "  end", `  ${READ}`, "end"];

  const EDITS: [name: string, find: string, insert: string][] = [
    ["a label that comes", "    Between.\n", "    label here\n"],
    ["the local that goes", `    ${MATH}\n`, ""],
    ["the local that moves below the call", `    ${MATH}\n    Between.\n    do\n      ${READ}\n    end\n`, `    Between.\n    do\n      ${READ}\n    end\n    ${MATH}\n`],
    ["the block that ends above the call", "    Between.\n    do\n", "  end\n  do\n    do\n"],
    ["the block that opens around the local", `    ${MATH}\n`, `    do\n    ${MATH}\n    end\n`],
  ];

  test.for(EDITS)("builds what a cold compile builds after %s and back", ([, find, insert]) => {
    const text = script(lines);
    const cold = (source: string) => programListing(compileScript(source).program.chunks!);
    const session = programSession(text);
    const edited = programListing(session.edit(find, insert));
    expect(edited).toEqual(cold(text.replace(find, insert)));
    expect(edited).not.toEqual(cold(text));
    const [from, before, after] = insert ? [insert, insert, find] : ["    Between.\n", "    Between.\n", `${find}    Between.\n`];
    expect(session.text).toContain(from);
    expect(programListing(session.edit(before, after))).toEqual(cold(text));
  });

  const FLOWS: [name: string, open: string[], close: string[]][] = [
    ["a scene", ["scene start"], ["end"]],
    ["a branch", ["scene start", "  -> later", "  branch later"], ["  end", "end"]],
  ];
  const far = (name: string) => Array.from({ length: 6 }, (_, line) => `    ${name} ${line}.`);
  const DISTANT: [name: string, find: string, replacement: string][] = [
    ["a label", "    Mark.\n", "    label here\n"],
    ["a label in a block", "      Deep.\n", "      label here\n"],
    ["another local", `    ${MATH}\n`, "    local other = 1\n"],
  ];
  const DISTANT_EDITS = FLOWS.flatMap(([flow, open, close]) =>
    DISTANT.map(([edit, find, replacement]) => ({ flow, open, close, edit, find, replacement })),
  );

  test.for(DISTANT_EDITS)(
    "lowers a call again when $edit comes and goes many lines above it, in $flow",
    ({ open, close, find, replacement }) => {
      const text = script([...open, `    ${MATH}`, ...far("Above"), "    Mark.", "    do", "      Deep.", "    end", ...far("Below"), `    ${READ}`, ...close]);
      const cold = [text.replace(find, replacement), text].map((source) => programListing(compileScript(source).program.chunks!));
      const session = programSession(text);
      const edited = [programListing(session.edit(find, replacement)), programListing(session.edit(replacement, find))];
      expect(edited).toEqual(cold);
      expect(cold[0]).not.toEqual(cold[1]);
    },
  );
});
