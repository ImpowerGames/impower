import { describe, expect, it } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { readParts } from "../../src/compiler/typecheck/bridge/bodyLocalParts";
import { BodyLocals, bodyLocalsOf, LOCAL_BY_NAME, LOCAL_OUT_OF_SCOPE } from "../../src/compiler/typecheck/bridge/bodyLocals";
import { LineIndex } from "../../src/compiler/typecheck/bridge/luauLexUtils";
import { topLevelNodes } from "../../src/compiler/syntax/cstTraversal";
import { compileScript, programSession } from "../program/programHarness";
import { programListing } from "../programListing";

const URI = "inmemory:///main.sd";

const SCRIPT = `store trust = 0

& local opening = 1

function greet(name)
  local hidden = name
  return hidden
end

scene street(guest, mood)
  The rain keeps falling.
  & local seen = 1
  choose
    & local preamble = 2
    + Ask about the rain.
      & local asked = 3
      hero:
        Quiet words here.
      choose
        + Press on.
          & local pressed = 4
          hero:
            Tell me more.
        + Let it go.
          & local dropped = 5
      then
        & local settled = 6
        hero:
          So that was it.
      end
      & trust = trust + asked
    + Walk away.
      & local asked = 7
      & trust = 77
  then
    & local after = 8
    The street empties.
  end
  & for i, v in pairs({ 1, 2 }) do
    & local looped = i
    hero:
      Counting {looped}.
    & if looped > 1 then
      & local nested = v
      hero:
        More than one, {nested}.
    & end
  & end
  & local function helper(x)
    return x
  end
  branch alley(corner)
    & local seen = 9
    Nobody here.
  end
end

scene harbour
  & local seen, boats = 10, 11
  if trust > 3 then
    local inside = 12
    hero:
      I trust you.
  end
  The tide is out.
  label quayside
  queue
  | & local rope = 13
    label on_deck
    The rope is wet.
  | The deck is dry.
  end
  choose
    + label waiting
      Wait for the boat.
      & local waited = 14
  then
    label aboard
    The boat leaves with {boats} aboard.
  end
end
`;

const RUNS = `store trust = 0

scene street
  & local outer = 1
  choose
    + First pick.
      The first run opens here.
      & local early = 2
      A plain line follows.
      label halfway
      & if early > 1 then trust = early end
      Another plain line follows.
      & local late = 3
      The first run closes here.
    + Second pick.
      The second run opens here.
      & local second = 4
      The second run closes here.
  then
    The third run opens here.
    & local settled = 5
    A story line stands alone.
    if trust > 3 then
      The fourth run opens here.
      & local inside = 6
      The fourth run closes here.
    else
      The fifth run opens here.
      & local other = 7
      The fifth run closes here.
    end
    & local closing = 8
    The third run closes here.
  end
  The street empties.
end
`;

const GATED = `store trust = 0

scene street
  choose
    & local offered = 1
    if trust > 1 then
      The gate opens here.
      & local shared = 2
      + First pick.
        & local first = 3
        The first pick ends here.
      + Second pick.
        & local second = 4
        The second pick starts here.
        do
          + Third pick.
            & local third = 5
            The third pick ends here.
          + Fourth pick.
            & local fourth = 6
        end
        The second pick ends here.
    end
    + Last pick.
      & local last = 7
  end
  The street empties.
end
`;

const ARMS = `store trust = 0

scene street
  cycle
  | & local opened = 1
    The first arm speaks.
  | The second arm speaks.
  end
  if trust > 1 then
    The block opens here.
    match trust
    | 2 => & local paired = 2
      The third arm speaks.
      if trust > 1 then
        & local deep = 3
      end
    | other => & local paired = 4
      queue
      | & local queued = 5
        The fourth arm speaks.
      | The fifth arm speaks.
      end
    end
    The block goes on here.
    & local valued = cycle | local inner = 6 inner + 1 | 7 end
    The block ends here.
  end
  choose
    + First pick.
      chain
      | & local picked = 8
        The sixth arm speaks.
      end
      The first pick ends here.
    + Second pick.
      The second pick ends here.
  end
  The street empties.
end
`;

const UNCLOSED = `store trust = 0

scene street(guest)
  & local outer = 1
  The rain keeps falling.
  branch alley(corner)
    & local seen = 2
    Nobody here.
  branch square(crowd)
    & local seen = 3
    Everybody here.
  end
  & local after = 4
  The street empties.

scene harbour(boats)
  & local outer = 5
  The tide is out.
  branch quay(rope)
    & local seen = 6
    The rope is wet.
  end
  The boat leaves.
end
end

branch attic(dust)
  & local seen = 7
  Nobody up here.
end
`;

const unread = () => {
  throw new Error("the table was read from the syntax tree instead of carried over the edit");
};

const names = (text: string) => [...new Set(text.match(/[A-Za-z_]\w*/g) ?? []), "absent"];

function scopes({ parts }: BodyLocals): string {
  const kept = parts.filter(({ part }) => part.kind !== "statement" || part.entries.length + part.labels.length > 0);
  return JSON.stringify(kept, (key, value) => (key === "settled" ? undefined : value));
}

function answers(table: BodyLocals, text: string, step: number): string {
  const lines: string[] = [];
  const asked = names(text);
  for (let at = 0; at <= text.length + 1; at += step) {
    lines.push(`${at} flow ${table.flowLocals(at).join(",")}`);
    for (const name of asked) {
      lines.push(
        [
          at,
          name,
          table.answer(name, at),
          table.declarationOf(name, at),
          table.declared(name, at),
          table.bindingPaths(name, at),
        ].join(" "),
      );
    }
  }
  return `${scopes(table)}\n${lines.join("\n")}`;
}

function firstDifference(carried: string, scratch: string): string {
  if (carried === scratch) return "";
  const left = carried.split("\n");
  const right = scratch.split("\n");
  const i = left.findIndex((line, n) => line !== right[n]);
  return `carried ${left[i]} / scratch ${right[i]}`;
}

class Editor {
  readonly registry = new SparkdownDocumentRegistry(["compilations"]);
  protected version = 1;

  constructor(public text: string) {
    this.registry.add({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
    this.table();
  }

  tree() {
    return this.registry.tree(URI)!;
  }

  table(documentText = () => this.text) {
    return bodyLocalsOf(this.tree(), documentText);
  }

  scratch() {
    return new BodyLocals(readParts(topLevelNodes(this.tree()), this.text, new LineIndex(this.text)));
  }

  replace(from: number, to: number, insert: string) {
    const position = (offset: number) => {
      const before = this.text.slice(0, offset).split("\n");
      return { line: before.length - 1, character: before.at(-1)!.length };
    };
    const range = { start: position(from), end: position(to) };
    const removed = this.text.slice(from, to);
    this.text = this.text.slice(0, from) + insert + this.text.slice(to);
    this.registry.update({
      textDocument: { uri: URI, version: ++this.version },
      contentChanges: [{ range, text: insert }],
    });
    return () => this.replace(from, from + insert.length, removed);
  }

  edit(find: string, insert: string) {
    const from = this.text.indexOf(find);
    expect(from, `${find} is in the script`).toBeGreaterThanOrEqual(0);
    return this.replace(from, from + find.length, insert);
  }

  difference(documentText?: () => string, step = 1) {
    return firstDifference(answers(this.table(documentText), this.text, step), answers(this.scratch(), this.text, step));
  }
}

const EDITS: [label: string, find: string, insert: string][] = [
  ["dialogue inside a choose block", "Quiet words here", "Loud words here, at last"],
  ["dialogue inside a nested choose block", "Tell me more", "No"],
  ["dialogue inside a then clause", "So that was it", "So that was all of it"],
  ["dialogue inside a loop", "Counting", "Still counting"],
  ["dialogue inside a block nested in a loop", "More than one, {nested}", "Two, {nested}"],
  ["dialogue outside every block", "The tide is out", "The tide is in again"],
  ["an added declaration", "  & local seen, boats", "  & local tide = 1\n  & local seen, boats"],
  ["an added declaration inside a choice", "      & trust = trust + asked\n", "      & local extra = 1\n      & trust = trust + asked\n"],
  ["a removed declaration", "  & local seen = 1\n", ""],
  ["a removed declaration inside a then clause", "        & local settled = 6\n", ""],
  ["a renamed declaration inside a loop", "local looped", "local counted"],
  ["an added choice", "    + Walk away.\n", "    + Wait.\n      & local waited = 1\n    + Walk away.\n"],
  ["a removed choice", "        + Let it go.\n", ""],
  ["a removed then clause", "  then\n    & local after", "    & local after"],
  ["an added flow", "scene harbour\n", "scene quay\nend\n\nscene harbour\n"],
  ["a removed flow header", "scene harbour\n", ""],
  ["a removed branch header", "  branch alley(corner)\n", ""],
  ["a removed end of a branch", "    Nobody here.\n  end\n", "    Nobody here.\n"],
  ["a removed end of a choose block", "    The street empties.\n  end\n", "    The street empties.\n"],
  ["an added end", "  The rain keeps falling.\n", "  The rain keeps falling.\nend\n"],
  ["renamed flow parameters", "(guest, mood)", "(visitor)"],
  ["dialogue inside a queue arm", "The rope is wet", "The rope is wet through"],
  ["a removed declaration inside a queue arm", "& local rope = 13", "The rope is new."],
  ["a removed label inside a queue arm", "    label on_deck\n", ""],
  ["a removed queue header", "  queue\n", ""],
  ["a removed label of a flow", "  label quayside\n", ""],
  ["an added label of a flow", "  if trust > 3 then\n", "  label doorstep\n  if trust > 3 then\n"],
  ["an added label inside a block", "    local inside = 12\n", "    local inside = 12\n    label indoors\n"],
  ["a removed label of a choice", "+ label waiting\n      Wait", "+ Wait"],
  ["a removed label of a then clause", "  then\n    label aboard\n", "  then\n"],
];

const RUN_EDITS: [label: string, find: string, insert: string][] = [
  ["the first line of a run", "The first run opens here", "It opens"],
  ["the last line of a run", "The first run closes here", "It closes here, a little later"],
  ["a line between two statements of a run", "A plain line follows", "No"],
  ["the first line of a nested block's run", "The fourth run opens here", "It opens"],
  ["the last line of a nested block's run", "The fifth run closes here", "It closes here, a little later"],
  ["a statement of a run", "local early", "local earliest"],
  ["a removed choice that joins two runs", "    + Second pick.\n", ""],
  ["an added choice that splits a run", "      Another plain line follows.\n", "    + Third pick.\n      Another plain line follows.\n"],
  ["a removed `else` that joins two runs", "    else\n", ""],
  ["a story line that becomes a statement", "A story line stands alone.", "& local turned = 9"],
  ["a statement that becomes a story line", "& local late = 3", "Later on."],
  ["a line that opens a block inside a run", "    A story line stands alone.\n", "    if trust then\n"],
  ["a line that closes the block around a run", "    A story line stands alone.\n", "  end\n"],
  ["a block opened and closed inside a run", "    A story line stands alone.\n", "    do\n      & local boxed = 9\n      Boxed in.\n    end\n"],
  ["a removed label inside a run", "      label halfway\n", ""],
  ["an added label inside a run", "      The fifth run opens here.\n", "      The fifth run opens here.\n      label turning\n"],
  ["a label added to a choice of a run", "+ Second pick", "+ label second\n      Second pick"],
  ["a label added to a `then` clause", "  then\n", "  then\n    label settling\n"],
  ["a removed `end` of a block inside a run", "      The fifth run closes here.\n    end\n", "      The fifth run closes here.\n"],
];

const PICKED_IN_ARMS: [name: string, head: string, first: string, later: string][] = [
  ["queue", "queue", "|", "|"],
  ["cycle", "cycle", "|", "|"],
  ["chain", "chain", "|", "|"],
  ["shuffle", "shuffle", "|", "|"],
  ["match", "match trust", "| 0 =>", "| other =>"],
  ["plural", "plural trust", "| one =>", "| other =>"],
];

const pickedInArms = (head: string, first: string, later: string) => `store trust = 0

scene street
  choose
    ${head}
      ${first}
        & local offered = 1
        + First pick.
          & local first = 2
          The first pick ends here.
        + Second pick.
          & local second = 3
          The second pick ends here.
        if trust > 1 then
          + Third pick.
            & local third = 4
            The third pick ends here.
        end
      ${later}
        + Fourth pick.
          & local fourth = 5
          The fourth pick ends here.
    end
    + Last pick.
      The last pick ends here.
  end
  The street empties.
end
`;

const PICKED_EDITS: [label: string, find: string, insert: string][] = [
  ["a line of a choice in an arm", "The first pick ends here", "It ends"],
  ["a removed choice in an arm", "        + Second pick.\n", ""],
  ["the first choice of an arm removed", "        + First pick.\n", ""],
  ["an added choice in an arm", "          The first pick ends here.\n", "        + Wait.\n          The first pick ends here.\n"],
  ["a removed `end` of an alternator around choices", "          The fourth pick ends here.\n    end\n", "          The fourth pick ends here.\n"],
  ["a removed head of an alternator around choices", "    cycle\n", ""],
];

const GATED_EDITS: [label: string, find: string, insert: string][] = [
  ["a line of a choice in a block", "The first pick ends here", "It ends"],
  ["a line above the choices of a block", "The gate opens here", "It opens"],
  ["a removed choice in a block", "      + Second pick.\n", ""],
  ["the first choice of a block removed", "      + First pick.\n", ""],
  ["an added choice in a block", "        The first pick ends here.\n", "      + Wait.\n        The first pick ends here.\n"],
  ["a removed block around choices", "    if trust > 1 then\n", ""],
  ["a removed `end` of a block around choices", "            & local fourth = 6\n        end\n", "            & local fourth = 6\n"],
];

const ARM_EDITS: [label: string, find: string, insert: string][] = [
  ["a line of an arm", "The first arm speaks", "It speaks"],
  ["a line after an alternator in a block", "The block goes on here", "It goes on"],
  ["a renamed local of an arm", "local paired = 2", "local single = 2"],
  ["a removed local of an arm", "& local picked = 8", "Nothing declared."],
  ["an added local of an arm", "The second arm speaks.", "& local second = 9"],
  ["a removed `end` of an alternator in a block", "      | The fifth arm speaks.\n      end\n", "      | The fifth arm speaks.\n"],
  ["a removed head of an alternator in a block", "    match trust\n", ""],
  ["a removed block around alternators", "  if trust > 1 then\n    The block opens here.\n", ""],
  ["an alternator that becomes a line", "      chain\n", "      Chained.\n"],
];

const UNCLOSED_EDITS: [label: string, find: string, insert: string][] = [
  ["an `end` that closes a scene above its branches", "  The rain keeps falling.\n", "  The rain keeps falling.\nend\n"],
  ["the missing `end` of a scene", "  The street empties.\n", "  The street empties.\nend\n"],
  ["the missing `end` of a branch", "    Nobody here.\n", "    Nobody here.\n  end\n"],
  ["a removed `end` of a branch, whose scene's `end` then closes it", "    The rope is wet.\n  end\n", "    The rope is wet.\n"],
  ["a removed `end` of a scene, whose extra `end` then closes it", "  The boat leaves.\nend\n", "  The boat leaves.\n"],
  ["a removed scene header above a branch", "scene harbour(boats)\n", ""],
  ["a removed first scene header", "scene street(guest)\n", ""],
  ["a branch header that becomes a scene header", "  branch alley(corner)", "  scene alley(corner)"],
  ["an added scene header above branches", "  The rain keeps falling.\n", "scene lane(cart)\n  The rain keeps falling.\n"],
];

describe("the locals table after an edit (I-3481)", () => {
  it("answers as a table read from the whole tree does after each edit of a sequence", () => {
    const editor = new Editor(SCRIPT);
    for (const [label, find, insert] of EDITS) {
      editor.edit(find, insert);
      expect(editor.difference(undefined, 3), label).toBe("");
    }
  }, 120_000);

  it.each(EDITS)("is carried over %s and back, with the same answers", (_, find, insert) => {
    const editor = new Editor(SCRIPT);
    const undo = editor.edit(find, insert);
    expect(editor.difference(unread)).toBe("");
    undo();
    expect(editor.text).toBe(SCRIPT);
    expect(editor.difference(unread)).toBe("");
  }, 120_000);

  it.each(UNCLOSED_EDITS)("is carried over %s and back, in a script with unclosed scenes (I-4330)", (_, find, insert) => {
    const editor = new Editor(UNCLOSED);
    const undo = editor.edit(find, insert);
    expect(editor.difference(unread)).toBe("");
    undo();
    expect(editor.text).toBe(UNCLOSED);
    expect(editor.difference(unread)).toBe("");
  }, 120_000);

  it("is carried over edits that give a block in a menu options and take them away again", () => {
    const editor = new Editor(
      `scene street
  choose
    & local before = 1
    * Stay.
      & local stayed = 2
    if before > 0 then
      You look at the horses.
    end
    cycle
      | It rains.
      | It pours.
    end
    & local between = 3
    choose
      * Wait.
        & local waited = 4
    end
    * Leave.
      & local left = 5
  end
end
`,
    );
    for (const [find, insert] of [
      ["You look at the horses.", "* Buy a horse."],
      ["| It pours.", "| * Buy a mule."],
    ] as const) {
      const undo = editor.edit(find, insert);
      expect(editor.difference(unread), insert).toBe("");
      undo();
      expect(editor.difference(unread), find).toBe("");
      editor.edit(find, insert);
      expect(editor.difference(unread), insert).toBe("");
    }
  }, 120_000);

  it.each(RUN_EDITS)("is carried over %s and back, in blocks of unchanged lines (I-1468)", (_, find, insert) => {
    const editor = new Editor(RUNS);
    const undo = editor.edit(find, insert);
    expect(editor.difference(unread)).toBe("");
    undo();
    expect(editor.text).toBe(RUNS);
    expect(editor.difference(unread)).toBe("");
    editor.edit("The street empties", "The street fills");
    editor.edit("The third run closes here", "It closes");
    expect(editor.difference(unread)).toBe("");
  }, 120_000);

  it.each(GATED_EDITS)("is carried over %s and back, around choices in blocks (I-1468)", (_, find, insert) => {
    const editor = new Editor(GATED);
    const undo = editor.edit(find, insert);
    expect(editor.difference(unread)).toBe("");
    undo();
    expect(editor.text).toBe(GATED);
    expect(editor.difference(unread)).toBe("");
  }, 120_000);

  it.each(ARM_EDITS)("is carried over %s and back, around alternators in blocks (I-1468)", (_, find, insert) => {
    const editor = new Editor(ARMS);
    const undo = editor.edit(find, insert);
    expect(editor.difference(unread)).toBe("");
    undo();
    expect(editor.text).toBe(ARMS);
    expect(editor.difference(unread)).toBe("");
  }, 120_000);

  it("ends the local of a story alternator's arm with the arm (I-4242)", () => {
    const table = new Editor(ARMS).table();
    const lines = [
      "The first arm",
      "The second arm",
      "The third arm",
      "The fourth arm",
      "The fifth arm",
      "The block goes",
      "The block ends",
      "First pick",
      "The sixth arm",
      "The first pick",
      "Second pick",
      "The second pick",
      "The street",
    ];
    const seenAt = (name: string) => lines.filter((line) => table.answer(name, ARMS.indexOf(line)) !== LOCAL_OUT_OF_SCOPE);
    const readAt = (name: string) => lines.filter((line) => table.answer(name, ARMS.indexOf(line)) === LOCAL_BY_NAME);
    for (const [name, arms] of [
      ["opened", ["The first arm"]],
      ["paired", ["The third arm", "The fourth arm", "The fifth arm"]],
      ["deep", []],
      ["queued", ["The fourth arm"]],
      ["inner", []],
      ["picked", ["The sixth arm"]],
    ] as const) {
      expect([name, ...readAt(name)]).toEqual([name, ...arms]);
      expect([name, ...seenAt(name)]).toEqual([name, ...arms]);
    }
  });

  it("ends the local of a choice in a block at the next choice, or at a block that holds one (I-1468, I-4054)", () => {
    const table = new Editor(GATED).table();
    const lines = ["The gate opens", "First pick", "The first pick", "Second pick", "The second pick starts", "The third pick", "Fourth pick", "The second pick ends", "Last pick", "The street empties"];
    const seenAt = (name: string) => lines.filter((line) => table.answer(name, GATED.indexOf(line)) === LOCAL_BY_NAME);
    expect(seenAt("shared")).toEqual(["First pick", "The first pick", "Second pick", "The second pick starts", "The third pick", "Fourth pick", "The second pick ends"]);
    expect(seenAt("first")).toEqual(["The first pick"]);
    expect(seenAt("second")).toEqual(["The second pick starts"]);
    expect(seenAt("third")).toEqual(["The third pick"]);
    expect(seenAt("last")).toEqual([]);
  });

  it.each(PICKED_IN_ARMS)("ends the local of a choice in an arm of a %s at the next choice or arm (I-4054)", (_, ...alternator) => {
    const text = pickedInArms(...alternator);
    const table = new Editor(text).table();
    const lines = ["First pick", "The first pick", "Second pick", "The second pick", "Third pick", "The third pick", "Fourth pick", "The fourth pick", "Last pick", "The last pick"];
    const seenAt = (name: string) => lines.filter((line) => table.answer(name, text.indexOf(line)) !== LOCAL_OUT_OF_SCOPE);
    expect(seenAt("offered")).toEqual(expect.arrayContaining(lines.slice(0, 6)));
    expect(seenAt("first")).toEqual(["The first pick"]);
    expect(seenAt("second")).toEqual(["The second pick"]);
    expect(seenAt("third")).toEqual(["The third pick"]);
    expect(seenAt("fourth")).toEqual(["The fourth pick"]);
  });

  it.each(PICKED_EDITS)("is carried over %s and back, around choices in arms (I-4054)", (_, find, insert) => {
    const text = pickedInArms("cycle", "|", "|");
    const editor = new Editor(text);
    const undo = editor.edit(find, insert);
    expect(editor.difference(unread)).toBe("");
    undo();
    expect(editor.text).toBe(text);
    expect(editor.difference(unread)).toBe("");
  });

  it("is carried over an edit above statements the converter did not reach (I-1468)", () => {
    const editor = new Editor(`store a = 0
scene s
  local a = 1
    Plain words here.
    a words here.
      function q(z)
    Plain words here.
      return a
    She waits {a} hours.
    Plain words here.
    return a
      local
`);
    const undo = editor.edit("    She waits {a} hours.", "else");
    expect(editor.difference(unread)).toBe("");
    undo();
    expect(editor.difference(unread)).toBe("");
  }, 120_000);

  it("is carried over an edit that joins two choose blocks and one that splits them again", () => {
    const option = (n: number) => `    + Pick ${n}.\n      & local picked_${n} = ${n}\n      A line of story goes here.\n`;
    const options = (from: number) => [0, 1, 2, 3].map((n) => option(from + n)).join("");
    const between = "  end\n  choose\n";
    const editor = new Editor(`scene street\n  choose\n${options(0)}${between}${options(4)}  end\nend\n`);
    const split = editor.edit(between, "");
    expect(editor.difference(unread)).toBe("");
    split();
    expect(editor.difference(unread)).toBe("");
  }, 120_000);

  it("answers for the restored script after a preview of an edit", () => {
    const editor = new Editor(SCRIPT);
    const before = answers(editor.table(), SCRIPT, 1);
    const snapshot = editor.registry.snapshot(URI, SCRIPT.indexOf("Quiet"))!;
    editor.edit("Quiet words here", "& local previewed = 1");
    expect(editor.difference(unread)).toBe("");
    editor.registry.restore(snapshot);
    editor.text = SCRIPT;
    expect(answers(editor.table(unread), SCRIPT, 1)).toBe(before);
    editor.edit("Tell me more", "Tell me everything");
    expect(editor.difference(unread)).toBe("");
  }, 120_000);

  it.each([
    ...[1, 2, 3, 4, 5, 6].map((seed) => [seed, "every kind of body", SCRIPT] as const),
    ...[7, 8, 9].map((seed) => [seed, "blocks of unchanged lines", RUNS] as const),
    ...[10, 11].map((seed) => [seed, "choices in blocks", GATED] as const),
    ...[12, 13].map((seed) => [seed, "alternators in blocks", ARMS] as const),
    ...[14, 15].map((seed) => [seed, "choices in arms", pickedInArms("cycle", "|", "|")] as const),
    ...[16, 17, 18, 19].map((seed) => [seed, "unclosed scenes", UNCLOSED] as const),
  ])("answers alike through random edits and undos, seed %i in %s", (seed, _, script) => {
    let state = Math.imul(seed, 0x9e3779b1);
    const random = (below: number) => {
      state = (state + 0x6d2b79f5) | 0;
      let mixed = Math.imul(state ^ (state >>> 15), state | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
    };
    const lines = script.split("\n").map((line) => `${line}\n`);
    const editor = new Editor(script);
    const undos: (() => unknown)[] = [];
    for (let n = 0; n < 40; n++) {
      const starts = [0, ...[...editor.text.matchAll(/\n/g)].map(({ index }) => index + 1)];
      const line = random(starts.length - 1);
      const from = starts[line]!;
      const to = starts[line + 1]!;
      const kind = random(6);
      if (kind === 0) undos.push(editor.replace(from, to, ""));
      else if (kind === 1) undos.push(editor.replace(from, from, lines[random(lines.length)]!));
      else if (kind === 2) undos.push(editor.replace(from, to, lines[random(lines.length)]!));
      else if (kind === 3) undos.push(editor.replace(to - 1, to - 1, " x"));
      else if (kind === 4) undos.push(editor.replace(from + random(to - from), to - 1, ""));
      else undos.pop()?.();
      expect(editor.difference(undefined, 11), `seed ${seed}, edit ${n}, kind ${kind}, line ${line + 1}`).toBe("");
    }
  }, 120_000);
});

describe("an incremental compile of an alternator above an unchanged closure (I-1468)", () => {
  const BASE = `store f = nil
scene start
  if true then
    Lead.
    cycle
    | local a = 1
      In.
    | Other.
    end
    Between one.
    Between two.
    & f = function() return a end
    After {tostring(f())} and {tostring(a)}.
  end
  & f = function() return a end
end
`;
  const EDITS: [name: string, edits: [before: string, after: string][]][] = [
    ["an arm's local renamed and named back", [["local a = 1", "local c = 1"], ["local c = 1", "local a = 1"]]],
    ["an arm's local removed and added back", [["local a = 1", "Gone."], ["Gone.", "local a = 4"]]],
    ["a local added to the other arm and removed", [["Other.", "local a = 2"], ["local a = 2", "Other."]]],
    ["a line between them changed, then the arm's local renamed", [["Between one", "Among one"], ["local a = 1", "local d = 1"]]],
    ["a local added above the alternator", [["Lead.", "local a = 8"]]],
  ];

  it.each(EDITS)("gives what a cold compile gives with %s", (_, edits) => {
    const session = programSession(BASE);
    for (const [before, changed] of edits) {
      const edited = programListing(session.edit(before, changed));
      expect(edited).toEqual(programListing(compileScript(session.text).program.chunks!));
    }
  });
});
