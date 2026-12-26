import { describe, expect, it } from "vitest";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import {
  describeRoot,
  MAIN_URI,
  programCompiler,
  reseedBinaryTable,
  rootChunks,
} from "./programHarness";

const SCENES = 6;
const LINES = 40;
const CHECKED = 32;

const quietly = <T>(run: () => T): T => {
  const { warn, error } = console;
  console.warn = console.error = () => {};
  try {
    return run();
  } finally {
    console.warn = warn;
    console.error = error;
  }
};

const posAt = (text: string, offset: number) => {
  const before = text.slice(0, offset).split("\n");
  return { line: before.length - 1, character: before.at(-1)!.length };
};

const story = (stores = 0): string => {
  const out: string[] = Array.from({ length: stores }, (_, i) => `store v${i} = ${i}`);
  for (let s = 0; s < SCENES; s += 1) {
    out.push(`scene S${s}`);
    for (let i = 0; i < LINES; i += 1) {
      out.push(`  Scene ${s} says line ${i}.`);
    }
    if (s === 2) {
      out.push("  choose");
      out.push("    + [Left]");
      for (let i = 0; i < 12; i += 1) {
        out.push(`      Left goes on, line ${i}.`);
      }
      out.push("    + [Right]");
      for (let i = 0; i < 12; i += 1) {
        out.push(`      Right goes on, line ${i}.`);
      }
      out.push("  then");
      out.push("  After the choice.");
      out.push("  end");
    }
    out.push("end");
    out.push("");
  }
  return out.join("\n");
};

const cold = (text: string): SparkProgram =>
  quietly(
    () => programCompiler({ [MAIN_URI]: text }, { seedBuiltinsIntoStory: true }).compile().program,
  );

const session = (initial = story()) => {
  const c = programCompiler({ [MAIN_URI]: initial }, { seedBuiltinsIntoStory: true });
  let text = initial;
  let version = 1;
  let program = quietly(() => c.compile()).program;
  const changeAt = (find: string, replace: string) => {
    const offset = text.indexOf(find);
    expect(offset, `"${find}" is in the script`).toBeGreaterThanOrEqual(0);
    return {
      next: text.slice(0, offset) + replace + text.slice(offset + find.length),
      change: {
        range: { start: posAt(text, offset), end: posAt(text, offset + find.length) },
        text: replace,
      },
    };
  };
  return {
    get root(): ProgramRoot {
      return program.chunks!;
    },
    get text() {
      return text;
    },
    get store() {
      return c.compiler.chunkStore!;
    },
    get build() {
      return c.compiler.lastProgramBuild!;
    },
    compiler: c.compiler,
    edit(find: string, replace: string): ProgramRoot {
      const { next, change } = changeAt(find, replace);
      version += 1;
      c.compiler.updateDocument({
        textDocument: { uri: MAIN_URI, version },
        contentChanges: [change],
      });
      text = next;
      program = quietly(() => c.compile()).program;
      return program.chunks!;
    },
    preview(find: string, replace: string): { root: ProgramRoot; text: string } {
      const { next, change } = changeAt(find, replace);
      const previewed = quietly(() =>
        c.compiler.previewCompile({
          textDocument: { uri: MAIN_URI, version },
          contentChanges: [change],
          root: { uri: MAIN_URI },
        } as never),
      );
      return { root: previewed.program!.chunks!, text: next };
    },
  };
};

const flowChunks = (root: ProgramRoot, name: string) => root.flowNamed(name)!.arrays.chunks;

const sharedChunks = (before: ProgramRoot, after: ProgramRoot) => {
  const held = new Set(rootChunks(before));
  return rootChunks(after).filter((chunk) => held.has(chunk)).length;
};

describe("an incremental compile skips statements carried unchanged", () => {
  it("re-walks only the edited scene and checks no carried statement again", () => {
    const s = session();
    const total = rootChunks(s.root).length;
    const before = s.root;
    const after = s.edit("Scene 4 says line 7.", "Scene 4 now says line 7.");
    expect(s.store.emittedLastBuild).toBe(1);
    expect(s.build.walked).toBeLessThanOrEqual(LINES + 2);
    expect(s.store.passesLastBuild.carriedChecks).toBeLessThanOrEqual(CHECKED);
    expect(flowChunks(after, "S4")).not.toBe(flowChunks(before, "S4"));
    expect(flowChunks(after, "S1")).toBe(flowChunks(before, "S1"));
    expect(sharedChunks(before, after)).toBe(total - 1);
    expect(describeRoot(after)).toEqual(describeRoot(cold(s.text).chunks!));
  });

  it("skips carried statements in a suggestion preview that follows only the first compile", () => {
    const s = session();
    const { root, text } = s.preview("Scene 3 says line 20.", "Scene 3 previews line 20.");
    expect(s.store.emittedLastBuild).toBe(1);
    expect(s.build.walked).toBeLessThanOrEqual(LINES + 2);
    expect(s.store.passesLastBuild.carriedChecks).toBeLessThanOrEqual(CHECKED);
    expect(describeRoot(root)).toEqual(describeRoot(cold(text).chunks!));
  });

  it("emits a changed, added, removed and reordered statement and rebuilds its sequence", () => {
    const s = session();
    const steps: [string, string][] = [
      ["Scene 1 says line 3.", "Scene 1 changed line 3."],
      ["  Scene 1 says line 9.\n", "  Scene 1 says line 9.\n  Scene 1 adds a line.\n"],
      ["  Scene 5 says line 30.\n", ""],
      [
        "  Scene 0 says line 4.\n  Scene 0 says line 5.\n",
        "  Scene 0 says line 5.\n  Scene 0 says line 4.\n",
      ],
    ];
    for (const [find, replace] of steps) {
      const before = s.root;
      const after = s.edit(find, replace);
      expect(s.store.emittedLastBuild, find).toBeLessThanOrEqual(1);
      expect(s.store.passesLastBuild.carriedChecks, find).toBeLessThanOrEqual(CHECKED);
      expect(describeRoot(after), find).toEqual(describeRoot(cold(s.text).chunks!));
      const scene = `S${find.match(/Scene (\d)/)![1]}`;
      expect(flowChunks(after, scene), find).not.toBe(flowChunks(before, scene));
    }
  });

  it("builds the cold root when an edit shifts the lines of every later scene", () => {
    const s = session();
    s.edit("  Scene 0 says line 1.\n", "  Scene 0 says line 1.\n  One more.\n  And another.\n");
    expect(describeRoot(s.root)).toEqual(describeRoot(cold(s.text).chunks!));
    s.edit("Scene 5 says line 2.", "Scene 5 tells line 2.");
    expect(s.store.emittedLastBuild).toBe(1);
    expect(s.store.passesLastBuild.carriedChecks).toBeLessThanOrEqual(CHECKED);
    expect(describeRoot(s.root)).toEqual(describeRoot(cold(s.text).chunks!));
  });

  it("carries unchanged story declarations and builds the cold root when one changes", () => {
    const s = session(story(6));
    s.edit("Scene 3 says line 8.", "Scene 3 tells line 8.");
    expect(s.store.emittedLastBuild).toBe(1);
    expect(s.store.passesLastBuild.carriedChecks).toBeLessThanOrEqual(CHECKED);
    expect(describeRoot(s.root)).toEqual(describeRoot(cold(s.text).chunks!));
    s.edit("store v2 = 2", "store v2 = 20");
    expect(describeRoot(s.root)).toEqual(describeRoot(cold(s.text).chunks!));
    s.edit("Scene 4 says line 1.", "Scene 4 tells line 1.");
    expect(s.store.emittedLastBuild).toBe(1);
    expect(s.store.passesLastBuild.carriedChecks).toBeLessThanOrEqual(CHECKED);
    expect(describeRoot(s.root)).toEqual(describeRoot(cold(s.text).chunks!));
  });

  it("carries declarations of several names and the fields of a define", () => {
    const s = session(
      [
        "store left, right = 1, 2",
        "define character.hero {",
        '  name = "Hero"',
        '  color = "red"',
        "}",
        story(),
      ].join("\n"),
    );
    s.edit("Scene 3 says line 8.", "Scene 3 tells line 8.");
    expect(s.store.emittedLastBuild).toBe(1);
    expect(s.store.passesLastBuild.carriedChecks).toBeLessThanOrEqual(CHECKED);
    expect(describeRoot(s.root)).toEqual(describeRoot(cold(s.text).chunks!));
    s.edit("store left, right = 1, 2", "store left, middle = 1, 2");
    expect(describeRoot(s.root)).toEqual(describeRoot(cold(s.text).chunks!));
    s.edit('color = "red"', 'color = "blue"');
    expect(describeRoot(s.root)).toEqual(describeRoot(cold(s.text).chunks!));
    s.edit("Scene 4 says line 1.", "Scene 4 tells line 1.");
    expect(s.store.emittedLastBuild).toBe(1);
    expect(s.store.passesLastBuild.carriedChecks).toBeLessThanOrEqual(CHECKED);
    expect(describeRoot(s.root)).toEqual(describeRoot(cold(s.text).chunks!));
  });

  it("still skips carried statements after a compile that failed before committing", () => {
    const s = session(story(3));
    const committed = s.store.current;
    s.edit("store v1 = 1", "store v1 = LIST_COUNT(1)");
    expect(s.store.current === committed).toBe(true);
    expect(s.store.passesLastBuild.carriedChecks).toBeLessThanOrEqual(CHECKED);
    const { root, text } = s.preview("LIST_COUNT(1)", "7");
    expect(s.store.passesLastBuild.carriedChecks).toBeLessThanOrEqual(CHECKED);
    expect(describeRoot(root)).toEqual(describeRoot(cold(text).chunks!));
    s.edit("LIST_COUNT(1)", "8");
    expect(s.store.current === committed).toBe(false);
    expect(s.store.passesLastBuild.carriedChecks).toBeLessThanOrEqual(CHECKED);
    expect(describeRoot(s.root)).toEqual(describeRoot(cold(s.text).chunks!));
  });

  it("checks carried statements again after the table is reseeded, then skips them", () => {
    const s = session(story(3));
    s.edit("Scene 1 says line 2.", "Scene 1 tells line 2.");
    const generation = s.store.table.generation;
    reseedBinaryTable(s.compiler);
    expect(s.store.table.generation).toBe(generation + 1);
    s.edit("Scene 2 says line 6.", "Scene 2 tells line 6.");
    expect(s.store.passesLastBuild.carriedChecks).toBeGreaterThan(CHECKED);
    expect(describeRoot(s.root)).toEqual(describeRoot(cold(s.text).chunks!));
    s.edit("Scene 5 says line 9.", "Scene 5 tells line 9.");
    expect(s.store.emittedLastBuild).toBe(1);
    expect(s.store.passesLastBuild.carriedChecks).toBeLessThanOrEqual(CHECKED);
    expect(describeRoot(s.root)).toEqual(describeRoot(cold(s.text).chunks!));
  });

  it("builds the cold root for edits and previews inside a choice block", () => {
    const s = session();
    s.edit("Left goes on, line 5.", "Left went on, line 5.");
    expect(s.store.emittedLastBuild).toBeLessThanOrEqual(2);
    expect(s.store.passesLastBuild.carriedChecks).toBeLessThanOrEqual(CHECKED);
    expect(describeRoot(s.root)).toEqual(describeRoot(cold(s.text).chunks!));
    const { root, text } = s.preview("Right goes on, line 9.", "Right went on, line 9.");
    expect(s.store.passesLastBuild.carriedChecks).toBeLessThanOrEqual(CHECKED);
    expect(describeRoot(root)).toEqual(describeRoot(cold(text).chunks!));
    s.edit("  After the choice.\n", "  After the choice.\n  Then more.\n");
    expect(describeRoot(s.root)).toEqual(describeRoot(cold(s.text).chunks!));
  });
});
