import { SparkdownDocumentRegistry } from "@impower/sparkdown/src/compiler/documents";
import { Tree, TreeBuffer } from "@lezer/common";
import { describe, expect, test, vi } from "vitest";
import type { SparkdownLanguageServerWorkspace } from "../../src/classes/SparkdownLanguageServerWorkspace";
import { referenceBindings } from "../../src/utils/annotations/referenceBindings";
import { getFileReferences } from "../../src/utils/providers/getFileReferences";
import { getReferences } from "../../src/utils/providers/getReferences";
import { getRenameEdits } from "../../src/utils/providers/getRenameEdits";

const URI = "file:///growth.sd";
const IMAGE = "file:///harbor.png";
const SMALL = 40;
const TIMES = 4;

vi.setConfig({ testTimeout: 200_000 });

const repeat = (count: number, block: (i: number) => string) =>
  Array.from({ length: count }, (_, i) => block(i)).join("");

interface Shape {
  small?: number;
  source: (count: number) => string;
  found: (count: number) => number;
}

const SHAPES: Record<string, Shape> = {
  "a name used many times at the top level": {
    source: (count) => `local target = 0\n${repeat(count, () => "target = target + 1\nLine.\n\n")}`,
    found: (count) => 1 + 2 * count,
  },
  "a name used once at the top level": {
    source: (count) =>
      `local target = 0\nother = target\n${repeat(count, (i) => `local y${i} = ${i}\nLine ${i}.\n\n`)}`,
    found: () => 2,
  },
  "a name used many times in a function": {
    small: 16,
    source: (count) => `function f()\n  local target = 0\n${repeat(count, () => "  target = target + 1\n")}end\n`,
    found: (count) => 1 + 2 * count,
  },
  "a name used once in a function": {
    small: 16,
    source: (count) =>
      `function f()\n  local target = 0\n  print(target)\n${repeat(count, (i) => `  local y${i} = ${i}\n  print(y${i})\n`)}end\n`,
    found: () => 2,
  },
  "a name used many times in a loop": {
    small: 16,
    source: (count) =>
      `function f()\n  local target = 0\n  for i = 1, 3 do\n${repeat(count, () => "    target = target + i\n")}  end\nend\n`,
    found: (count) => 1 + 2 * count,
  },
  "a loop's own variable": {
    small: 16,
    source: (count) => `function f()\n  for target = 1, 3 do\n${repeat(count, () => "    print(target)\n")}  end\nend\n`,
    found: (count) => 1 + count,
  },
  "a name declared again many times in a function": {
    small: 16,
    source: (count) =>
      `function f()\n  local target = 0\n  print(target)\n${repeat(count, (i) => `  local target = ${i}\n  print(target)\n`)}end\n`,
    found: () => 2,
  },
  "a name read many times after until": {
    small: 16,
    source: (count) =>
      `function f()\n  repeat\n    local target = 0\n${repeat(count, (i) => `    print(${i})\n`)}  until done(target${repeat(count, () => ", target")})\nend\n`,
    found: (count) => 2 + count,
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

function open(source: string) {
  const documents = new SparkdownDocumentRegistry(["characters", "declarations", "references"]);
  documents.set({ textDocument: { uri: URI, text: source, version: 1, languageId: "sparkdown" } });
  const tree = documents.tree(URI)!;
  const document = documents.get(URI)!;
  const workspace = {
    document: (uri: string) => documents.get(uri),
    tree: (uri: string) => documents.tree(uri),
    annotations: (uri: string) => documents.annotations(uri),
    uris: () => [URI],
    compilerConfig: undefined,
    findFiles: () => [],
    findFontFamilyFiles: () => [],
    getFileName: () => "harbor",
    getFileType: () => "image",
  } as unknown as SparkdownLanguageServerWorkspace;
  return { document, tree, workspace, reads: countTreeReads(tree) };
}

const REQUESTS: Record<string, (source: string) => { found: number; reads: number }> = {
  "find references": (source) => {
    const { document, tree, workspace, reads } = open(source);
    const { references } = getReferences(
      document,
      tree,
      undefined,
      workspace,
      document.positionAt(source.indexOf("target")),
      { searchOtherFiles: true, includeDeclaration: true, includeInterdependent: true, includeLinks: true },
    );
    return { found: references?.length ?? 0, reads: reads() };
  },
  rename: (source) => {
    const { document, tree, workspace, reads } = open(source);
    const position = document.positionAt(source.indexOf("target"));
    const edits = getRenameEdits(undefined, document, tree, undefined, workspace, "renamed", position);
    return { found: edits?.changes?.[URI]?.length ?? 0, reads: reads() };
  },
};

const expectGrowthWithLength = (request: (source: string) => { found: number; reads: number }, shape: Shape) => {
  const count = shape.small ?? SMALL;
  const small = request(shape.source(count));
  const large = request(shape.source(count * TIMES));
  expect(small.found).toBe(shape.found(count));
  expect(large.found).toBe(shape.found(count * TIMES));
  expect(small.reads).toBeGreaterThan(count);
  expect(large.reads / small.reads).toBeLessThan(TIMES * 1.25);
};

describe.each(Object.entries(REQUESTS))("the work to %s on a local grows with the script's length", (_, request) => {
  test.each(Object.entries(SHAPES))("%s", (_, shape) => {
    expectGrowthWithLength(request, shape);
  });

  test.each(["at the top level", "in a function"])("a name used once costs no more than one used many times %s", (place) => {
    const once = SHAPES[`a name used once ${place}`]!;
    const many = SHAPES[`a name used many times ${place}`]!;
    const count = (once.small ?? SMALL) * TIMES;
    expect(request(once.source(count)).reads).toBeLessThan(request(many.source(count)).reads);
  });
});

test("the work to bind every name in a function of many locals grows with the script's length", () => {
  expectGrowthWithLength(
    (source) => {
      const { workspace, reads } = open(source);
      const bindingAt = referenceBindings(workspace);
      const names = [...source.matchAll(/\by\d+/g)];
      const found = names.filter(({ index }) => bindingAt(URI, index, undefined) !== undefined).length;
      return { found, reads: reads() };
    },
    {
      small: 16,
      source: (count) => `function f()\n${repeat(count, (i) => `  local y${i} = ${i}\n  print(y${i})\n`)}end\n`,
      found: (count) => 2 * count,
    },
  );
});

test("the work to find an image's uses grows with the script's length", () => {
  expectGrowthWithLength(
    (source) => {
      const { workspace, reads } = open(source);
      const found = getFileReferences(workspace, undefined, IMAGE)?.references.length ?? 0;
      return { found, reads: reads() };
    },
    { source: (count) => repeat(count, (i) => `[[show backdrop harbor]]\nLine ${i}.\n\n`), found: (count) => count },
  );
});
