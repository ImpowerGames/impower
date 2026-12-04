import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { CaseExistsError, caseFolder, listCases, readCase, writeCase } from "./caseFiles";
import { MAIN_FILE, type CorpusCase } from "./caseFormat";

const roots: string[] = [];

afterAll(() => {
  for (const root of roots) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

const AREA = "writes";

const caseOf = (text: string): CorpusCase => ({
  area: AREA,
  name: "a-case",
  marks: { area: AREA, layer: "story", recordedFrom: { file: "test/writes.test.ts", test: "writes" } },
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

const unlink = (link: string): void => {
  if (process.platform === "win32") {
    fs.rmdirSync(link);
  } else {
    fs.unlinkSync(link);
  }
};

const refusal = (root: string): string =>
  `${AREA}/a-case already has ${caseFolder(root, caseOf(""))}; delete that folder to write the case again.`;

describe("writing a case", () => {
  test("writes a case whose folder does not exist yet", () => {
    const root = freshRoot();
    writeCase(root, caseOf(START));
    expect(readCase(root, caseOf("")).project.get(MAIN_FILE)).toBe(START);
  });

  test("refuses a case whose folder exists, and leaves what is in it", () => {
    const root = freshRoot();
    writeCase(root, caseOf(START));
    expect(() => writeCase(root, caseOf("scene other\nend\n"))).toThrow(CaseExistsError);
    expect(() => writeCase(root, caseOf("scene other\nend\n"))).toThrow(refusal(root));
    expect(readCase(root, caseOf("")).project.get(MAIN_FILE)).toBe(START);
    const empty = freshRoot();
    fs.mkdirSync(caseFolder(empty, caseOf("")), { recursive: true });
    expect(() => writeCase(empty, caseOf(START))).toThrow(refusal(empty));
    expect(fs.readdirSync(caseFolder(empty, caseOf("")))).toEqual([]);
  });

  test("writes case.json last, so a write that fails leaves a folder the reader refuses", () => {
    const root = freshRoot();
    const overlong = `${"z".repeat(300)}.sd`;
    const withOverlong: CorpusCase = { ...caseOf(START), project: new Map([[MAIN_FILE, START], [overlong, START]]) };
    expect(() => writeCase(root, withOverlong)).toThrow();
    const folder = caseFolder(root, caseOf(""));
    expect(fs.existsSync(join(folder, "case.json"))).toBe(false);
    expect(() => readCase(root, caseOf(""))).toThrow(`${AREA}/a-case holds no case.json.`);
    expect(() => writeCase(root, caseOf(START))).toThrow(refusal(root));
  });

  test("refuses a linked area for writing, reading and listing alike, its target gone or not", () => {
    const root = freshRoot();
    const elsewhere = freshRoot();
    const plain = caseOf(START);
    writeCase(root, { ...plain, area: "plain", marks: { ...plain.marks, area: "plain" } });
    const area = join(root, "cases", AREA);
    fs.symlinkSync(elsewhere, area, "junction");
    const linked = `cases/${AREA} is a link, and the corpus holds only plain folders.`;
    expect(() => writeCase(root, caseOf(START))).toThrow(linked);
    expect(fs.readdirSync(elsewhere)).toEqual([]);
    expect(() => readCase(root, caseOf(""))).toThrow(linked);
    expect(() => listCases(root)).toThrow(linked);
    fs.rmdirSync(elsewhere);
    expect(() => listCases(root)).toThrow(linked);
    unlink(area);
    expect(listCases(root)).toEqual([{ area: "plain", name: "a-case" }]);
  });

  test("refuses to read a case that holds a link", () => {
    const root = freshRoot();
    const elsewhere = freshRoot();
    writeCase(root, caseOf(START));
    const inner = join(caseFolder(root, caseOf("")), "inner");
    fs.symlinkSync(elsewhere, inner, "junction");
    expect(() => readCase(root, caseOf(""))).toThrow(`cases/${AREA}/a-case/inner is a link, and the corpus holds only plain folders.`);
    unlink(inner);
  });

  test("refuses a case whose folder is a link, and writes nothing where it points", () => {
    const root = freshRoot();
    const elsewhere = freshRoot();
    const link = caseFolder(root, caseOf(""));
    fs.mkdirSync(join(root, "cases", AREA), { recursive: true });
    fs.symlinkSync(elsewhere, link, "junction");
    expect(() => writeCase(root, caseOf(START))).toThrow(refusal(root));
    expect(fs.readdirSync(elsewhere)).toEqual([]);
    if (process.platform === "win32") {
      fs.rmdirSync(link);
    } else {
      fs.unlinkSync(link);
    }
    expect(fs.existsSync(elsewhere)).toBe(true);
  });
});
