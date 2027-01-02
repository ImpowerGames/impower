import { afterEach, describe, expect, it } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import { shuffleDraws } from "../../src/ts-vm/evaluation";
import { BinaryProgramReader } from "../../src/program/BinaryProgramReader";
import {
  CHOICE_ONCE,
  DONE_HOLD,
  Op,
  OP_NAMES,
  SET_DECLARE,
} from "../../src/program/ProgramInstructions";
import type { ProgramRoot, SequenceRow } from "../../src/program/ProgramRoot";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import type { CorpusStory } from "../corpus/CorpusStory";
import { SymbolKind, isAnonymousSymbol } from "../../src/program/ProgramSymbols";
import {
  BLOCK_CHOICE,
  BLOCK_THEN,
  B_SEQUENCE,
  blockCount,
  blockField,
  blockFlags,
  chunkId,
  codeWords,
  type ProgramChunk,
} from "../../src/program/ProgramChunk";
import {
  compileScript,
  MAIN_URI,
  programCompiler,
  recordedScript,
  rootChunks,
  storyRun,
  type RecordingContext,
} from "./programHarness";

const injectDraws = () => {
  let s = 0x697;
  shuffleDraws.next = () => (s = (s * 1103515245 + 12345) & 0x7fffffff);
};

afterEach(() => {
  shuffleDraws.next = null;
});

const silence = <T>(run: () => T): T => {
  const { warn, error } = console;
  console.warn = console.error = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
    console.error = error;
  }
};

const programRun = (context: RecordingContext, text: string, picks: number[] = [], from?: string) =>
  silence(() => {
    const { program } = compileScript(text);
    expect(program.chunks).toBeDefined();
    injectDraws();
    const run = storyRun(recordedScript(text, context), picks, { from });
    return { run, root: program.chunks! };
  });

const runsOf = (context: RecordingContext, text: string, pickLists: number[][], from?: string) =>
  pickLists.map((picks) => programRun(context, text, picks, from));

const texts = (run: { beats: { text: string }[] }) =>
  run.beats.map((beat) => beat.text.trim());

const menuTexts = (run: { menus: { choices: { text: string }[] }[] }) =>
  run.menus.map((menu) => menu.choices.map((choice) => choice.text));

function posAt(text: string, offset: number) {
  let line = 0;
  let lineStart = 0;
  for (let i = 0; i < offset; i++) {
    if (text[i] === "\n") {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, character: offset - lineStart };
}

const session = (text: string) => {
  const c = programCompiler({ [MAIN_URI]: text });
  let current = text;
  let version = 1;
  const first = silence(() => c.compile().program);
  expect(first.chunks).toBeDefined();
  return {
    compiler: c.compiler,
    first,
    edit(before: string, after: string) {
      const at = current.indexOf(before);
      expect(at, before).toBeGreaterThanOrEqual(0);
      version += 1;
      c.compiler.updateDocument({
        textDocument: { uri: MAIN_URI, version },
        contentChanges: [
          {
            range: { start: posAt(current, at), end: posAt(current, at + before.length) },
            text: after,
          },
        ],
      });
      current = current.slice(0, at) + after + current.slice(at + before.length);
      const program = silence(() => c.compile().program);
      expect(program.chunks).toBeDefined();
      return program.chunks!;
    },
    get emitted() {
      return c.compiler.chunkStore!.emittedLastBuild;
    },
    get text() {
      return current;
    },
  };
};

const chooseChunks = (root: ProgramRoot): ProgramChunk[] => {
  const reader = new BinaryProgramReader(root);
  return rootChunks(root).filter((chunk) =>
    [...reader.instructions(chunk)].some((i) => i.op === Op.Choice),
  );
};

const instructionsOf = (chunk: ProgramChunk) => {
  const out = [];
  for (let offset = 0; offset < codeWords(chunk); offset += 2) {
    out.push(BinaryProgramReader.instructionAt(chunk, offset));
  }
  return out;
};

const choicesOf = (chunk: ProgramChunk) =>
  instructionsOf(chunk)
    .filter((i) => i.op === Op.Choice)
    .map((i) => {
      const entry = BinaryProgramReader.instructionAt(chunk, i.offset + 2 + i.arg);
      expect(OP_NAMES[entry.op]).toBe("Visit");
      return { offset: i.offset, flags: i.flags, symbol: entry.arg };
    });

const bodyOf = (root: ProgramRoot, chunk: ProgramChunk, k: number): SequenceRow =>
  root.body(chunk, k)!;

describe("choose blocks on the program engine", () => {
  it("raises a block's choices and takes each one", (context) => {
    const text = [
      "scene start",
      "  The door is shut.",
      "  choose",
      "    if true then",
      "      + [Open the door]",
      "        The door swings open.",
      "    end",
      "    * Knock",
      "      Nobody answers.",
      "  then", "    label hallway",
      "    You step back.",
      "  end",
      "  After.",
      "end",
      "",
    ].join("\n");
    const [first, second] = runsOf(context, text, [[0], [1]]);
    expect(menuTexts(first!.run)).toEqual([["Open the door", "Knock"]]);
    expect(texts(first!.run)).toEqual([
      "The door is shut.",
      "The door swings open.",
      "You step back.",
      "After.",
    ]);
    expect(texts(second!.run)).toEqual([
      "The door is shut.",
      "Knock",
      "Nobody answers.",
      "You step back.",
      "After.",
    ]);
  });

  it("runs nested blocks, whose inner choices continue after their own block", (context) => {
    const text = [
      "scene start",
      "  choose",
      "    * Outer one",
      "      Inside one.",
      "      choose",
      "        * Inner A",
      "          Took inner A.",
      "        * Inner B",
      "      then",
      "        Inner then.",
      "      end",
      "      Back in outer one.",
      "    * Outer two",
      "  then",
      "    Outer then.",
      "  end",
      "  done",
      "end",
      "",
    ].join("\n");
    const [a, b, c] = runsOf(context, text, [[0, 0], [0, 1], [1]]);
    expect(texts(a!.run)).toEqual([
      "Outer one",
      "Inside one.",
      "Inner A",
      "Took inner A.",
      "Inner then.",
      "Back in outer one.",
      "Outer then.",
    ]);
    expect(menuTexts(b!.run)).toEqual([["Outer one", "Outer two"], ["Inner A", "Inner B"]]);
    expect(texts(c!.run)).toEqual(["Outer two", "Outer then."]);
  });

  it("hides a choice inside an `if` that is false, and offers one inside an `if` that is true", (context) => {
    const text = [
      "store has_key = false",
      "store coins = 2",
      "scene start",
      "  choose",
      "    if has_key then",
      "      * Unlock",
      "        Unlocked.",
      "    end",
      "    if coins > 1 then",
      "      * Pay",
      "        Paid.",
      "    end",
      "    if coins > 5 then",
      "      * Bribe",
      "    end",
      "    if coins > 0 then",
      "      * [Beg] for more",
      "        Begged.",
      "    end",
      "  end",
      "  After.",
      "end",
      "",
    ].join("\n");
    const [pay, beg] = runsOf(context, text, [[0], [1]]);
    expect(menuTexts(pay!.run)).toEqual([["Pay", "Beg"]]);
    expect(texts(pay!.run)).toEqual(["Pay", "Paid.", "After."]);
    expect(texts(beg!.run)).toEqual(["for more", "Begged.", "After."]);
  });

  it("hides a once-only choice taken before, and offers a sticky one again", (context) => {
    const text = [
      "scene start",
      "  label top",
      "  choose",
      "    * Once",
      "      Took once.",
      "    + Sticky",
      "      Took sticky.",
      "    * Leave",
      "      -> out",
      "  end",
      "  -> top",
      "end",
      "scene out",
      "  Out.",
      "end",
      "",
    ].join("\n");
    const [run] = runsOf(context, text, [[0, 0, 0, 0]]);
    expect(menuTexts(run!.run).slice(0, 5)).toEqual([
      ["Once", "Sticky", "Leave"],
      ["Sticky", "Leave"],
      ["Sticky", "Leave"],
      ["Sticky", "Leave"],
      ["Sticky", "Leave"],
    ]);
    const [leave, again, away] = runsOf(context, text, [[0, 1], [1, 1, 1, 0, 1], [2]]);
    expect(texts(leave!.run)).toEqual(["Once", "Took once.", "Leave", "Out."]);
    expect(menuTexts(again!.run)).toEqual([
      ["Once", "Sticky", "Leave"],
      ["Once", "Sticky", "Leave"],
      ["Once", "Sticky", "Leave"],
      ["Once", "Sticky", "Leave"],
      ["Sticky", "Leave"],
    ]);
    expect(texts(again!.run)).toEqual([
      "Sticky",
      "Took sticky.",
      "Sticky",
      "Took sticky.",
      "Sticky",
      "Took sticky.",
      "Once",
      "Took once.",
      "Leave",
      "Out.",
    ]);
    expect(texts(away!.run)).toEqual(["Leave", "Out."]);
  });

  it("keeps the locals of the branch that gates a choice, through a jump inside its body, and drops them after it", (context) => {
    const [a, b] = runsOf(context,
      [
        "scene start",
        "  choose",
        "    if true then",
        "      * A",
        "    end",
        "    if true then",
        "      local saved = 7",
        "      * B",
        "        -> again",
        "        label again",
        "        Value {saved}.",
        "    end",
        "  end",
        "end",
        "",
      ].join("\n"),
      [[0], [1]],
    );
    expect(texts(a!.run)).toEqual(["A"]);
    expect(texts(b!.run)).toEqual(["B", "Value 7."]);
    const text = [
      "store flag = true",
      "scene start",
      "  label top",
      "  local outer = \"o\"",
      "  choose",
      "    if flag then",
      "      local saved = 7",
      "      * A {saved}",
      "        -> again_a",
      "        label again_a",
      "        Value A {saved} {outer}.",
      "    end",
      "    if flag then",
      "      local saved = 8",
      "      * B",
      "        Value B {saved}.",
      "    end",
      "    if top > 1 then",
      "      if true then",
      "        local deep = 9",
      "        * Deep",
      "          -> again_d",
      "          label again_d",
      "          Deep {deep}.",
      "      end",
      "    end",
      "    if true then",
      "      local inner = 3",
      "      choose",
      "        * Inner one",
      "          Inner {inner}.",
      "      then", "        label inner_then",
      "        Inner then {inner} {inner_then}.",
      "      end",
      "    end",
      "    + Leave",
      "      -> out",
      "  end",
      "  -> top",
      "end",
      "scene out",
      "  Out.",
      "end",
      "",
    ].join("\n");
    const runs = runsOf(context, text, [[0], [1], [1, 2], [2, 0, 1, 2, 3], [0, 1, 2, 3, 4], [4, 3, 2, 1]]);
    expect(texts(runs[0]!.run)).toContain("Value A 7 o.");
    expect(texts(runs[1]!.run)).toContain("Value B 8.");
    expect(texts(runs[2]!.run)).toContain("Deep 9.");
    expect(runs.map(({ run }) => texts(run))).toEqual([
      ["A 7", "Value A 7 o.", "B", "Value B 8.", "Deep", "Deep 9.", "Inner one", "Inner 3.", "Inner then 3 1.", "Leave", "Out."],
      ["B", "Value B 8.", "A 7", "Value A 7 o.", "Deep", "Deep 9.", "Inner one", "Inner 3.", "Inner then 3 1.", "Leave", "Out."],
      ["B", "Value B 8.", "Inner one", "Inner 3.", "Inner then 3 1.", "A 7", "Value A 7 o.", "Deep", "Deep 9.", "Leave", "Out."],
      ["Inner one", "Inner 3.", "Inner then 3 1.", "A 7", "Value A 7 o.", "Deep", "Deep 9.", "B", "Value B 8.", "Leave", "Out."],
      ["A 7", "Value A 7 o.", "Deep", "Deep 9.", "Leave", "Out."],
      ["A 7", "Value A 7 o.", "Leave", "Out."],
    ]);
    const [after] = runsOf(context,
      [
        "store open = false",
        "scene start",
        "  choose",
        "    if false then",
        "      * Hidden",
        "    end",
        "    if true then",
        "      local open = true",
        "      * Pick",
        "        -> again",
        "        label again",
        "        Inside {open}.",
        "    end",
        "  end",
        "  After {open}.",
        "end",
        "",
      ].join("\n"),
      [[0]],
    );
    expect(texts(after!.run)).toEqual(["Pick", "Inside true.", "After false."]);
  });

  it("reads the global in a condition around a later choice, not the local of the branch that gated an earlier choice", (context) => {
    const { run: actual } = programRun(context,
      [
        "store open = false",
        "scene start",
        "  choose",
        "    if true then",
        "      local open = true",
        "      * First",
        "    end",
        "    if open then",
        "      * Global",
        "    end",
        "  end",
        "end",
        "",
      ].join("\n"),
      [0],
    );
    expect(menuTexts(actual)).toEqual([["First"]]);
  });

  it("runs a block written in another block's preamble, with and without a then clause of its own", (context) => {
    const WITH_THEN = [
      ["Caption 1.", "Inner A", "Took inner A.", "Inner then 1.", "Caption 2.", "Leave", "Out."],
      ["Caption 1.", "Inner B", "Inner then 1.", "Caption 2.", "Leave", "Out."],
      ["Caption 1.", "Outer", "Took outer.", "Caption 2.", "Inner A", "Took inner A.", "Inner then 1.", "Caption 3.", "Inner B", "Inner then 2.", "Caption 4."],
      ["Caption 1.", "Inner A", "Took inner A.", "Inner then 1.", "Caption 2.", "Inner B", "Inner then 2.", "Caption 3."],
    ];
    const WITHOUT_THEN = [
      ["Caption 1.", "Still in the preamble.", "Inner A", "Took inner A.", "Caption 2.", "Still in the preamble.", "Outer", "Took outer.", "Caption 3."],
      ["Caption 1.", "Still in the preamble.", "Outer", "Took outer.", "Caption 2.", "Still in the preamble.", "Leave", "Out."],
      ["Caption 1.", "Still in the preamble.", "Leave", "Out."],
      ["Caption 1.", "Still in the preamble.", "Inner A", "Took inner A.", "Caption 2.", "Still in the preamble.", "Outer", "Took outer.", "Caption 3."],
    ];
    for (const inner of [
      ["      choose", "        * Inner A", "          Took inner A.", "        * Inner B", "      then", "        label inner_then", "        Inner then {inner_then}.", "      end"],
      ["      choose", "        * Inner A", "          Took inner A.", "      end", "      Still in the preamble."],
    ]) {
      const text = [
        "scene start",
        "  label top",
        "  choose",
        "    Caption {top}.",
        "    if true then",
        ...inner,
        "    end",
        "    + Outer",
        "      Took outer.",
        "    + Leave",
        "      -> out",
        "  end",
        "  -> top",
        "end",
        "scene out",
        "  Out.",
        "end",
        "",
      ].join("\n");
      const runs = runsOf(context, text, [[0, 2], [1, 2], [2], [0, 0, 0, 2]]);
      expect(menuTexts(runs[0]!.run)[0]).toContain("Inner A");
      expect(menuTexts(runs[0]!.run)[0]).toContain("Outer");
      const starts = inner.includes("      then") ? WITH_THEN : WITHOUT_THEN;
      runs.forEach(({ run }, i) => {
        expect(texts(run).slice(0, starts[i]!.length)).toEqual(starts[i]);
      });
    }
    const [inner, middle, outer] = runsOf(context,
      [
        "scene start",
        "  choose",
        "    choose",
        "      choose",
        "        * Inner",
        "      then",
        "        Inner then.",
        "      end",
        "      * Middle",
        "    then",
        "      Middle then.",
        "    end",
        "    * Outer",
        "  then",
        "    Outer then.",
        "  end",
        "end",
        "",
      ].join("\n"),
      [[0], [1], [2]],
    );
    expect(texts(inner!.run)).toEqual(["Inner", "Inner then.", "Middle then.", "Outer then."]);
    expect(texts(middle!.run)).toEqual(["Middle", "Middle then.", "Outer then."]);
    expect(texts(outer!.run)).toEqual(["Outer", "Outer then."]);
  });

  it("runs a preamble block whose choices an if gates, with its then clause, and keeps the owner through an edit of the clause", (context) => {
    const nested = [
      "scene start",
      "  choose",
      "    choose",
      "      if true then",
      "        * Inner",
      "          Took inner.",
      "      end",
      "    then", "      label inner_then",
      "      Inner then.",
      "      Inner then again.",
      "    end",
      "    + Outer",
      "      Took outer.",
      "  end",
      "end",
      "",
    ].join("\n");
    const program = (text: string, picks: number[]) => programRun(context, text, picks).run;
    expect(menuTexts(program(nested, [0]))).toEqual([["Inner", "Outer"]]);
    expect(texts(program(nested, [0]))).toEqual([
      "Inner",
      "Took inner.",
      "Inner then.",
      "Inner then again.",
    ]);
    expect(texts(program(nested, [1]))).toEqual(["Outer", "Took outer."]);
    const mixed = [
      "scene start",
      "  label top",
      "  choose",
      "    Caption {top}.",
      "    choose",
      "      if top < 3 then",
      "        local g = \"gated\"",
      "        * Gated",
      "          Took {g}.",
      "      end",
      "      * Direct",
      "        Took direct.",
      "    then", "      label inner_then",
      "      Inner then {inner_then}.",
      "    end",
      "    + Outer",
      "      Took outer.",
      "    + Leave",
      "      -> out",
      "  end",
      "  -> top",
      "end",
      "scene out",
      "  Out.",
      "end",
      "",
    ].join("\n");
    expect(texts(program(mixed, [0, 2]))).toEqual([
      "Caption 1.",
      "Gated",
      "Took gated.",
      "Inner then 1.",
      "Caption 2.",
      "Leave",
      "Out.",
    ]);
    expect(texts(program(mixed, [1, 2]))).toEqual([
      "Caption 1.",
      "Direct",
      "Took direct.",
      "Inner then 1.",
      "Caption 2.",
      "Leave",
      "Out.",
    ]);
    expect(texts(program(mixed, [2, 3]))).toEqual([
      "Caption 1.",
      "Outer",
      "Took outer.",
      "Caption 2.",
      "Leave",
      "Out.",
    ]);
    expect(menuTexts(program(mixed, [0, 0, 1]))).toEqual([
      ["Gated", "Direct", "Outer", "Leave"],
      ["Direct", "Outer", "Leave"],
      ["Outer", "Leave"],
    ]);
    const s = session(nested);
    const [chunk] = chooseChunks(s.first.chunks!);
    const root = s.edit("Inner then again.", "Inner then once more.");
    expect(s.emitted).toBe(1);
    expect(chooseChunks(root)[0]).toBe(chunk);
  });

  it("runs a choice inside a do block of a block's preamble from chunks", (context) => {
    const preambles = [
      ["    do", "      choose", "        * Inner", "          Chose inner.", "      end", "    end"],
      ["    do", "      local x = 1", "      * Inner {x}", "        Chose inner.", "    end"],
    ];
    for (const preamble of preambles) {
      const text = [
        "scene start",
        "  choose",
        ...preamble,
        "    * Outer",
        "  end",
        "  After.",
        "end",
        "",
      ].join("\n");
      const [inner, outer] = runsOf(context, text, [[0], [1]]);
      expect(texts(inner!.run)).toEqual([
        preamble.length === 6 ? "Inner" : "Inner 1",
        "Chose inner.",
        "After.",
      ]);
      expect(texts(outer!.run)).toEqual(["Outer", "After."]);
    }
  });

  it("follows a fallback choice when every other choice is unavailable", (context) => {
    const text = [
      "store has_key = false",
      "scene start",
      "  label top",
      "  choose",
      "    if has_key then",
      "      * Unlock",
      "    end",
      "    * Look",
      "      Looked.",
      "    * ->",
      "  then",
      "    Given up {top}.",
      "  end",
      "  if top < 3 then",
      "    -> top",
      "  end",
      "  Gone.",
      "end",
      "",
    ].join("\n");
    const [run] = runsOf(context, text, [[0]]);
    expect(texts(run!.run)).toEqual([
      "Look",
      "Looked.",
      "Given up 1.",
      "Given up 2.",
      "Given up 3.",
      "Gone.",
    ]);
  });

  it("raises the choices a thread offers before the block's own, and takes one in the thread's scene", (context) => {
    const text = [
      "scene start",
      "  <- side",
      "  Hub {side}.",
      "  choose",
      "    * Hub choice",
      "      In the hub.",
      "  end",
      "  Hub after.",
      "end",
      "scene side",
      "  choose",
      "    * Side choice",
      "      In the side {side} {start}.",
      "  end",
      "  Side after.",
      "  done",
      "end",
      "",
    ].join("\n");
    const [side, hub] = runsOf(context, text, [[0], [1]]);
    expect(menuTexts(side!.run)).toEqual([["Side choice", "Hub choice"]]);
    expect(texts(side!.run)).toEqual([
      "Hub 1.",
      "Side choice",
      "In the side 2 1.",
      "Side after.",
    ]);
    expect(texts(hub!.run)).toEqual(["Hub 1.", "Hub choice", "In the hub.", "Hub after."]);
  });

  it("runs a labelled then clause another scene diverts to, and the scene after the clause", (context) => {
    const text = [
      "scene start",
      "  choose",
      "    * Stay",
      "      Stayed.",
      "    * Away",
      "      -> away",
      "  then", "    label rejoin",
      "    Rejoined {rejoin}.",
      "  end",
      "  More of the scene.",
      "  done",
      "end",
      "scene away",
      "  Away.",
      "  -> start.rejoin",
      "end",
      "",
    ].join("\n");
    const [stay, away] = runsOf(context, text, [[0], [1]]);
    expect(texts(stay!.run)).toEqual(["Stay", "Stayed.", "Rejoined 1.", "More of the scene."]);
    expect(texts(away!.run)).toEqual(["Away", "Away.", "Rejoined 1.", "More of the scene."]);
  });

  it("gives a choice its tags and its text in parts, and a named choice a count that a divert reaches", (context) => {
    const text = [
      "scene start",
      "  label top",
      "  choose",
      "    * Start [only] after # first # second",
      "      Took it {pick}.",
      "    * label pick", "      Named [choice]",
      "      Named {pick}.",
      "    + {top > 2 ? \"Leave\" : \"Wait\"}",
      "      -> out",
      "  end",
      "  -> top",
      "end",
      "scene out",
      "  -> start.pick",
      "end",
      "",
    ].join("\n");
    const [start, named, wait] = runsOf(context, text, [[0], [1], [2]]);
    expect(menuTexts(start!.run)[0]!.slice(0, 2)).toEqual(["Start only", "Named choice"]);
    expect(start!.run.beats[0]).toMatchObject({ text: "Start after\n", tags: ["first", "second"] });
    expect(texts(start!.run).slice(0, 4)).toEqual(["Start after", "Took it 0.", "Named", "Named 1."]);
    expect(texts(named!.run).slice(0, 4)).toEqual(["Named", "Named 1.", "Start after", "Took it 1."]);
    expect(texts(wait!.run).slice(1, 5)).toEqual(["Named", "Named 1.", "Start after", "Took it 1."]);
  });

  it("returns the first line of two with a thread that raises choices between them before the assignment after it", (context) => {
    const text = [
      "store x = 0",
      "scene start",
      "  First line.",
      "  & x = 1",
      "  <- side",
      "  Second line {x}.",
      "  done",
      "end",
      "scene side",
      "  choose",
      "    * Side choice",
      "      Took the side.",
      "  end",
      "  done",
      "end",
      "",
    ].join("\n");
    silence(() => {
      const { program } = compileScript(text);
      expect(program.chunks).toBeDefined();
      const engine = recordedScript(text, context);
      expect(engine.Continue()).toBe("First line.\n");
      expect(engine.variablesState.$("x")).toBe(0);
      expect(engine.Continue()).toBe("Second line 1.\n");
      expect(engine.variablesState.$("x")).toBe(1);
      while (engine.canContinue) engine.Continue();
      expect(engine.currentChoices.map((c) => c.text)).toEqual(["Side choice"]);
      engine.ChooseChoiceIndex(0);
      expect(engine.Continue()).toBe("Side choice\n");
      expect(engine.Continue()).toBe("Took the side.\n");
    });
  });
});

describe("the choose chunk", () => {
  const text = [
    "scene start",
    "  The door is shut.",
    "  choose",
    "    + [Open the door]",
    "      The door swings open.",
    "      You go in.",
    "    * Knock",
    "      Nobody answers.",
    "  then", "    label hallway",
    "    You step back.",
    "    The hallway is dark.",
    "  end",
    "  After.",
    "end",
    "",
  ].join("\n");

  it("is one chunk whose choices' bodies and then clause are blocks, with a Choice per choice targeting the Visit of its count", () => {
    const { program } = compileScript(text);
    const root = program.chunks!;
    const [chunk, ...others] = chooseChunks(root);
    expect(others).toEqual([]);
    expect(blockCount(chunk!)).toBe(3);
    expect([0, 1, 2].map((k) => blockFlags(chunk!, k))).toEqual([
      BLOCK_CHOICE,
      BLOCK_CHOICE,
      BLOCK_THEN,
    ]);
    expect([0, 1, 2].map((k) => bodyOf(root, chunk!, k).arrays.chunks.length)).toEqual([2, 1, 3]);
    const choices = choicesOf(chunk!);
    expect(choices.map((c) => c.flags & CHOICE_ONCE)).toEqual([0, CHOICE_ONCE]);
    for (const choice of choices) {
      expect(isAnonymousSymbol(root.table, choice.symbol)).toBe(true);
      expect(root.kindOf(choice.symbol)).toBe(SymbolKind.Choice);
    }
    expect(new Set(choices.map((c) => c.symbol)).size).toBe(2);
    expect(root.kindOf(root.table.symbolIds.get("start.hallway")!)).toBe(SymbolKind.Label);
    const at = root.position(chunkId(chunk!))!;
    const reader = new BinaryProgramReader(root);
    const lineOf = (offset: number) =>
      reader.rangeAt(at.sequence, at.entry, offset)!.startLine;
    const lines = text.split("\n");
    expect(choices.map((c) => lineOf(c.offset))).toEqual([
      lines.indexOf("    + [Open the door]"),
      lines.indexOf("    * Knock"),
    ]);
    expect(choices.map((c) => lineOf(c.offset + 2 + instructionsOf(chunk!).find((i) => i.offset === c.offset)!.arg))).toEqual([
      lines.indexOf("    + [Open the door]"),
      lines.indexOf("    * Knock"),
    ]);
  });

  it("names each choice by the address of its Choice, pauses before the condition around one and takes the verdict and the choice a route forces", () => {
    const script = [
      "store open = true",
      "scene start",
      "  choose",
      "    if open then",
      "      * Enter",
      "        Entered.",
      "    end",
      "    * Wait",
      "      Waited.",
      "  end",
      "end",
      "",
    ].join("\n");
    const { program } = compileScript(script);
    const root = program.chunks!;
    const [chunk] = chooseChunks(root);
    const [enter, wait] = choicesOf(chunk!).map((c) =>
      ProgramStory.addressOf(chunk!, c.offset),
    );
    const gate = ProgramStory.addressOf(
      chunk!,
      instructionsOf(chunk!).find((i) => i.op === Op.JumpIfFalse)!.offset,
    );
    const paused = new ProgramStory(root);
    paused.pauseBeforeEvaluatingConditions = true;
    while (paused.canContinue && paused.pausedBeforeCondition === null) {
      paused.Continue();
    }
    expect(paused.pausedBeforeCondition).toBe(gate);
    paused.pauseBeforeEvaluatingConditions = false;
    while (paused.canContinue) paused.Continue();
    expect(paused.currentChoices.map((c) => c.sourcePath)).toEqual([
      String(enter),
      String(wait),
    ]);

    const forced = new ProgramStory(root);
    const sites: number[] = [];
    forced.simulator = {
      forceCondition: (site) => (site === gate ? false : null),
      forceChoice: (site) => {
        sites.push(site);
        return String(wait);
      },
      willForceCondition: () => true,
      willForceChoice: () => true,
      saveSnapshot: () => ({ conditionPointer: {}, choicePointer: {} }),
    };
    const shown: string[] = [];
    while (forced.canContinue) shown.push(forced.Continue()!.trim());
    expect(shown.filter(Boolean)).toEqual(["Wait", "Waited."]);
    const done = instructionsOf(chunk!).find((i) => i.op === Op.Done)!;
    expect(sites[0]).toBe(ProgramStory.addressOf(chunk!, done.offset));
  });

  it("holds no Visit before the Done that ends the presentation, and assigns only the local that keeps a choice's value", () => {
    const { program } = compileScript(
      [
        "store gold = 3",
        "scene start",
        "  Caption {gold}.",
        "  choose",
        "    if gold > 1 then",
        "      * Pay [up] now # paid",
        "    end",
        "    if gold > 2 then",
        "      * Spend {gold}",
        "    end",
        "    + Leave",
        "    * ->",
        "  then", "    label after",
        "    Done.",
        "  end",
        "end",
        "",
      ].join("\n"),
      {},
    );
    const [chunk] = chooseChunks(program.chunks!);
    const ops = [...new BinaryProgramReader(program.chunks!).instructions(chunk!)];
    const done = ops.findIndex((i) => i.op === Op.Done && i.flags & DONE_HOLD);
    expect(done).toBeGreaterThan(0);
    const before = ops.slice(0, done).map((i) => OP_NAMES[i.op]);
    expect(before.filter((op) => op === "Choice")).toHaveLength(4);
    expect(before).not.toContain("Visit");
    const assigned = ops.slice(0, done).filter((i) => i.op === Op.SetVar);
    expect(assigned.map((i) => [program.chunks!.table.strings[i.arg], i.flags])).toEqual([["__t$0", SET_DECLARE]]);
    expect(before).not.toContain("StoreIndex");
  });

  it("re-emits only the edited statement for an edit inside the body of a choice an if gates, and keeps the choose chunk", (context) => {
    const gated = [
      "store open = true",
      "scene start",
      "  choose",
      "    if open then",
      "      Before the gated choice.",
      "      * Pay",
      "        Paid.",
      "        Paid again.",
      "      + Wait",
      "        Waited.",
      "    end",
      "    + Leave",
      "      Left.",
      "  end",
      "  After.",
      "end",
      "",
    ].join("\n");
    expect(runsOf(context, gated, [[0], [1], [2]]).map(({ run }) => texts(run))).toEqual([
      ["Before the gated choice.", "Pay", "Paid.", "Paid again.", "After."],
      ["Before the gated choice.", "Wait", "Waited.", "After."],
      ["Before the gated choice.", "Leave", "Left.", "After."],
    ]);
    const s = session(gated);
    const [chunk] = chooseChunks(s.first.chunks!);
    expect(blockCount(chunk!)).toBe(3);
    const before = new Set(rootChunks(s.first.chunks!));
    for (const [from, to] of [
      ["Paid again.", "Paid once more."],
      ["Waited.", "Waited a while."],
      ["Left.", "Left at once."],
    ] as const) {
      const root = s.edit(from, to);
      expect(s.emitted, from).toBe(1);
      expect(chooseChunks(root)[0]).toBe(chunk);
      const after = rootChunks(root);
      expect(after.filter((c) => !before.has(c))).toHaveLength(1);
      after.forEach((c) => before.add(c));
    }
  });

  it("re-emits only the edited statement for an edit inside the then clause or a choice's body, and keeps the choose chunk", () => {
    const s = session(text);
    const [chunk] = chooseChunks(s.first.chunks!);
    const before = new Set(rootChunks(s.first.chunks!));
    for (const [from, to] of [
      ["The hallway is dark.", "The hallway is darker."],
      ["You go in.", "You walk in."],
      ["Nobody answers.", "Nobody answers at all."],
    ] as const) {
      const root = s.edit(from, to);
      expect(s.emitted, from).toBe(1);
      expect(chooseChunks(root)[0]).toBe(chunk);
      const after = rootChunks(root);
      expect(after.filter((c) => !before.has(c))).toHaveLength(1);
      after.forEach((c) => before.add(c));
    }
  });
});

describe("the counts of choices", () => {
  const looping = (choices: string[]) =>
    [
      "scene start",
      "  label top",
      "  Top.",
      "  Second.",
      "  choose",
      ...choices,
      "    + Leave",
      "      -> out",
      "  end",
      "  -> top",
      "end",
      "scene out",
      "  Out.",
      "end",
      "",
    ].join("\n");

  const takeAndSave = (context: RecordingContext, text: string, take: string): string => {
    const story = recordedScript(text, context);
    while (story.canContinue) story.Continue();
    const index = story.currentChoices.findIndex((c) => c.text === take);
    expect(index, take).toBeGreaterThanOrEqual(0);
    story.ChooseChoiceIndex(index);
    for (;;) {
      expect(story.canContinue).toBe(true);
      if (story.Continue() === "Top.\n") break;
    }
    return story.state.toJson();
  };

  const menuAfter = (context: RecordingContext, text: string, saved: string): string[] => {
    const story = recordedScript(text, context);
    story.state.LoadJson(saved);
    while (story.canContinue) story.Continue();
    return story.currentChoices.map((c) => c.text);
  };

  it("leaves no chunk and no count symbol of a block changed when a second block is inserted above it, and a once-only choice taken stays hidden", (context) => {
    const text = looping(["    * Once", "      Took once."]);
    const s = session(text);
    const root = s.first.chunks!;
    const [chunk] = chooseChunks(root);
    const symbols = choicesOf(chunk!).map((c) => c.symbol);
    const chunks = rootChunks(root);
    const saved = takeAndSave(context, text, "Once");
    expect(menuAfter(context, text, saved)).toEqual(["Leave"]);
    const edited = s.edit(
      "  label top\n",
      "  choose\n    * Before\n      Took before.\n  end\n  label top\n",
    );
    const chooses = chooseChunks(edited);
    expect(chooses).toHaveLength(2);
    expect(chooses).toContain(chunk);
    expect(choicesOf(chunk!).map((c) => c.symbol)).toEqual(symbols);
    const kept = new Set(rootChunks(edited));
    expect(chunks.filter((c) => !kept.has(c))).toEqual([]);
    expect(menuAfter(context, s.text, saved)).toEqual(["Leave"]);
  });

  it("offers a choice written above a once-only choice taken, and keeps the taken one hidden", (context) => {
    const s = session(looping(["    * Once", "      Took once."]));
    const saved = takeAndSave(context, s.text, "Once");
    s.edit("    * Once\n", "    * New\n      Took new.\n    * Once\n");
    expect(menuAfter(context, s.text, saved)).toEqual(["New", "Leave"]);
  });

  for (const [where, choices, edit] of [
    ["the first", ["    * Alpha", "      A.", "    * Beta", "      B."], "Alpha"],
    ["the last", ["    * Alpha", "      A.", "    * Beta", "      B."], "Beta"],
    ["the only", ["    * Alpha", "      A."], "Alpha"],
  ] as const) {
    it(`keeps the count of ${where} choice when its text is edited`, (context) => {
      const s = session(looping([...choices]));
      const saved = takeAndSave(context, s.text, edit);
      s.edit(`* ${edit}`, `* ${edit} edited`);
      const menu = menuAfter(context, s.text, saved);
      expect(menu).not.toContain(`${edit} edited`);
      expect(menu).toContain("Leave");
    });
  }

  it("keeps each choice's count when two choices swap places", (context) => {
    const s = session(looping(["    * Alpha", "      A.", "    * Beta", "      B."]));
    const saved = takeAndSave(context, s.text, "Alpha");
    s.edit(
      "    * Alpha\n      A.\n    * Beta\n      B.\n",
      "    * Beta\n      B.\n    * Alpha\n      A.\n",
    );
    expect(menuAfter(context, s.text, saved)).toEqual(["Beta", "Leave"]);
  });

  it("keeps each body's sequence id and arrays when a choice is added or removed above it", () => {
    const s = session(
      looping(["    * Alpha", "      A one.", "      A two.", "    * Beta", "      B one."]),
    );
    const bodies = (root: ProgramRoot) => {
      const [chunk] = chooseChunks(root);
      const out = new Map<string, { id: number; arrays: unknown }>();
      for (let k = 0; k < blockCount(chunk!); k += 1) {
        const body = bodyOf(root, chunk!, k);
        const first = new BinaryProgramReader(root).listing(body).join("\n");
        out.set(first.includes("A one.") ? "alpha" : first.includes("B one.") ? "beta" : `other${k}`, {
          id: blockField(chunk!, k, B_SEQUENCE),
          arrays: body.arrays,
        });
      }
      return out;
    };
    const before = bodies(s.first.chunks!);
    const added = bodies(s.edit("    * Alpha\n", "    * Gamma\n      G.\n    * Alpha\n"));
    const removed = bodies(s.edit("    * Gamma\n      G.\n", ""));
    for (const after of [added, removed]) {
      for (const name of ["alpha", "beta"]) {
        expect(after.get(name)!.id, name).toBe(before.get(name)!.id);
        expect(after.get(name)!.arrays, name).toBe(before.get(name)!.arrays);
      }
    }
  });

  it("pins the limit of three identical once-only choices: deleting the first leaves the taken one offered again", (context) => {
    const s = session(
      looping(["    * Same", "      One.", "    * Same", "      Two.", "    * Same", "      Three."]),
    );
    const text = s.text;
    const story = recordedScript(text, context);
    while (story.canContinue) story.Continue();
    expect(story.currentChoices.map((c) => c.text)).toEqual(["Same", "Same", "Same", "Leave"]);
    story.ChooseChoiceIndex(1);
    const shown: string[] = [];
    for (;;) {
      const line = story.Continue()!;
      shown.push(line.trim());
      if (line === "Top.\n") break;
    }
    expect(shown).toContain("Two.");
    const saved = story.state.toJson();
    expect(menuAfter(context, text, saved)).toEqual(["Same", "Same", "Leave"]);
    s.edit("    * Same\n      One.\n", "");
    const after = recordedScript(s.text, context);
    after.state.LoadJson(saved);
    while (after.canContinue) after.Continue();
    expect(after.currentChoices.map((c) => c.text)).toEqual(["Same", "Leave"]);
    after.ChooseChoiceIndex(0);
    expect(after.Continue()).toBe("Same\n");
    expect(after.Continue()).toBe("Two.\n");
  });
});

describe("a menu restored from the beat before it", () => {
  it("raises the same choices with the same texts, order, tags and flags, and a once-only choice taken stays hidden", () => {
    const text = [
      "store gold = 2",
      "scene start",
      "  label top",
      "  Before the menu {top}.",
      "  choose",
      "    if gold > 1 then",
      "      * Pay # paid [now]",
      "        Paid.",
      "    end",
      "    + [Wait # idle]",
      "      Waited.",
      "    * ->",
      "      -> top",
      "  end",
      "  -> top",
      "end",
      "",
    ].join("\n");
    const { program } = compileScript(text);
    const root = program.chunks!;
    const story = new ProgramStory(root);
    const menuOf = (s: ProgramStory) =>
      s.state.currentChoices.map((c) => ({
        text: c.text,
        tags: c.tags,
        invisible: c.isInvisibleDefault,
        source: c.sourcePath,
      }));
    const toMenu = (s: ProgramStory) => {
      while (s.canContinue) s.Continue();
    };
    const menuFromSnapshot = () => {
      for (;;) {
        expect(story.canContinue).toBe(true);
        if (story.Continue()!.startsWith("Before the menu")) break;
      }
      const snapshot = story.state.toJson();
      toMenu(story);
      const restored = new ProgramStory(root);
      restored.state.LoadJson(snapshot);
      toMenu(restored);
      expect(menuOf(restored)).toEqual(menuOf(story));
      return menuOf(restored);
    };
    const first = menuFromSnapshot();
    expect(first.map((c) => [c.text, c.tags, c.invisible])).toEqual([
      ["Pay now", ["paid"], false],
      ["Wait", ["idle"], false],
      ["", [], true],
    ]);
    story.ChooseChoiceIndex(0);
    const second = menuFromSnapshot();
    expect(second.map((c) => c.text)).toEqual(["Wait", ""]);
    story.ChooseChoiceIndex(0);
    expect(menuFromSnapshot()).toEqual(second);
  });
});

describe("a state saved at a waiting menu", () => {
  it("loads the choices waiting with their threads, and takes one with the thread's locals", (context) => {
    const text = [
      "scene start",
      "  local here = \"hub local\"",
      "  <- side",
      "  Hub.",
      "  choose",
      "    * Hub choice",
      "      Took the hub with {here}.",
      "  end",
      "  Hub after.",
      "end",
      "scene side",
      "  local there = \"side local\"",
      "  choose",
      "    * Side choice",
      "      Took the side with {there}.",
      "  end",
      "  Side after.",
      "  done",
      "end",
      "",
    ].join("\n");
    const { program } = compileScript(text);
    expect(program.chunks).toBeDefined();
    for (const pick of [0, 1]) {
      const story = recordedScript(text, context);
      while (story.canContinue) story.Continue();
      const saved = story.state.toJson();
      const loaded = recordedScript(text, context);
      loaded.state.LoadJson(saved);
      const reached: string[] = [];
      while (loaded.canContinue) reached.push(loaded.Continue());
      expect(reached.filter(Boolean)).toEqual([]);
      const menu = (s: CorpusStory) =>
        s.currentChoices.map((c) => [c.text, c.tags, c.address]);
      expect(menu(loaded)).toEqual(menu(story));
      expect(menu(loaded).map(([t]) => t)).toEqual(["Side choice", "Hub choice"]);
      const after = (s: CorpusStory) => {
        s.ChooseChoiceIndex(pick);
        const shown: string[] = [];
        while (s.canContinue) shown.push(s.Continue()!.trim());
        return shown.filter(Boolean);
      };
      const expected = after(story);
      expect(after(loaded)).toEqual(expected);
      expect(expected[1]).toBe(
        pick === 0 ? "Took the side with side local." : "Took the hub with hub local.",
      );
    }
  });
});

describe("large blocks", () => {
  it("compiles and runs a choose of 5,000 choices", (context) => {
    const count = 5000;
    const lines = ["scene start", "  Pick one.", "  choose"];
    for (let i = 0; i < count; i += 1) {
      lines.push(`    * Choice ${i}`, `      Took ${i}.`);
    }
    lines.push("  end", "  After.", "end", "");
    const text = lines.join("\n");
    const { program } = silence(() => compileScript(text));
    expect(program.chunks).toBeDefined();
    const story = recordedScript(text, context);
    expect(story.Continue()).toBe("Pick one.\n");
    while (story.canContinue) story.Continue();
    expect(story.currentChoices).toHaveLength(count);
    expect(story.currentChoices[count - 1]!.text).toBe(`Choice ${count - 1}`);
    story.ChooseChoiceIndex(count - 1);
    const shown: string[] = [];
    while (story.canContinue) shown.push(story.Continue()!.trim());
    expect(shown.filter(Boolean)).toEqual([
      `Choice ${count - 1}`,
      `Took ${count - 1}.`,
      "After.",
    ]);
  });

  it("runs the preview fixture, whose then clause holds 1,100 lines, from chunks", (context) => {
    const { files } = buildPreviewFixture();
    const text = files.get("main.sd")!;
    const [first, other] = runsOf(context, text, [[0], [1]], "MAIN");
    expect(first!.run.beats.length).toBeGreaterThan(700);
    expect(texts(first!.run).at(-1)).toBe("A CRASH of thunder.");
    expect(first!.run.menus).toHaveLength(1);
    expect(other!.run.menus[0]!.picked).toBe(1);
  });
});

describe("a label in the body of a then clause", () => {
  const diagnostics = (program: SparkProgram) =>
    Object.values(program.diagnostics ?? {})
      .flat()
      .map((d) => (typeof d.message === "string" ? d.message : d.message.value));

  const reentered = [
    "store back = false",
    "scene start",
    "  choose",
    "    * Up",
    "  then",
    "    label inner",
    "    Then.",
    "  end",
    "  -> other",
    "end",
    "scene other",
    "  Back.",
    "  if not back then",
    "    back = true",
    "    -> start.inner",
    "  end",
    "  done",
    "end",
    "",
  ].join("\n");

  it("is not reported as a duplicate, and the program keeps its chunks", () => {
    const { program } = silence(() => compileScript(reentered));
    expect(diagnostics(program)).toEqual([]);
    expect(program.chunks).toBeDefined();
    expect(diagnostics(silence(() => compileScript(reentered)).program)).toEqual([]);
  });

  it("is reached by a divert from another scene", (context) => {
    const [run] = runsOf(context, reentered, [[0]]);
    expect(texts(run!.run)).toEqual(["Up", "Then.", "Back.", "Then.", "Back."]);
  });

  it("keeps both names when the clause names its own label", (context) => {
    const named = reentered
      .replace("  then\n", "  then\n    label after\n")
      .replace("-> start.inner", "-> start.after");
    expect(diagnostics(silence(() => compileScript(named)).program)).toEqual([]);
    const [run] = runsOf(context, named, [[0]]);
    expect(texts(run!.run)).toEqual(["Up", "Then.", "Back.", "Then.", "Back."]);
    const [inner] = runsOf(context, named.replace("-> start.after", "-> start.inner"), [[0]]);
    expect(texts(inner!.run)).toEqual(["Up", "Then.", "Back.", "Then.", "Back."]);
  });
});
