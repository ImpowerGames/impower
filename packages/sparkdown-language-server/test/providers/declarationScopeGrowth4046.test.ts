import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { Tree, TreeBuffer } from "@lezer/common";
import { describe, expect, test } from "vitest";
import { getDeclarationScopes } from "../../src/utils/annotations/getDeclarationScopes";

const URI = "file:///growth.sd";
const SMALL = 60;
const TIMES = 4;

const repeat = (count: number, block: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => block(i)).join("");

const SHAPES: Record<string, { source: (count: number) => string; visible: (count: number) => string[] }> = {
  "top-level declarations and functions": {
    source: (count) =>
      repeat(count, (i) => `store g${i} = ${i}
const c${i} = ${i}
function f${i}(a${i}, b${i})
  local x${i} = a${i} + b${i}
  return x${i}
end
Line of dialogue ${i}.

`),
    visible: (count) => Array.from({ length: count }, (_, i) => `g${i}`),
  },
  "locals outside any scene": {
    source: (count) => repeat(count, (i) => `local x${i} = ${i}\nLine ${i}.\n\n`),
    visible: (count) => Array.from({ length: count }, (_, i) => `x${i}`),
  },
  "locals in one scene": {
    source: (count) => `scene s\n${repeat(count, (i) => `  local x${i} = ${i}\n  Line ${i}.\n`)}  Last.\nend\n`,
    visible: () => [],
  },
  "locals in one function": {
    source: (count) => `function f()\n${repeat(count, (i) => `  local x${i} = ${i}\n  print(x${i})\n`)}end\n`,
    visible: () => [],
  },
};

function countTreeReads(tree: Tree): () => number {
  let reads = 0;
  const counted = <T extends object>(items: T): T =>
    new Proxy(items, {
      get(target, key) {
        if (typeof key === "string" && /^[0-9]+$/.test(key)) reads += 1;
        return Reflect.get(target, key, target);
      },
    });
  const watched = new Set<Tree | TreeBuffer>();
  const watch = (part: Tree | TreeBuffer) => {
    if (watched.has(part)) return;
    watched.add(part);
    if (part instanceof TreeBuffer) {
      Object.defineProperty(part, "buffer", { value: counted(part.buffer) });
      return;
    }
    part.children.forEach(watch);
    Object.defineProperty(part, "children", { value: counted(part.children) });
  };
  watch(tree);
  return () => reads;
}

function build(source: string) {
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  documents.set({ textDocument: { uri: URI, text: source, version: 1, languageId: "sparkdown" } });
  const tree = documents.tree(URI)!;
  const annotations = documents.annotations(URI);
  const read = (from: number, to: number) => documents.get(URI)!.read(from, to);
  const reads = countTreeReads(tree);
  const scopes = getDeclarationScopes(new Map([[URI, { annotations, tree, read }]]), {
    uri: URI,
    offset: source.length,
  });
  return { reads: reads(), names: scopes[""]?.var ?? [] };
}

describe("the work to build the names in scope grows with the script's length", () => {
  test.each(Object.entries(SHAPES))("%s", (_, { source, visible }) => {
    const small = build(source(SMALL));
    const large = build(source(SMALL * TIMES));
    expect(small.names).toEqual(visible(SMALL));
    expect(large.names).toEqual(visible(SMALL * TIMES));
    expect(small.reads).toBeGreaterThan(SMALL);
    expect(large.reads / small.reads).toBeLessThan(TIMES * 1.25);
  });
});
