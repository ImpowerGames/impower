import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test, vi } from "vitest";
import { readCase, writeCase } from "./caseFiles";
import { MAIN_FILE, type CorpusCase } from "./caseFormat";

const publishing = vi.hoisted(() => ({ fail: false, lockedWhilePublishing: [] as boolean[] }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    renameSync: (from: fs.PathLike, to: fs.PathLike) => {
      if (String(from).includes(".writing-")) {
        publishing.lockedWhilePublishing.push(actual.existsSync(`${String(to)}.lock`));
        if (publishing.fail) {
          throw new Error("The file system refused the rename.");
        }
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
  test("leaves both copies whole and names them when the new case cannot be moved into place", () => {
    writeCase(corpusRoot, caseOf("scene start\nend\n"));
    publishing.fail = true;
    let message = "";
    try {
      writeCase(corpusRoot, caseOf("scene other\nend\n"));
    } catch (error) {
      message = (error as Error).message;
    } finally {
      publishing.fail = false;
    }
    const [replaced, staged] = besideCase();
    expect(replaced).toMatch(/^a-case\.replaced-/);
    expect(staged).toMatch(/^a-case\.writing-/);
    expect(message).toContain(`${AREA}/a-case could not be moved into place`);
    expect(message).toContain(staged);
    expect(message).toContain(`the old case is in`);
    expect(message).toContain(replaced);
    const area = join(corpusRoot, "cases", AREA);
    expect(fs.readFileSync(join(area, replaced!, MAIN_FILE), "utf8")).toBe("scene start\nend\n");
    expect(fs.readFileSync(join(area, staged!, MAIN_FILE), "utf8")).toBe("scene other\nend\n");
    expect(() => writeCase(corpusRoot, caseOf("scene third\nend\n"))).toThrow(/which an interrupted write left/);
    fs.renameSync(join(area, replaced!), join(area, "a-case"));
    fs.rmSync(join(area, staged!), { recursive: true });
    expect(readCase(corpusRoot, caseOf("")).project.get(MAIN_FILE)).toBe("scene start\nend\n");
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

  test("replaces the case once nothing is left beside it, holding the case's lock while it publishes", () => {
    publishing.lockedWhilePublishing.length = 0;
    writeCase(corpusRoot, caseOf("scene other\nend\n"));
    expect(readCase(corpusRoot, caseOf("")).project.get(MAIN_FILE)).toBe("scene other\nend\n");
    expect(publishing.lockedWhilePublishing).toEqual([true]);
    expect(besideCase()).toEqual(["a-case"]);
  });

  test("refuses to write a case another write holds the lock of", () => {
    const lock = join(corpusRoot, "cases", AREA, "a-case.lock");
    fs.writeFileSync(lock, "");
    expect(() => writeCase(corpusRoot, caseOf("scene third\nend\n"))).toThrow(
      `${AREA}/a-case is locked by ${lock}: another write of it is under way, or one was interrupted and left the lock.`,
    );
    expect(readCase(corpusRoot, caseOf("")).project.get(MAIN_FILE)).toBe("scene other\nend\n");
    fs.rmSync(lock);
  });
});
