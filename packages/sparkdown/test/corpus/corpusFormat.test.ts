import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { readExemptions } from "./caseFiles";
import type { Plain } from "./caseFormat";
import { areaOfTestFile, caseNameOfTest } from "./caseNames";
import { checkedExemption, checkedMarks, checkedRecord, checkedSteps } from "./caseSchema";
import { firstDifference } from "./compareRecords";
import { fromPlain, toPlain } from "./plainValues";

describe("values a case holds as JSON", () => {
  test("writes the numbers JSON cannot write as tagged text, and reads them back", () => {
    const value = { list: [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0, 0, 1.5] };
    const plain = toPlain(value);
    expect(plain).toEqual({
      list: [{ $number: "nan" }, { $number: "inf" }, { $number: "-inf" }, { $number: "-0" }, 0, 1.5],
    });
    const read = fromPlain(JSON.parse(JSON.stringify(plain)) as Plain) as { list: number[] };
    expect(read.list.map((number) => Object.is(number, -0) ? "-0" : String(number))).toEqual([
      "NaN",
      "Infinity",
      "-Infinity",
      "-0",
      "0",
      "1.5",
    ]);
  });

  test("keeps a map key that begins with a dollar sign apart from the number tag", () => {
    const value = { $number: "nan", $$: 1, plain: null };
    const plain = toPlain(value);
    expect(plain).toEqual({ $$number: "nan", $$$: 1, plain: null });
    expect(fromPlain(plain)).toEqual(value);
  });
});

describe("comparing a record with what the VM gave", () => {
  test("finds no difference between equal records", () => {
    const record: Plain = { op: "run", stop: { kind: "beat", beat: { text: "Hi.", display: [{ a: [1, null] }] } } };
    expect(firstDifference(record, JSON.parse(JSON.stringify(record)) as Plain)).toBeNull();
  });

  test("names the field of the first difference by its path", () => {
    expect(firstDifference({ stop: { choices: [{ text: "a" }, { text: "b" }] } }, { stop: { choices: [{ text: "a" }, { text: "c" }] } })).toEqual({
      field: "stop.choices[1].text",
      expected: "b",
      actual: "c",
    });
  });

  test("names an entry one side has and the other lacks", () => {
    expect(firstDifference({ tags: ["a"] }, { tags: ["a", "b"] })).toEqual({
      field: "tags[1]",
      expected: undefined,
      actual: "b",
    });
    expect(firstDifference({ a: 1, b: 2 }, { a: 1 })).toEqual({ field: "b", expected: 2, actual: undefined });
  });

  test("tells a number from one beside it, and negative zero from zero", () => {
    expect(firstDifference(0.1 + 0.2, 0.3)).not.toBeNull();
    expect(firstDifference({ $number: "-0" }, 0)).not.toBeNull();
    expect(firstDifference({ $number: "nan" }, { $number: "nan" })).toBeNull();
  });

  test("lets a number differ by one unit in the last place under the one-ulp tolerance", () => {
    expect(firstDifference(0.1 + 0.2, 0.3, "one-ulp")).toBeNull();
    expect(firstDifference(-(0.1 + 0.2), -0.3, "one-ulp")).toBeNull();
    expect(firstDifference({ $number: "-0" }, 0, "one-ulp")).toBeNull();
    expect(firstDifference(0.3, 0.30000000000000016, "one-ulp")).not.toBeNull();
    expect(firstDifference({ $number: "inf" }, 1.7976931348623157e308, "one-ulp")).not.toBeNull();
    expect(firstDifference(1, -1, "one-ulp")).not.toBeNull();
  });

  test("applies the tolerance to the numerals inside a text, and to nothing else in it", () => {
    expect(firstDifference("sin 0.8414709848078965.", "sin 0.8414709848078966.", "one-ulp")).toBeNull();
    expect(firstDifference("sin 0.8414709848078965.", "sin 0.8414709848078966.")).not.toBeNull();
    expect(firstDifference("sin 0.8414709848078965.", "cos 0.8414709848078965.", "one-ulp")).not.toBeNull();
    expect(firstDifference("x 0.5 y", "x 0.6 y", "one-ulp")).not.toBeNull();
    expect(firstDifference("1 and 2", "1 and 2 and 3", "one-ulp")).not.toBeNull();
  });
});

describe("the schema of a case's files", () => {
  test("accepts each step the format has", () => {
    checkedSteps(
      [
        { op: "createVm", options: { collapseWhitespace: false } },
        { op: "setProgram", edit: "first-edit" },
        { op: "reset", seed: 7 },
        { op: "start", target: { kind: "flow", name: "main", args: [1, "two", { $number: "nan" }] } },
        { op: "run", options: { steps: 3, history: "skip" } },
        { op: "choose", index: 0 },
        { op: "call", name: "double", args: [[1, 2], { a: null }] },
        { op: "standing" },
        { op: "global", name: "count" },
        { op: "setGlobal", name: "count", value: 2 },
        { op: "toSave", gameVersion: "1.0", as: "save-1" },
        { op: "loadSave", save: "save-1" },
      ],
      "steps",
    );
  });

  test("refuses steps that do not begin by creating the VM, or create it twice", () => {
    expect(() => checkedSteps([{ op: "run" }], "steps")).toThrow(/steps is not the steps of a corpus case/);
    expect(() => checkedSteps([{ op: "createVm" }, { op: "createVm" }], "steps")).toThrow();
    expect(() => checkedSteps([], "steps")).toThrow();
  });

  test("refuses a step the format does not have, and a field a step does not take", () => {
    expect(() => checkedSteps([{ op: "createVm" }, { op: "restore" }], "steps")).toThrow();
    expect(() => checkedSteps([{ op: "createVm" }, { op: "run", options: { breakpoints: [1] } }], "steps")).toThrow();
    expect(() => checkedSteps([{ op: "createVm" }, { op: "choose" }], "steps")).toThrow();
  });

  test("refuses a record with a field the format does not give it", () => {
    const beat = { text: "Hi.\n", styledText: "Hi.\n", tags: [], display: [] };
    const standing = { status: "ready", untouched: false, at: "main.sd:2:1", previous: null, restsAfter: null, callDepth: 1 };
    const run = {
      op: "run",
      stop: { kind: "beat", beat },
      standing,
      diagnostics: [],
      conditions: [],
      draws: 0,
      ambientReads: 0,
    };
    checkedRecord(run, "record");
    expect(() => checkedRecord({ ...run, steps: 4 }, "record")).toThrow(/record is not an expected record/);
    expect(() => checkedRecord({ ...run, stop: { kind: "beat", beat: { ...beat, address: 4 } } }, "record")).toThrow();
    expect(() => checkedRecord({ ...run, standing: { ...standing, at: 2097152 } }, "record")).toThrow();
    expect(() => checkedRecord({ op: "choose", ok: false, failure: { kind: "noSuchChoice" } }, "record")).toThrow();
    expect(() => checkedRecord({ op: "restore", ok: true }, "record")).toThrow();
  });

  test("refuses marks without an area or a layer, and a tolerance it does not know", () => {
    checkedMarks({ area: "choices", layer: "luau", tolerance: "one-ulp" }, "marks");
    expect(() => checkedMarks({ area: "choices" }, "marks")).toThrow();
    expect(() => checkedMarks({ area: "Choices", layer: "story" }, "marks")).toThrow();
    expect(() => checkedMarks({ area: "choices", layer: "story", tolerance: "loose" }, "marks")).toThrow();
  });

  test("refuses an exemption without a reason or a ticket", () => {
    checkedExemption({ case: "a-case", reason: "The current VM sorts by text.", ticket: "I-3025" }, "exemption");
    expect(() => checkedExemption({ case: "a-case", reason: "", ticket: "I-3025" }, "exemption")).toThrow();
    expect(() => checkedExemption({ case: "a-case", reason: "Sorts by text.", ticket: "3025" }, "exemption")).toThrow();
  });
});

describe("the exemption list", () => {
  const corpusRoot = mkdtempSync(join(tmpdir(), "corpus-exemptions-"));

  afterAll(() => {
    rmSync(corpusRoot, { recursive: true, force: true });
  });

  const writeList = (area: string, lines: object[]): void => {
    mkdirSync(join(corpusRoot, "exemptions"), { recursive: true });
    writeFileSync(
      join(corpusRoot, "exemptions", `${area}.jsonl`),
      lines.map((line) => `${JSON.stringify(line)}\n`).join(""),
    );
  };

  test("is empty where the corpus has no list", () => {
    expect(readExemptions(corpusRoot).size).toBe(0);
  });

  test("names each exempted case by its area's file and its own line", () => {
    const exemption = { case: "sorts-mixed-keys", reason: "The current VM sorts by text.", ticket: "I-3025" };
    writeList("tables", [exemption]);
    expect([...readExemptions(corpusRoot)]).toEqual([["tables/sorts-mixed-keys", exemption]]);
  });

  test("refuses a line that does not follow the schema, naming the file and the line", () => {
    writeList("strings", [{ case: "a-case", reason: "Differs.", ticket: "I-1" }, { case: "another" }]);
    expect(() => readExemptions(corpusRoot)).toThrow(/exemptions\/strings\.jsonl line 2 is not an exemption/);
  });
});

describe("the name a recorded case takes", () => {
  test("takes its area from the test file's name", () => {
    expect(areaOfTestFile("C:\\repo\\packages\\sparkdown\\test\\runtime\\Choices.test.ts")).toBe("choices");
    expect(areaOfTestFile("/repo/test/runtime/ChoiceLineDifferences2083.test.ts")).toBe(
      "choice-line-differences-2083",
    );
    expect(areaOfTestFile("/repo/test/program/programMatchArms.test.ts")).toBe("program-match-arms");
  });

  test("takes its name from the test's title", () => {
    expect(caseNameOfTest("`{cond}` guards filter which choices appear", 1)).toBe(
      "cond-guards-filter-which-choices-appear",
    );
    expect(caseNameOfTest("plays twice", 2)).toBe("plays-twice-2");
  });

  test("shortens a long title to a fixed length that still tells two titles apart", () => {
    const title = "a very long title ".repeat(8);
    const name = caseNameOfTest(`${title}one`, 1);
    expect(name).toHaveLength(72);
    expect(name).toMatch(/^a-very-long-title-.*-[0-9a-f]{8}$/);
    expect(caseNameOfTest(`${title}two`, 1)).not.toBe(name);
    expect(caseNameOfTest(`${title}one`, 1)).toBe(name);
  });

  test("names a title with no letter or digit by its hash", () => {
    expect(caseNameOfTest("→ ✓", 1)).toMatch(/^case-[0-9a-f]{8}$/);
  });
});
