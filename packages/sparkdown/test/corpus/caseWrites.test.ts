import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test, vi } from "vitest";
import { readCase, writeCase } from "./caseFiles";
import { MAIN_FILE, type CorpusCase } from "./caseFormat";

const publishing = vi.hoisted(() => ({ fail: false }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    renameSync: (from: fs.PathLike, to: fs.PathLike) => {
      if (publishing.fail && String(from).includes(".writing-")) {
        throw new Error("The file system refused the rename.");
      }
      actual.renameSync(from, to);
    },
  };
});

const corpusRoot = fs.mkdtempSync(join(tmpdir(), "corpus-writes-"));

afterAll(() => {
  fs.rmSync(corpusRoot, { recursive: true, force: true });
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

const besideCase = (): string[] => fs.readdirSync(join(corpusRoot, "cases", AREA)).sort();

describe("publishing a case", () => {
  test("keeps the old case whole when the new one cannot be moved into place", () => {
    writeCase(corpusRoot, caseOf("scene start\nend\n"));
    publishing.fail = true;
    try {
      expect(() => writeCase(corpusRoot, caseOf("scene other\nend\n"))).toThrow("The file system refused the rename.");
    } finally {
      publishing.fail = false;
    }
    expect(readCase(corpusRoot, caseOf("")).project.get(MAIN_FILE)).toBe("scene start\nend\n");
    expect(besideCase()).toEqual(["a-case"]);
  });

  test("refuses to write beside what an interrupted write left, and leaves it for recovery", () => {
    const leftover = join(corpusRoot, "cases", AREA, "a-case.replaced-0f2c");
    fs.mkdirSync(leftover);
    expect(() => writeCase(corpusRoot, caseOf("scene other\nend\n"))).toThrow(
      `${AREA}/a-case has a-case.replaced-0f2c beside it, which an interrupted write left; restore or remove it first.`,
    );
    expect(fs.existsSync(leftover)).toBe(true);
    expect(readCase(corpusRoot, caseOf("")).project.get(MAIN_FILE)).toBe("scene start\nend\n");
    fs.rmSync(leftover, { recursive: true });
  });

  test("replaces the case once nothing is left beside it", () => {
    writeCase(corpusRoot, caseOf("scene other\nend\n"));
    expect(readCase(corpusRoot, caseOf("")).project.get(MAIN_FILE)).toBe("scene other\nend\n");
    expect(besideCase()).toEqual(["a-case"]);
  });
});
