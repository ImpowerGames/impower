import { describe, expect, test } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import type { FastTier } from "../../src/compiler/documents/FastTier";
import { topLevelNodes } from "../../src/compiler/syntax/cstTraversal";
import { describeDiagnostic, FastTierCompiler } from "./luauSyntaxParity";

const ROOT = "file:///project/";
const MAIN = `${ROOT}main.sd`;

type Texts = Map<string, string>;

const quietly = <T>(run: () => T): T => {
  const { warn, error, log } = console;
  console.warn = console.error = console.log = () => {};
  try {
    return run();
  } finally {
    Object.assign(console, { warn, error, log });
  }
};

const compiled = (texts: Texts) => {
  const compiler = new FastTierCompiler();
  compiler.configure({
    files: [...texts].map(([uri, text]) => ({
      uri,
      type: "script",
      name: uri.slice(uri.lastIndexOf("/") + 1).replace(/\.sd$/, ""),
      ext: "sd",
      text,
      version: 1,
      languageId: "sparkdown",
    })),
  } as never);
  quietly(() => compiler.compile({ textDocument: { uri: MAIN } } as never));
  return compiler;
};

const fixture = (): Texts =>
  new Map(
    [...buildPreviewFixture().files].filter(([path]) => path.endsWith(".sd")).map(([path, text]) => [`${ROOT}${path}`, text as string]),
  );

const opened = (texts: Texts): FastTier => {
  const tier = compiled(texts).languageServerTier();
  for (const [uri, text] of texts) {
    tier.documents.add({ textDocument: { uri, languageId: "sparkdown", version: 1, text } });
  }
  return tier;
};

const reported = (tier: FastTier, uri: string) => tier.diagnostics(uri)!.diagnostics.map((d) => describeDiagnostic(uri, d)).sort();

const warmingAt = (tier: FastTier, uri: string): number => (tier.documents as any)._documentStates.get(uri).warming.at;

const replace = (tier: FastTier, texts: Texts, uri: string, find: string, by: string): number => {
  const document = tier.documents.get(uri)!;
  const text = document.getText();
  const from = text.lastIndexOf(find);
  expect(from, find).toBeGreaterThanOrEqual(0);
  const range = { start: document.positionAt(from), end: document.positionAt(from + find.length) };
  quietly(() => tier.documents.update({ textDocument: { uri, version: document.version + 1 }, contentChanges: [{ range, text: by }] }));
  texts.set(uri, text.slice(0, from) + by + text.slice(from + find.length));
  expect(tier.documents.get(uri)!.getText()).toBe(texts.get(uri));
  return from;
};

const slice = (tier: FastTier, uri: string, statements: number): boolean => {
  let left = statements;
  return tier.warm(uri, () => --left > 0);
};

const finish = (tier: FastTier, uri: string) => {
  let slices = 0;
  while (!slice(tier, uri, 1)) {
    slices += 1;
  }
  return slices;
};

describe("an opened script lowered in slices reports what a cold compile does (I-3582)", () => {
  const EDITS: [label: string, find: string, by: string][] = [
    ["a story word", "A CRASH of thunder.", "A CRASH of lightning."],
    ["an unfinished interpolation", "A CRASH of lightning.", "A CRASH of {1 +} lightning."],
    ["a portrait look", "[[hero_concerned:gloves]]", "[[hero_tired:gloves]]"],
    ["a function with an unused local and an unfinished value", "  end\nend\n", "  end\nend\n\nfunction tally_up()\n  local unused = 1\n  local n = 1 +\nend\n"],
    ["a statement outside every scene", "\nfunction tally_up()", "\nThe house is quiet.\n\nfunction tally_up()"],
    ["the closer of the last block", "  local n = 1 +\nend\n", "  local n = 1 +\n"],
    ["the closer put back", "  local n = 1 +\n", "  local n = 1 + 2\n  return n\nend\n"],
    ["the interpolation finished", "{1 +}", "{1 + 1}"],
  ];

  test("with each edit of a sequence typed between two of its slices, before or after the statements already lowered", () => {
    const texts = fixture();
    const landed = new Set<string>();
    for (const [index, [label, find, by]] of EDITS.entries()) {
      const tier = opened(texts);
      expect(tier.isReady(MAIN)).toBe(false);
      const statements = topLevelNodes(tier.documents.tree(MAIN)!).length;
      expect(slice(tier, MAIN, index % 2 === 0 ? 1 + index * 40 : statements - 3)).toBe(false);
      expect(tier.isWarming(MAIN)).toBe(true);
      const lowered = warmingAt(tier, MAIN);
      const from = replace(tier, texts, MAIN, find, by);
      landed.add(from < lowered ? "before" : "after");
      expect(tier.isReady(MAIN)).toBe(false);
      expect(finish(tier, MAIN)).toBeGreaterThan(0);
      expect(tier.isReady(MAIN)).toBe(true);
      expect(tier.isWarming(MAIN)).toBe(false);
      expect(reported(tier, MAIN), label).toEqual(compiled(texts).fastTierFor(MAIN));
    }
    expect([...landed].sort()).toEqual(["after", "before"]);
  }, 600_000);

  test("a request for the diagnostics while it is lowered in slices finishes the lowering first", () => {
    const texts = fixture();
    const tier = opened(texts);
    expect(slice(tier, MAIN, 5)).toBe(false);
    expect(reported(tier, MAIN)).toEqual(compiled(texts).fastTierFor(MAIN));
    expect(tier.isReady(MAIN)).toBe(true);
    expect(tier.isWarming(MAIN)).toBe(false);
  }, 600_000);

  test("a request for the annotator while the script is lowered in slices finishes the lowering first", () => {
    const texts = fixture();
    const tier = opened(texts);
    expect(slice(tier, MAIN, 5)).toBe(false);
    const { current } = tier.documents.annotator(MAIN, "compilations");
    expect(tier.isWarming(MAIN)).toBe(false);
    expect(current.compilations.current.size).toBe(opened(texts).documents.annotations(MAIN).compilations.size);
  }, 600_000);

  test("the script added again with other text while it is lowered in slices starts the slices again on the new text", () => {
    const texts = fixture();
    const tier = opened(texts);
    expect(slice(tier, MAIN, 50)).toBe(false);
    const document = tier.documents.get(MAIN)!;
    const text = `Hello there.\n\n${document.getText()}`;
    quietly(() => tier.documents.add({ textDocument: { uri: MAIN, languageId: "sparkdown", version: document.version + 1, text } }));
    texts.set(MAIN, text);
    expect(tier.isWarming(MAIN)).toBe(true);
    expect(warmingAt(tier, MAIN)).toBe(0);
    expect(finish(tier, MAIN)).toBeGreaterThan(0);
    expect(reported(tier, MAIN)).toEqual(compiled(texts).fastTierFor(MAIN));
  }, 600_000);

  test("the whole text replaced while it is lowered in slices starts the slices again without lowering the script in the edit", () => {
    const texts = fixture();
    const tier = opened(texts);
    expect(slice(tier, MAIN, 50)).toBe(false);
    const document = tier.documents.get(MAIN)!;
    const text = `Hello there.\n\n${document.getText()}`;
    const compilations = (tier.documents as any)._documentStates.get(MAIN).annotators.current.compilations;
    const enter = compilations.enter;
    let entered = 0;
    compilations.enter = function (...args: unknown[]) {
      entered += 1;
      return enter.apply(this, args);
    };
    try {
      quietly(() => tier.documents.update({ textDocument: { uri: MAIN, version: document.version + 1 }, contentChanges: [{ text }] }));
    } finally {
      compilations.enter = enter;
    }
    texts.set(MAIN, text);
    expect(entered).toBe(0);
    expect(tier.isWarming(MAIN)).toBe(true);
    expect(warmingAt(tier, MAIN)).toBe(0);
    expect(finish(tier, MAIN)).toBeGreaterThan(0);
    expect(tier.isReady(MAIN)).toBe(true);
    expect(reported(tier, MAIN)).toEqual(compiled(texts).fastTierFor(MAIN));
  }, 600_000);

  test("annotations read before the slices start report the whole lowering when read between two slices", () => {
    const texts = fixture();
    const tier = opened(texts);
    const annotations = tier.documents.annotations(MAIN);
    expect(slice(tier, MAIN, 5)).toBe(false);
    const read = annotations.compilations;
    expect(tier.isWarming(MAIN)).toBe(false);
    expect(tier.isReady(MAIN)).toBe(true);
    expect(read).toBe(tier.documents.annotations(MAIN).compilations);
    expect(reported(tier, MAIN)).toEqual(compiled(texts).fastTierFor(MAIN));
  }, 600_000);

  test("annotations read during the slices report the whole lowering after a snapshot of the script is restored", () => {
    const texts = fixture();
    const tier = opened(texts);
    expect(slice(tier, MAIN, 5)).toBe(false);
    const annotations = tier.documents.annotations(MAIN);
    const snapshot = tier.documents.snapshot(MAIN)!;
    expect(snapshot).toBeDefined();
    tier.documents.restore(snapshot);
    expect(tier.isWarming(MAIN)).toBe(true);
    const read = annotations.compilations;
    expect(tier.isWarming(MAIN)).toBe(false);
    expect(read).toBe(tier.documents.annotations(MAIN).compilations);
    expect(reported(tier, MAIN)).toEqual(compiled(texts).fastTierFor(MAIN));
  }, 600_000);

  test("annotations read during the slices report the whole lowering after a release", () => {
    const texts = fixture();
    const tier = opened(texts);
    expect(slice(tier, MAIN, 5)).toBe(false);
    const annotations = tier.documents.annotations(MAIN);
    tier.release(MAIN);
    const read = annotations.compilations;
    expect(read.size).toBeGreaterThan(0);
    expect(read).toBe(tier.documents.annotations(MAIN).compilations);
    expect(reported(tier, MAIN)).toEqual(compiled(texts).fastTierFor(MAIN));
  }, 600_000);

  test("a release while it is lowered in slices drops the slices, and the next request lowers it whole", () => {
    const texts = fixture();
    const tier = opened(texts);
    expect(slice(tier, MAIN, 5)).toBe(false);
    tier.release(MAIN);
    expect(tier.isWarming(MAIN)).toBe(false);
    expect(tier.isReady(MAIN)).toBe(false);
    expect(reported(tier, MAIN)).toEqual(compiled(texts).fastTierFor(MAIN));
    expect(tier.isReady(MAIN)).toBe(true);
  }, 600_000);
});
