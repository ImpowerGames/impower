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
  const spy = vi.spyOn(
    (compiler as unknown as { _story: { offsetDebugMetadata: (dm: unknown, offset: number, version: number) => void } })._story,
    "offsetDebugMetadata",
  );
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

  test("after one-word edits, a rolled-back preview and a line-adding edit, every source position matches a cold compile", () => {
    const withText = (text: string) => fixtureFiles().map((file) => (file.uri === MAIN ? { ...file, text } : file));
    const original = (fixtureFiles().find((file) => file.uri === MAIN) as { text: string }).text;
    let text = original.replace("\n  choose\n", "\n  -> nowhere_3445\n\n  choose\n");
    expect(text).not.toBe(original);
    const compiler = new SparkdownCompiler();
    compiler.configure({ files: withText(text) as never });
    const compile = () => quiet(() => compiler.compile({ textDocument: { uri: MAIN } }).program);
    compile();
    let version = 1;
    const changeOf = (find: string, by: string, first: boolean) => {
      const from = first ? text.indexOf(find) : text.lastIndexOf(find);
      expect(from).toBeGreaterThanOrEqual(0);
      return { from, change: { range: { start: positionOf(text, from), end: positionOf(text, from + find.length) }, text: by } };
    };
    const edit = (find: string, by: string, first = false) => {
      const { from, change } = changeOf(find, by, first);
      version += 1;
      compiler.updateDocument({ textDocument: { uri: MAIN, version }, contentChanges: [change] } as never);
      text = text.slice(0, from) + by + text.slice(from + find.length);
      return compile();
    };
    const preview = (find: string, by: string, first = false) => {
      const { change } = changeOf(find, by, first);
      quiet(() =>
        compiler.previewCompile({ root: { uri: MAIN }, textDocument: { uri: MAIN, version }, contentChanges: [change] } as never),
      );
    };
    edit("A CRASH of thunder.", "A CRASH of lightning.");
    preview("The rain has not let up since noon.", "The rain has not let up since noon.\n\n  The lights go out.", true);
    edit("The rain has not let up since noon.", "The rain has not let up since noon.\n\n  The lights go out.", true);
    const incremental = edit("A CRASH of lightning.", "A CRASH of hail.");

    const cold = new SparkdownCompiler();
    cold.configure({ files: withText(text) as never });
    const fresh = quiet(() => cold.compile({ textDocument: { uri: MAIN } }).program);

    const lineCount = text.split("\n").length;
    const positions = (program: typeof fresh) => ({
      lines: Array.from({ length: lineCount }, (_, line) => {
        const address = program.chunks!.addressAt(MAIN, line);
        return address === undefined ? null : program.chunks!.locationOf(address);
      }),
      scenes: program.sceneLocations,
      branches: program.branchLocations,
      knots: program.knotLocations,
      labels: program.labelLocations,
      functions: program.functionLocations,
      flowEnds: program.flowEnds,
      diagnostics: (program.diagnostics?.[MAIN] ?? []).map((d) => [d.range, typeof d.message === "string" ? d.message : d.message.value]),
    });
    const expected = positions(fresh);
    expect(expected.lines.filter((location) => location !== null).length).toBeGreaterThan(20);
    expect(expected.diagnostics.filter(([, message]) => String(message).includes("nowhere_3445"))).toHaveLength(1);
    expect(JSON.stringify(positions(incremental))).toBe(JSON.stringify(expected));
  });
});
