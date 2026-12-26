import { type SyntaxNode, TreeCursor, type Tree } from "@lezer/common";
import { expect, it } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";

const URI = "inmemory:///main.sd";

const EDITED = `scene edited
choose
  + Ask about the rain.
    & local asked = 1
    hero:
      Quiet words here.
    & trust = trust + asked
  + Walk away.
    & trust = 77
then
  & local after = 2
  The rain goes on.
end
end
`;

function script(scenes: number) {
  const padding = (name: string) =>
    Array.from({ length: scenes / 2 }, (_, n) =>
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
  return `store trust = 0\n\n${padding("before")}\n${EDITED}\n${padding("after")}`;
}

function nodePrototypes(tree: Tree): object[] {
  const prototypes = new Set<object>();
  const cursor = tree.cursor();
  do {
    prototypes.add(Object.getPrototypeOf(cursor.node));
  } while (prototypes.size < 2 && cursor.next());
  return [...prototypes];
}

function longBlock(open: string[], close: string[], lines: number) {
  const padding = Array.from({ length: lines / 2 }, (_, n) =>
    n % 5 === 4 ? `    & trust = trust + ${n}` : `    The rain keeps falling on street ${n}.`,
  );
  return [
    "store trust = 0",
    "scene edited",
    "  & local before = 1",
    ...open,
    ...padding,
    "    Quiet words here.",
    ...padding,
    ...close,
    "end",
    "",
  ].join("\n");
}

function siblingMovesForLocals(text: string) {
  const registry = new SparkdownDocumentRegistry(["compilations"]);
  registry.add({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const before = text.slice(0, text.indexOf("Quiet")).split("\n");
  const line = before.length - 1;
  const character = before.at(-1)!.length;

  let moves = 0;
  const count = () => {
    if (/[\\/]bridge[\\/](?:bodyLocal|statementScopes)/.test(new Error().stack ?? "")) moves++;
  };
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 12;
  const cursor = TreeCursor.prototype as unknown as { sibling: (dir: number) => boolean };
  const { sibling } = cursor;
  cursor.sibling = function (dir) {
    count();
    return sibling.call(this, dir);
  };
  const getters = nodePrototypes(registry.tree(URI)!).map((prototype) => {
    const own = Object.getOwnPropertyDescriptor(prototype, "nextSibling")!;
    Object.defineProperty(prototype, "nextSibling", {
      ...own,
      get(this: SyntaxNode) {
        count();
        return own.get!.call(this);
      },
    });
    return () => Object.defineProperty(prototype, "nextSibling", own);
  });
  try {
    expect(getters).toHaveLength(2);
    registry.update({
      textDocument: { uri: URI, version: 2 },
      contentChanges: [
        { range: { start: { line, character }, end: { line, character: character + 3 } }, text: "Sil" },
      ],
    });
  } finally {
    cursor.sibling = sibling;
    for (const restore of getters) restore();
    Error.stackTraceLimit = limit;
  }
  return moves;
}

it("updates the locals of an edited line with the same work in a short and a long script (I-3481)", () => {
  const short = siblingMovesForLocals(script(20));
  expect(short).toBeGreaterThan(0);
  expect(siblingMovesForLocals(script(640))).toBe(short);
});

it.each([
  ["the `then` of a choose block", ["  choose", "    + Go", "      Gone.", "  then"], ["  end"]],
  ["a choice", ["  choose", "    + Go"], ["    + Stay", "  end"]],
  ["an `if` block", ["  if trust then"], ["  end"]],
  ["an `if` block with a choice", ["  choose", "    if trust then", "      + Go"], ["    end", "  end"]],
  ["a loop", ["  while trust do"], ["  end"]],
])("updates the locals of an edited line without reading the rest of %s again (I-1468)", (_, open, close) => {
  const short = siblingMovesForLocals(longBlock(open, close, 20));
  expect(short).toBeGreaterThan(0);
  expect(siblingMovesForLocals(longBlock(open, close, 100))).toBeLessThan(short + 20);
});
