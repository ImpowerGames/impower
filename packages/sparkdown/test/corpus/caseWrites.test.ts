import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test, vi } from "vitest";
import { readCase, writeCase } from "./caseFiles";
import { MAIN_FILE, type CorpusCase } from "./caseFormat";

const publishing = vi.hoisted(() => ({ fail: false, failAside: false, lockedWhilePublishing: [] as boolean[] }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    renameSync: (from: fs.PathLike, to: fs.PathLike) => {
      if (publishing.failAside && String(to).includes(".replaced-")) {
        throw new Error("The file system refused to move the old case aside.");
      }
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

const corpusWithCase = (): { root: string; area: string } => {
  const root = fs.mkdtempSync(join(tmpdir(), "corpus-writes-"));
  roots.push(root);
  writeCase(root, caseOf(START));
  return { root, area: join(root, "cases", AREA) };
};

const mainOf = (root: string): string | undefined => readCase(root, caseOf("")).project.get(MAIN_FILE);

describe("publishing a case", () => {
  test("leaves what it could not finish and names it when the new case cannot be moved into place", () => {
    const { root, area } = corpusWithCase();
    publishing.fail = true;
    let message = "";
    try {
      writeCase(root, caseOf("scene other\nend\n"));
    } catch (error) {
      message = (error as Error).message;
    } finally {
      publishing.fail = false;
    }
    const left = fs.readdirSync(area).sort();
    expect(left).toHaveLength(2);
    const [replaced, staged] = left;
    expect(replaced).toMatch(/^a-case\.replaced-/);
    expect(staged).toMatch(/^a-case\.writing-/);
    expect(message).toContain(`${AREA}/a-case could not be moved into place, and what is left is`);
    expect(message).toContain(staged);
    expect(message).toContain(replaced);
    expect(fs.readFileSync(join(area, replaced!, MAIN_FILE), "utf8")).toBe(START);
    expect(fs.readFileSync(join(area, staged!, MAIN_FILE), "utf8")).toBe("scene other\nend\n");
    expect(() => writeCase(root, caseOf("scene third\nend\n"))).toThrow(/which an interrupted write left/);
  });

  test("leaves the old case where it is and names what is left when it cannot be moved aside", () => {
    const { root, area } = corpusWithCase();
    publishing.failAside = true;
    let message = "";
    try {
      writeCase(root, caseOf("scene other\nend\n"));
    } catch (error) {
      message = (error as Error).message;
    } finally {
      publishing.failAside = false;
    }
    const [live, staged] = fs.readdirSync(area).sort();
    expect(live).toBe("a-case");
    expect(staged).toMatch(/^a-case\.writing-/);
    expect(message).toContain(`${AREA}/a-case could not be moved into place, and what is left is`);
    expect(message).toContain(join(area, "a-case"));
    expect(message).toContain(staged);
    expect(mainOf(root)).toBe(START);
  });

  test("refuses to write a case through a linked area, and writes nothing on the other side", () => {
    const root = fs.mkdtempSync(join(tmpdir(), "corpus-writes-"));
    const elsewhere = fs.mkdtempSync(join(tmpdir(), "corpus-elsewhere-"));
    roots.push(root, elsewhere);
    fs.mkdirSync(join(root, "cases"), { recursive: true });
    fs.symlinkSync(elsewhere, join(root, "cases", AREA), "junction");
    expect(() => writeCase(root, caseOf(START))).toThrow(
      `${AREA}/a-case would be written through ${join(root, "cases", AREA)}, which is a link, so the write could land outside the corpus.`,
    );
    expect(fs.readdirSync(elsewhere)).toEqual([]);
    const link = join(root, "cases", AREA);
    if (process.platform === "win32") {
      fs.rmdirSync(link);
    } else {
      fs.unlinkSync(link);
    }
    expect(fs.existsSync(join(root, "cases", AREA))).toBe(false);
    expect(fs.existsSync(elsewhere)).toBe(true);
  });

  test("refuses to write beside what an interrupted write left, and leaves it in place", () => {
    const { root, area } = corpusWithCase();
    const leftover = join(area, "a-case.replaced-0f2c");
    fs.mkdirSync(leftover);
    expect(() => writeCase(root, caseOf("scene other\nend\n"))).toThrow(
      `${AREA}/a-case has a-case.replaced-0f2c beside it, which an interrupted write left; restore or remove it first.`,
    );
    expect(fs.existsSync(leftover)).toBe(true);
    expect(mainOf(root)).toBe(START);
  });

  test("replaces the case and leaves nothing beside it, holding the case's lock while it publishes", () => {
    const { root, area } = corpusWithCase();
    publishing.lockedWhilePublishing.length = 0;
    writeCase(root, caseOf("scene other\nend\n"));
    expect(mainOf(root)).toBe("scene other\nend\n");
    expect(publishing.lockedWhilePublishing).toEqual([true]);
    expect(fs.readdirSync(area)).toEqual(["a-case"]);
  });

  test("refuses to write a case another write holds the lock of", () => {
    const { root, area } = corpusWithCase();
    const lock = join(area, "a-case.lock");
    fs.writeFileSync(lock, "");
    expect(() => writeCase(root, caseOf("scene third\nend\n"))).toThrow(
      `${AREA}/a-case is locked by ${lock}: another write of it is under way, or one was interrupted and left the lock.`,
    );
    expect(mainOf(root)).toBe(START);
  });
});
