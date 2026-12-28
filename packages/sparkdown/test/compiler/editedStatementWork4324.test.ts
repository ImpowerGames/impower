import { TreeCursor, type SyntaxNode, type Tree } from "@lezer/common";
import { afterEach, expect, it } from "vitest";
import { SparkdownDocumentRegistry } from "../../src/compiler/documents/SparkdownDocumentRegistry";

const URI = "inmemory:///main.sd";

const EDITS = {
  "a store declaration": 'store text = "{trust} words" and 10\n',
  "a line of dialogue": "scene edited\n  hero:\n    She counts 10.\n  -> DONE\n  After it.\nend\n",
  "statements of a scene":
    "scene edited\n  & local a = 10\n  & trust = a - 2\n  repeat\n    trust += 1\n  until trust > 9\n  -> DONE\n  After it.\nend\n",
  "a function": "function edited(n)\n  local x = 10\n  if x then return n - 1 end\n  return -x\nend\n",
  "a define": 'define character.edited {\n  size = 10\n  link = color.red\n  names = { "a", "b" }\n}\n',
};

const ANNOTATORS = ["validations", "references", "declarations", "formatting"] as const;

function scenes(name: string, count: number): string {
  return Array.from(
    { length: count },
    (_, n) => `scene ${name}_${n}\n  The rain keeps falling on street ${n}.\n& local seen_${n} = ${n} + 1\nend\n`,
  ).join("\n");
}

function nodePrototypes(tree: Tree): object[] {
  const prototypes = new Set<object>();
  const cursor = tree.cursor();
  do {
    prototypes.add(Object.getPrototypeOf(cursor.node));
  } while (prototypes.size < 2 && cursor.next());
  return [...prototypes];
}

const restores: (() => void)[] = [];

afterEach(() => {
  for (const restore of restores.splice(0)) restore();
});

function countSiblingMoves(tree: Tree): () => number {
  let moves = 0;
  const cursor = TreeCursor.prototype as unknown as { sibling: (dir: number) => boolean };
  const { sibling } = cursor;
  cursor.sibling = function (dir) {
    moves++;
    return sibling.call(this, dir);
  };
  restores.push(() => (cursor.sibling = sibling));
  for (const prototype of nodePrototypes(tree)) {
    for (const name of ["nextSibling", "prevSibling"]) {
      const own = Object.getOwnPropertyDescriptor(prototype, name)!;
      Object.defineProperty(prototype, name, {
        ...own,
        get(this: SyntaxNode) {
          moves++;
          return own.get!.call(this);
        },
      });
      restores.push(() => Object.defineProperty(prototype, name, own));
    }
  }
  return () => moves;
}

function movesForEdit(annotator: (typeof ANNOTATORS)[number], edited: string, padding: number): number {
  const head = `store trust = 0\n\n${scenes("before", padding)}\n`;
  const text = `${head}${edited}\n${scenes("after", padding)}`;
  const before = (head + edited.slice(0, edited.indexOf("10"))).split("\n");
  const start = { line: before.length - 1, character: before.at(-1)!.length };
  const registry = new SparkdownDocumentRegistry([annotator]);
  registry.add({ textDocument: { uri: URI, text, version: 1, languageId: "sparkdown" } });
  const moves = countSiblingMoves(registry.tree(URI)!);
  registry.update({
    textDocument: { uri: URI, version: 2 },
    contentChanges: [{ range: { start, end: { ...start, character: start.character + 1 } }, text: "3" }],
  });
  const counted = moves();
  for (const restore of restores.splice(0)) restore();
  return counted;
}

it.each(ANNOTATORS.flatMap((annotator) => Object.keys(EDITS).map((edit) => [annotator, edit] as const)))(
  "the %s of %s are read again without walking the rest of the script",
  (annotator, edit) => {
    const edited = EDITS[edit as keyof typeof EDITS];
    const short = movesForEdit(annotator, edited, 10);
    expect(short).toBeGreaterThan(0);
    expect(movesForEdit(annotator, edited, 100)).toBeLessThan(short + 20);
  },
);
