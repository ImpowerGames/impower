import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { packCorpus } from "../../scripts/packCorpus.ts";
import { loadProgram, loadProgramUpdate } from "../../src/program/loadProgram";
import { listCases, writeCase } from "./caseFiles";
import { MAIN_FILE, type CorpusCase, type Files, type Step } from "./caseFormat";
import { CasePlayer } from "./CasePlayer";
import { CaseProgram } from "./CaseProgram";
import { CORPUS_ROOT } from "./corpusRoot";

const scratch = mkdtempSync(join(tmpdir(), "corpus-pack-"));

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const project = (...lines: string[]): Files => new Map([[MAIN_FILE, `${lines.join("\n")}\n`]]);

const recorded = (
  name: string,
  files: Files,
  edits: ReadonlyMap<string, Files>,
  steps: readonly Step[],
): CorpusCase => {
  const player = new CasePlayer(new CaseProgram(files), edits);
  return {
    area: "packing",
    name,
    marks: { area: "packing", layer: "story" },
    project: files,
    edits,
    steps,
    expected: steps.map((step) => player.play(step)),
  };
};

const bytesOf = (...path: string[]): Uint8Array => new Uint8Array(readFileSync(join(...path)));

describe("the packed-program command", () => {
  const corpusRoot = join(scratch, "corpus");
  const buildRoot = join(scratch, "build");
  const before = project("store count = 1", "scene start", "  Count {count}.", "  Again.", "end");
  const after = project("store count = 1", "scene start", "  Count {count}.", "  Once more.", "end");

  beforeAll(() => {
    writeCase(
      corpusRoot,
      recorded("plays", project("scene start", "  Hello.", "end"), new Map(), [
        { op: "createVm" },
        { op: "run" },
      ]),
    );
    writeCase(
      corpusRoot,
      recorded("edits", before, new Map([["reworded", after]]), [
        { op: "createVm" },
        { op: "run" },
        { op: "setProgram", edit: "reworded" },
        { op: "run" },
      ]),
    );
  });

  test("writes each case's packed program, and the packed update of each edit step, beside their positions", () => {
    mkdirSync(join(buildRoot, "packing", "gone"), { recursive: true });
    writeFileSync(join(buildRoot, "packing", "gone", "program.bin"), "stale");

    expect(packCorpus(corpusRoot, buildRoot)).toEqual({ cases: 2, updates: 1 });

    expect(existsSync(join(buildRoot, "packing", "gone"))).toBe(false);
    const plays = loadProgram(bytesOf(buildRoot, "packing", "plays", "program.bin"));
    expect(plays.flowNamed("start")).toBeDefined();
    const edited = loadProgramUpdate(
      loadProgram(bytesOf(buildRoot, "packing", "edits", "program.bin")),
      bytesOf(buildRoot, "packing", "edits", "update-3.bin"),
    );
    expect(edited.flowNamed("start")).toBeDefined();
  });

  test("gives the position of every address of a program, as the records write it", () => {
    const positions = JSON.parse(
      readFileSync(join(buildRoot, "packing", "edits", "update-3.positions.json"), "utf8"),
    ) as Record<string, string>;
    const program = new CaseProgram(before);
    program.edit(after);
    expect(positions).toEqual(program.positions());
    expect(Object.keys(positions).length).toBeGreaterThan(0);
    for (const [address, position] of Object.entries(positions)) {
      expect(address).toMatch(/^[0-9]+$/);
      expect(position).toMatch(/^main\.sd:[1-9][0-9]*:[1-9][0-9]*$/);
    }
    expect(Object.values(positions)).toContain("main.sd:4:1");
  });

  test("writes a program that loads for every case of the corpus", () => {
    const build = join(scratch, "whole");
    const cases = listCases(CORPUS_ROOT);
    expect(packCorpus(CORPUS_ROOT, build).cases).toBe(cases.length);
    for (const { area, name } of cases) {
      loadProgram(bytesOf(build, area, name, "program.bin"));
      expect(existsSync(join(build, area, name, "program.positions.json"))).toBe(true);
    }
  });
});
