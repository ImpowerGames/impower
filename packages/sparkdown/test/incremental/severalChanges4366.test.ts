import { printTree } from "@impower/textmate-grammar-tree/src/tree/utils/printTree";
import { type ChangedRange, type Input, type Tree, TreeFragment } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { getParser } from "../compiler/grammarSnapshot";
import { parityEditor } from "../program/coldParity";
import { type Edit, reparsedSpan } from "./incremental";

interface Parsed {
  text: string;
  tree: Tree;
  fragments: readonly TreeFragment[];
}

const LINE = "Hello there, friend.\n";
const LONG = "A longer line of narration, long enough to pass the next line.\n";
const SOURCE = LINE.repeat(40);
const MIXED =
  "scene a(\n  x,\n)\n  @BOB\n  Hello {x} there.\n  * One -> b\n  - Two\nend\n^: Title\n[[show portrait bunny]]\n";

const lineStart = (line: number) => LINE.length * (line - 1);

const insertAt = (from: number, insert: string): Edit => ({ from, to: from, insert });

const lineByLine = (text: string): Input => ({
  length: text.length,
  lineChunks: true,
  read: (from, to) => text.slice(from, to),
  chunk: (from) => {
    const end = text.indexOf("\n", from);
    return text.slice(from, end < 0 ? text.length : Math.max(end, from + 1));
  },
});

function parseTo(
  text: string,
  fragments: readonly TreeFragment[],
  stopAt = text.length,
  rangeTo = text.length,
): Parsed {
  const parse = getParser().startParse(lineByLine(text), fragments, [{ from: 0, to: rangeTo }]);
  if (stopAt < text.length) {
    parse.stopAt(stopAt);
  }
  let tree: Tree | null = null;
  while (!tree) {
    tree = parse.advance();
  }
  return { text, tree, fragments: TreeFragment.addTree(tree, fragments, stopAt < text.length) };
}

function change(parsed: Parsed, edits: Edit[]): Parsed {
  let text = "";
  let pos = 0;
  const ranges: ChangedRange[] = edits.map(({ from, to, insert }) => {
    text += parsed.text.slice(pos, from);
    const fromB = text.length;
    text += insert;
    pos = to;
    return { fromA: from, toA: to, fromB, toB: text.length };
  });
  text += parsed.text.slice(pos);
  return { ...parsed, text, fragments: TreeFragment.applyChanges(parsed.fragments, ranges) };
}

const read = ({ text, fragments }: Parsed, stopAt?: number) => parseTo(text, fragments, stopAt);

const expectCold = ({ tree, text }: Parsed) => {
  expect(printTree(tree, text)).toBe(printTree(getParser().parse(text), text));
};

function randomNumbers(seed: number) {
  let state = seed;
  return (bound: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * bound);
  };
}

const PIECES = [
  "scene a\n",
  "branch b\n",
  "end\n",
  "  Hi.\n",
  "  * One\n",
  "choose\n",
  "-> a\n",
  "function f()\n",
  "  return 1\n",
  "if a then\n",
  "--[[\n",
  "]]\n",
  "\n",
  "x",
  "(",
  LINE,
  LONG,
];

describe("one edit that changes several places (I-4366)", () => {
  test.each([
    ["line 2 and line 20", [2, 20]],
    ["line 1 and line 20", [1, 20]],
    ["line 2, line 15 and line 30", [2, 15, 30]],
    ["line 20 and the last line", [20, 40]],
    ["line 2 and the last line", [2, 40]],
    ["line 20 and the end", [20, 41]],
  ])("a line added at %s gives the tree of a cold parse", (_name, lines) => {
    const edited = change(parseTo(SOURCE, []), lines.map((line) => insertAt(lineStart(line), LONG.repeat(3))));
    expectCold(read(edited));
    const { chunks } = parityEditor(SOURCE).edit(lines.map((line) => insertAt(lineStart(line), LONG.repeat(3))));
    expect(chunks).not.toBeNull();
  });

  test("text swapped for as much text at line 20 and in the last line gives the tree of a cold parse", () => {
    const comment = `-- ${"x".repeat(LINE.length - 4)}\n`;
    const swap = (line: number) => ({ from: lineStart(line), to: lineStart(line + 1), insert: comment });
    expectCold(read(change(parseTo(SOURCE, []), [swap(20), swap(40)])));
  });

  test("changes far from the top and from the end are read from the first of them to the last", () => {
    const edited = read(
      change(parseTo(SOURCE, []), [insertAt(lineStart(18), LONG), insertAt(lineStart(26), LONG)]),
    );
    expectCold(edited);
    const { from, to } = reparsedSpan(edited.tree)!;
    expect(from).toBeGreaterThanOrEqual(lineStart(15));
    expect(to).toBeLessThanOrEqual(lineStart(29) + 2 * LONG.length);
  });

  test("changes near the top leave the lines below the last of them unread", () => {
    const edited = read(
      change(parseTo(SOURCE, []), [insertAt(lineStart(2), LONG), insertAt(lineStart(20), LONG)]),
    );
    expectCold(edited);
    expect(reparsedSpan(edited.tree)!.to).toBeLessThanOrEqual(lineStart(23) + 2 * LONG.length);
  });

  test("text added at the end stays noticed when a later change comes before the next read", () => {
    const parsed = parseTo(SOURCE.trimEnd(), []);
    const appended = change(parsed, [insertAt(parsed.text.length, ` ${LONG}`)]);
    expectCold(read(change(appended, [insertAt(lineStart(20), LONG)])));
  });

  test("a change over all that a stopped read reached is noticed", () => {
    const edited = change(parseTo(SOURCE, []), [insertAt(lineStart(10), LONG), insertAt(lineStart(20), LONG)]);
    const stopped = read(edited, lineStart(2));
    const replaced = change(stopped, [{ from: 0, to: lineStart(8), insert: LONG.repeat(4) }]);
    expectCold(read(replaced));
  });

  test("a change where a stopped read ended is noticed when another comes above it", () => {
    const stopped = parseTo(SOURCE, [], lineStart(20) + 1);
    const end = stopped.tree.length;
    expect(SOURCE[end]).toBe("\n");
    expectCold(read(change(stopped, [insertAt(lineStart(10), LONG), { from: end, to: end + 1, insert: "" }])));
  });

  test("a change where a stopped read ended is noticed after another stopped read reused the lines above it", () => {
    const stopped = parseTo(SOURCE, [], lineStart(20) + 1);
    const edited = read(change(stopped, [insertAt(lineStart(5), LONG)]), lineStart(20) + LONG.length + 1);
    const end = edited.tree.length;
    expect(end).toBe(stopped.tree.length + LONG.length);
    const above = lineStart(10) + LONG.length;
    expectCold(read(change(edited, [insertAt(above, LONG), { from: end, to: end + 1, insert: "" }])));
  });

  test("a script cut off where a stopped read ended reads as a cold parse of what is left", () => {
    for (let stop = 1; stop < MIXED.length; stop++) {
      const stopped = parseTo(MIXED.padStart(MIXED.length + 130, "-- a\n"), [], 130 + stop);
      const end = stopped.tree.length;
      expectCold(read(change(stopped, [{ from: end, to: stopped.text.length, insert: "" }])));
    }
  });

  test("a script cut off where a stopped read ended, after another read of just that much, reads as a cold parse of what is left", () => {
    for (let stop = 1; stop < MIXED.length; stop++) {
      const stopped = parseTo(MIXED.padStart(MIXED.length + 130, "-- a\n"), [], 130 + stop);
      const end = stopped.tree.length;
      const again = parseTo(stopped.text, stopped.fragments, undefined, end);
      const fragments = TreeFragment.addTree(again.tree, [], true);
      expectCold(read(change({ ...again, fragments }, [{ from: end, to: stopped.text.length, insert: "" }])));
    }
  });

  test("a stopped read that reuses nothing below the change looks no further than the next line", () => {
    const source = `function f()\n${"  local v = 1\n".repeat(400)}end\n`;
    const from = source.indexOf("local");
    let parsed = change(parseTo(source, []), [insertAt(from, "--[[\n")]);
    for (let stop = 400; stop < parsed.text.length; stop += 400) {
      const input = lineByLine(parsed.text);
      let furthest = 0;
      const parse = getParser().startParse(
        {
          ...input,
          read: (start, end) => {
            furthest = Math.max(furthest, end);
            return input.read(start, end);
          },
        },
        parsed.fragments,
      );
      parse.stopAt(stop);
      let tree: Tree | null = null;
      while (!tree) {
        tree = parse.advance();
      }
      expect(furthest).toBeLessThan(tree.length + 40);
      parsed = { ...parsed, tree, fragments: TreeFragment.addTree(tree, parsed.fragments, true) };
    }
    expectCold(read(parsed));
  });

  test("a read never asks for text past the end of a script that ends in a carriage return", () => {
    const text = `${LINE}Bye.\r`;
    const input = lineByLine(text);
    let furthest = 0;
    getParser().parse({
      ...input,
      read: (start, end) => {
        furthest = Math.max(furthest, end);
        return input.read(start, end);
      },
    });
    expect(furthest).toBeLessThanOrEqual(text.length);
  });

  test("random edits of several places, some after stopped reads, finish as the tree of a cold parse", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const random = randomNumbers(seed);
      const piece = () => PIECES[random(PIECES.length)]!;
      let parsed = parseTo(Array.from({ length: 20 + random(30) }, piece).join(""), []);
      for (let step = 0; step < 4; step++) {
        const { length } = parsed.text;
        const places = [random(Math.min(120, length)), random(length + 1), random(length + 1)];
        const edits = [...new Set(places)].sort((a, b) => a - b).map((from) => insertAt(from, piece()));
        const edited = change(parsed, edits);
        parsed = read(edited, random(2) === 0 ? 1 + random(edited.text.length) : undefined);
      }
      expectCold(read(parsed));
    }
  });
});
