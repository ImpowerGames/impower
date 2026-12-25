import { describe, expect, it } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { readParts } from "../../src/compiler/syntax/rootLocalParts";
import { RootLocals, rootLocalsOf } from "../../src/compiler/syntax/rootLocals";
import { topLevelNodes } from "../../src/compiler/syntax/cstTraversal";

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
    + (waiting) Wait for the boat.
      & local waited = 14
  then (aboard)
    The boat leaves with {boats} aboard.
  end
end
`;

const unread = () => {
  throw new Error("the table was read from the syntax tree instead of carried over the edit");
};

const names = (text: string) => [...new Set(text.match(/[A-Za-z_]\w*/g) ?? []), "absent"];

function answers(table: RootLocals, text: string, step: number): string {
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
          table.answerIgnoringBlocks(name, at),
          table.declarationOf(name, at),
          table.declared(name, at),
          table.blockLocal(name, at),
          table.bindingPaths(name, at),
        ].join(" "),
      );
    }
  }
  return lines.join("\n");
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

  table(read = (from: number, to: number) => this.text.slice(from, to)) {
    return rootLocalsOf(this.tree(), read);
  }

  scratch() {
    return new RootLocals(readParts(topLevelNodes(this.tree()), (from, to) => this.text.slice(from, to)));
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

  difference(read?: () => string, step = 1) {
    return firstDifference(answers(this.table(read), this.text, step), answers(this.scratch(), this.text, step));
  }
}

const EDITS: [label: string, find: string, insert: string][] = [
  ["dialogue inside a choose block", "Quiet words here", "Loud words here, at last"],
  ["dialogue inside a nested choose block", "Tell me more", "No"],
  ["dialogue inside a then clause", "So that was it", "So that was all of it"],
  ["dialogue inside a loop", "Counting", "Still counting"],
  ["dialogue inside a block nested in a loop", "More than one", "Two"],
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
  ["a removed label of a choice", "+ (waiting) Wait", "+ Wait"],
  ["a removed label of a then clause", "then (aboard)", "then"],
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

  it.each([1, 2, 3, 4, 5, 6])("answers alike through random edits and undos, seed %i", (seed) => {
    let state = Math.imul(seed, 0x9e3779b1);
    const random = (below: number) => {
      state = (state + 0x6d2b79f5) | 0;
      let mixed = Math.imul(state ^ (state >>> 15), state | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
    };
    const lines = SCRIPT.split("\n").map((line) => `${line}\n`);
    const editor = new Editor(SCRIPT);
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
