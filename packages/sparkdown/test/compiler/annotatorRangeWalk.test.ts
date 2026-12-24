import { TreeCursor, type SyntaxNodeRef } from "@lezer/common";
import { describe, expect, it } from "vitest";
import { FormattingAnnotator } from "../../src/compiler/documents/annotators/FormattingAnnotator";
import {
  SparkdownCombinedAnnotator,
  type SparkdownAnnotators,
} from "../../src/compiler/documents/SparkdownCombinedAnnotator";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";
import { eachNodeTouching } from "../../src/compiler/syntax/cstTraversal";

const URI = "inmemory:///main.sd";

const MIDDLE = `scene edited
choose
  + Ask about the rain.
    hero:
      Quiet words here.
    & trust = trust + 41
  + Walk away.
    & trust = 77
end
end
`;

function script(scenes: number) {
  const padding = (name: string, count: number) =>
    Array.from({ length: count }, (_, n) =>
      [
        `scene ${name}_${n}`,
        `  The rain keeps falling on street ${n}.`,
        "hero:",
        `  Did you hear that, number ${n}?`,
        `& local seen_${n} = ${n} + 1`,
        "end",
        "",
      ].join("\n"),
    ).join("\n");
  return `store trust = 0\n\n${padding("before", scenes / 2)}\n${MIDDLE}\n${padding("after", scenes / 2)}`;
}

const ALL_ANNOTATORS = Object.keys(new SparkdownCombinedAnnotator().current) as (keyof SparkdownAnnotators)[];

function openRegistry(text: string, annotate: (keyof SparkdownAnnotators)[] = ["validations"]) {
  const registry = new SparkdownDocumentRegistry(annotate);
  registry.add({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  return registry;
}

type Counted = Record<string, (...args: unknown[]) => unknown>;

function siblingMovesOfAnEdit(
  scenes: number,
  counted: object = SparkdownCombinedAnnotator.prototype,
  method = "annotate",
  annotate?: (keyof SparkdownAnnotators)[],
) {
  const text = script(scenes);
  const registry = openRegistry(text, annotate);
  const before = text.slice(0, text.indexOf("Quiet")).split("\n");
  const line = before.length - 1;
  const character = before.at(-1)!.length;

  const cursor = TreeCursor.prototype as unknown as { sibling: (dir: number) => boolean };
  const owner = counted as Counted;
  const { sibling } = cursor;
  const original = owner[method]!;
  let counting = 0;
  let passes = 0;
  let moves = 0;
  cursor.sibling = function (dir) {
    if (counting > 0) moves++;
    return sibling.call(this, dir);
  };
  owner[method] = function (...args) {
    counting++;
    passes++;
    try {
      return original.apply(this, args);
    } finally {
      counting--;
    }
  };
  try {
    registry.update({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [
        { range: { start: { line, character }, end: { line, character: character + 3 } }, text: "Sil" },
      ],
    });
  } finally {
    cursor.sibling = sibling;
    owner[method] = original;
  }
  expect(passes).toBeGreaterThan(0);
  return moves;
}

describe("annotating an edit walks from the edited range (I-3516)", () => {
  it("steps over the same number of siblings in a short and a long script", () => {
    const short = siblingMovesOfAnEdit(20);
    expect(short).toBeGreaterThan(0);
    expect(siblingMovesOfAnEdit(640)).toBe(short);
  });
});

describe("formatting an edit looks for a one-line set around it (I-3522)", () => {
  it("steps over the same number of siblings in a short and a long script", () => {
    const formatting = (scenes: number) =>
      siblingMovesOfAnEdit(scenes, FormattingAnnotator.prototype, "enter", ALL_ANNOTATORS);
    expect(formatting(640)).toBe(formatting(20));
  });
});

describe("a walk that enters and leaves the nodes touching a range (I-3516)", () => {
  const text = script(6);
  const tree = openRegistry(text).tree(URI)!;

  type Walk = (
    from: number,
    to: number,
    enter: (ref: SyntaxNodeRef) => boolean | void,
    leave: (ref: SyntaxNodeRef) => void,
  ) => void;
  const iterate: Walk = (from, to, enter, leave) => tree.iterate({ from, to, enter, leave });
  const walk: Walk = (from, to, enter, leave) => eachNodeTouching(tree, from, to, enter, leave);

  const record = (run: Walk, from: number, to: number, declined?: string) => {
    const events: string[] = [];
    const label = (ref: SyntaxNodeRef) => `${ref.name} ${ref.from}-${ref.to}`;
    run(
      from,
      to,
      (ref) => {
        events.push(`enter ${label(ref)}`);
        return ref.name !== declined;
      },
      (ref) => void events.push(`leave ${label(ref)}`),
    );
    return events;
  };

  const middle = text.indexOf("Quiet words");
  const ranges: [label: string, from: number, to: number][] = [
    ["the start", 0, 5],
    ["the middle", middle, middle + 11],
    ["the end", text.length - 5, text.length],
    ["the whole script", 0, text.length],
    ["nothing at the start", 0, 0],
    ["nothing in the middle", middle, middle],
    ["nothing at the end", text.length, text.length],
    ["past the end", text.length + 1, text.length + 5],
  ];

  it.each(ranges)("visits %s as a whole-tree iteration does", (_, from, to) => {
    expect(record(walk, from, to)).toEqual(record(iterate, from, to));
  });

  it("visits every other range as a whole-tree iteration does", () => {
    for (let from = 0; from <= text.length; from += 13) {
      for (const to of [from, from + 1, from + 60]) {
        expect(record(walk, from, to), `${from} to ${to}`).toEqual(record(iterate, from, to));
      }
    }
  });

  it("neither walks into nor leaves a node its caller declines", () => {
    const whole = record(walk, 0, text.length);
    const block = whole.map((event) => event.split(" ")[1]!).find((name) => /Choose.*_content$/.test(name))!;
    const declined = record(walk, 0, text.length, block);
    expect(declined).toEqual(record(iterate, 0, text.length, block));
    expect(declined.length).toBeLessThan(whole.length);
    expect(declined.filter((event) => event.startsWith(`leave ${block} `))).toEqual([]);
  });
});
