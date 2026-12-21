import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { CaseExistsError, deleteCase, listCases, readCase, writeCase } from "./caseFiles";
import { MAIN_FILE, type CorpusCase } from "./caseFormat";

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

const AREA = "writes";

const caseOf = (text: string, name = "a-case", area = AREA): CorpusCase => ({
  area,
  name,
  marks: { area, layer: "story", recordedFrom: { file: "test/writes.test.ts", test: "writes" } },
  project: new Map([[MAIN_FILE, text]]),
  edits: new Map(),
  steps: [{ op: "createVm" }],
  expected: [{ op: "createVm", ok: true, diagnostics: [] }],
});

const START = "scene start\nend\n";

const freshRoot = (): string => {
  const root = fs.mkdtempSync(join(tmpdir(), "corpus-writes-"));
  roots.push(root);
  return root;
};

const areaFile = (root: string, area = AREA): string => join(root, "cases", `${area}.jsonl`);

const refusal = `${AREA}/a-case is already in cases/${AREA}.jsonl; delete its lines to write the case again.`;

describe("writing a case", () => {
  test("writes a case into its area's file, which it makes when the area has none", () => {
    const root = freshRoot();
    writeCase(root, caseOf(START));
    expect(fs.readdirSync(join(root, "cases"))).toEqual([`${AREA}.jsonl`]);
    expect(readCase(root, caseOf("")).project.get(MAIN_FILE)).toBe(START);
  });

  test("puts a case among its area's cases in the order of their names, and leaves every other line and area as it was", () => {
    const root = freshRoot();
    writeCase(root, caseOf(START, "c-case"));
    writeCase(root, caseOf(START, "a-case", "other"));
    const other = fs.readFileSync(areaFile(root, "other"));
    const third = fs.readFileSync(areaFile(root), "utf8");
    writeCase(root, caseOf(START, "b-case"));
    writeCase(root, caseOf(START, "d-case"));
    writeCase(root, caseOf(START, "a-case"));
    expect(listCases(root)).toEqual([
      { area: "other", name: "a-case" },
      { area: AREA, name: "a-case" },
      { area: AREA, name: "b-case" },
      { area: AREA, name: "c-case" },
      { area: AREA, name: "d-case" },
    ]);
    expect(fs.readFileSync(areaFile(root, "other"))).toEqual(other);
    expect(fs.readFileSync(areaFile(root), "utf8")).toContain(third);
    expect(fs.readdirSync(join(root, "cases")).sort()).toEqual(["other.jsonl", `${AREA}.jsonl`]);
  });

  test("refuses a case its area already holds, and leaves the area's file as it was", () => {
    const root = freshRoot();
    writeCase(root, caseOf(START));
    const before = fs.readFileSync(areaFile(root));
    expect(() => writeCase(root, caseOf("scene other\nend\n"))).toThrow(CaseExistsError);
    expect(() => writeCase(root, caseOf("scene other\nend\n"))).toThrow(refusal);
    expect(fs.readFileSync(areaFile(root))).toEqual(before);
  });

  test("writes nothing for a case the reader would refuse", () => {
    const root = freshRoot();
    writeCase(root, caseOf(START, "b-case"));
    const before = fs.readFileSync(areaFile(root));
    const wrong: CorpusCase = { ...caseOf(START), project: new Map([[MAIN_FILE, START], ["wrong//path.sd", START]]) };
    expect(() => writeCase(root, wrong)).toThrow("writes/a-case names a file wrong//path.sd, which is not a portable path.");
    expect(fs.readFileSync(areaFile(root))).toEqual(before);
    expect(fs.readdirSync(join(root, "cases"))).toEqual([`${AREA}.jsonl`]);
  });

  test("deletes a case's lines, and the area's file with its last case", () => {
    const root = freshRoot();
    writeCase(root, caseOf(START, "a-case"));
    writeCase(root, caseOf(START, "b-case"));
    deleteCase(root, caseOf("", "a-case"));
    expect(listCases(root)).toEqual([{ area: AREA, name: "b-case" }]);
    expect(() => deleteCase(root, caseOf("", "a-case"))).toThrow(`The corpus holds no case ${AREA}/a-case.`);
    deleteCase(root, caseOf("", "b-case"));
    expect(fs.readdirSync(join(root, "cases"))).toEqual([]);
  });

  test("refuses a linked cases folder for writing, reading and listing alike, its target gone or not", () => {
    const root = freshRoot();
    const elsewhere = freshRoot();
    fs.symlinkSync(elsewhere, join(root, "cases"), "junction");
    const linked = "cases is a link, and the corpus holds only plain folders and files.";
    expect(() => writeCase(root, caseOf(START))).toThrow(linked);
    expect(fs.readdirSync(elsewhere)).toEqual([]);
    expect(() => readCase(root, caseOf(""))).toThrow(linked);
    expect(() => listCases(root)).toThrow(linked);
    fs.rmdirSync(elsewhere);
    expect(() => listCases(root)).toThrow(linked);
    if (process.platform === "win32") {
      fs.rmdirSync(join(root, "cases"));
    } else {
      fs.unlinkSync(join(root, "cases"));
    }
    expect(listCases(root)).toEqual([]);
  });
});
