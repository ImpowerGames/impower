import { describe, expect, test, vi } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { SparkdownCompiler } from "../../src/compiler/classes/SparkdownCompiler";

const ROOT = "file:///proj/";
const MAIN = `${ROOT}main.sd`;

const quiet = <T>(fn: () => T): T => {
  const warn = console.warn;
  const error = console.error;
  const log = console.log;
  console.warn = () => {};
  console.error = () => {};
  console.log = () => {};
  try {
    return fn();
  } finally {
    console.warn = warn;
    console.error = error;
    console.log = log;
  }
};

const fixtureFiles = () =>
  [...buildPreviewFixture().files].map(([path, text]) => {
    const leaf = path.slice(path.lastIndexOf("/") + 1);
    const name = leaf.slice(0, leaf.lastIndexOf("."));
    const ext = leaf.slice(leaf.lastIndexOf(".") + 1);
    return ext === "svg"
      ? { uri: `${ROOT}${path}`, type: "image", name, ext, src: `/src/${path}`, data: text, version: 1 }
      : { uri: `${ROOT}${path}`, type: "script", name, ext, text, version: 1, languageId: "sparkdown" };
  });

const positionOf = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const editedSession = (find: string, by: string, first = false) => {
  const files = fixtureFiles();
  const main = (files.find((file) => file.uri === MAIN) as { text: string }).text;
  const compiler = new SparkdownCompiler();
  compiler.configure({ files: files as never });
  const compile = () => quiet(() => compiler.compile({ textDocument: { uri: MAIN } }).program);
  compile();
  const from = first ? main.indexOf(find) : main.lastIndexOf(find);
  expect(from).toBeGreaterThanOrEqual(0);
  compiler.updateDocument({
    textDocument: { uri: MAIN, version: 2 },
    contentChanges: [{ range: { start: positionOf(main, from), end: positionOf(main, from + find.length) }, text: by }],
  } as never);
  return { compiler, compile };
};

const restampedOffsets = (compiler: SparkdownCompiler, run: () => unknown): Set<number> => {
  const spy = vi.spyOn(compiler, "offsetDebugMetadata");
  try {
    run();
    return new Set(spy.mock.calls.map(([, lineNumberOffset]) => lineNumberOffset));
  } finally {
    spy.mockRestore();
  }
};

describe("a compile restamps only the chunks whose line offset moved (#3445)", () => {
  test("a one-word edit that keeps every line in place restamps only the chunk it edited", () => {
    const { compiler, compile } = editedSession("A CRASH of thunder.", "A CRASH of lightning.");
    expect(restampedOffsets(compiler, compile).size).toBe(1);
  });

  test("an edit that adds lines still restamps the chunks it moved", () => {
    const { compiler, compile } = editedSession(
      "The rain has not let up since noon.",
      "The rain has not let up since noon.\n\n  The lights go out.",
      true,
    );
    expect(restampedOffsets(compiler, compile).size).toBeGreaterThan(1);
  });
});
