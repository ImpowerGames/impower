import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { caseLinesOf, listAreas, listCases, parseArea, readArea, readExemptions } from "./caseFiles";
import type { Plain } from "./caseFormat";
import { caseLines, caseText, parseOneCase, type CaseFileLine, type CaseTextOptions } from "./caseText";
import { areaOfTestFile, caseNameOfTest, titlesShareCaseName } from "./caseNames";
import { checkedExemption, checkedMarks, checkedRecord, checkedSteps } from "./caseSchema";
import { firstDifference } from "./compareRecords";
import { fromPlain, fromPlainLiteral, isSpecialNumber, toPlain, toPlainLiteral } from "./plainValues";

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
    const value = { $number: "nan", $$: 1, $: 2, plain: null };
    const plain = toPlain(value);
    expect(plain).toEqual({ $$number: "nan", $$$: 1, $$: 2, plain: null });
    expect(fromPlain(plain)).toEqual(value);
  });

  test("refuses an object that is not plain data, which the surface takes no value of", () => {
    expect(() => toPlain(new Map([["a", 1]]) as never)).toThrow(/no plain form/);
    expect(() => toPlain({ inner: new Date(0) } as never)).toThrow(/no plain form/);
    expect(toPlain(Object.assign(Object.create(null) as object, { a: 1 }) as never)).toEqual({ a: 1 });
  });

  test("refuses a map key with one dollar sign, which no case writes", () => {
    expect(() => fromPlain({ count: 1, $count: 2 })).toThrow(/begins with one dollar sign/);
  });

  test("reads the number tag only as an object's own key", () => {
    const inherits = Object.assign(Object.create({ $number: "nan" }) as object, { count: 5 }) as Plain;
    expect(isSpecialNumber(inherits)).toBe(false);
    expect(fromPlain(inherits)).toEqual({ count: 5 });
  });

  test("writes a start's literal tables as entries, and reads them back", () => {
    const literal = { entries: [{ value: 1 }, { key: "name", value: { entries: [{ value: Number.NaN }] } }] };
    const plain = toPlainLiteral(literal);
    expect(plain).toEqual({ entries: [{ value: 1 }, { key: "name", value: { entries: [{ value: { $number: "nan" } }] } }] });
    expect(fromPlainLiteral(plain)).toEqual(literal);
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

  test("finds the first difference in the order of field names, whatever order the record writes them in", () => {
    expect(firstDifference({ untouched: true, status: "ready" }, { untouched: false, status: "paused" })).toMatchObject({ field: "status" });
    expect(firstDifference({ status: "ready", untouched: true }, { untouched: false, status: "paused" })).toMatchObject({ field: "status" });
  });

  test("names a key that is no identifier in brackets, so two fields never share a name", () => {
    const expected = { value: { a: { b: 10 }, "a.b": 20 } } as Plain;
    expect(firstDifference(expected, { value: { a: { b: 10 }, "a.b": 21 } })).toMatchObject({ field: 'value["a.b"]' });
    expect(firstDifference(expected, { value: { a: { b: 11 }, "a.b": 20 } })).toMatchObject({ field: "value.a.b" });
  });

  test("tells a number from a value of another kind at the field that holds them", () => {
    expect(firstDifference({ value: { $number: "-0" } }, { value: { $$number: "-0" } })).toMatchObject({ field: "value" });
    expect(firstDifference({ value: 1 }, { value: "1" })).toMatchObject({ field: "value" });
  });

  test("tells an absent key from one an object inherits", () => {
    const expected = JSON.parse('{"value":{"__proto__":{}}}') as Plain;
    expect(firstDifference(expected, { value: {} })).toEqual({ field: "value.__proto__", expected: {}, actual: undefined });
    expect(firstDifference({ value: {} }, expected)).toEqual({ field: "value.__proto__", expected: undefined, actual: {} });
  });

  test("tells a number from one beside it, and negative zero from zero", () => {
    expect(firstDifference(0.1 + 0.2, 0.3)).not.toBeNull();
    expect(firstDifference({ $number: "-0" }, 0)).not.toBeNull();
    expect(firstDifference({ $number: "nan" }, { $number: "nan" })).toBeNull();
  });

  test("lets a story's number differ by one unit in the last place under the one-ulp tolerance", () => {
    const value = (number: Plain): Plain => ({ op: "global", ok: true, value: number });
    expect(firstDifference(value(0.1 + 0.2), value(0.3), "one-ulp")).toBeNull();
    expect(firstDifference(value(-(0.1 + 0.2)), value(-0.3), "one-ulp")).toBeNull();
    expect(firstDifference(value({ $number: "-0" }), value(0), "one-ulp")).toBeNull();
    expect(firstDifference({ values: [[0.1 + 0.2]] }, { values: [[0.3]] }, "one-ulp")).toBeNull();
    expect(firstDifference(value(0.3), value(0.30000000000000016), "one-ulp")).not.toBeNull();
    expect(firstDifference(value({ $number: "inf" }), value(1.7976931348623157e308), "one-ulp")).not.toBeNull();
    expect(firstDifference(value(1), value(-1), "one-ulp")).not.toBeNull();
  });

  test("keeps every other field exact under the tolerance", () => {
    expect(firstDifference({ index: 0.1 + 0.2 }, { index: 0.3 }, "one-ulp")).not.toBeNull();
    expect(firstDifference({ draws: 1 }, { draws: 1.0000000000000002 }, "one-ulp")).not.toBeNull();
    expect(firstDifference({ site: "chap1.sd:1:1" }, { site: "chap01.sd:1:1" }, "one-ulp")).not.toBeNull();
    expect(
      firstDifference({ diagnostics: [{ message: "0.30000000000000004" }] }, { diagnostics: [{ message: "0.3" }] }, "one-ulp"),
    ).not.toBeNull();
  });

  test("applies the tolerance to the numerals inside a story's text, and to nothing else in it", () => {
    const beat = (text: string): Plain => ({ beat: { parts: [{ kind: "text", text }] } });
    expect(firstDifference(beat("sin 0.8414709848078965."), beat("sin 0.8414709848078966."), "one-ulp")).toBeNull();
    expect(firstDifference(beat("sin 0.8414709848078965."), beat("sin 0.8414709848078966."))).not.toBeNull();
    expect(firstDifference(beat("sin 0.8414709848078965."), beat("cos 0.8414709848078965."), "one-ulp")).not.toBeNull();
    expect(firstDifference(beat("x 0.5 y"), beat("x 0.6 y"), "one-ulp")).not.toBeNull();
    expect(firstDifference(beat("1 and 2"), beat("1 and 2 and 3"), "one-ulp")).not.toBeNull();
    expect(firstDifference({ display: [{ line: "0.30000000000000004" }] }, { display: [{ line: "0.3" }] }, "one-ulp")).toBeNull();
  });

  test("applies the tolerance to the numerals of a printed line, and to no other field of the line", () => {
    const printed = (text: string, address: string): Plain => ({ logged: [{ text, address }] });
    const line = printed("sin\t0.8414709848078965", "main.sd:1:1");
    expect(firstDifference(line, printed("sin\t0.8414709848078966", "main.sd:1:1"), "one-ulp")).toBeNull();
    expect(firstDifference(line, printed("sin\t0.8414709848078966", "main.sd:1:1"))).not.toBeNull();
    expect(firstDifference(printed("1", "0.30000000000000004"), printed("1", "0.3"), "one-ulp")).not.toBeNull();
  });

  test("matches two numerals of a text only when they are the same text or neighbouring finite doubles", () => {
    const beat = (text: string): Plain => ({ beat: { parts: [{ kind: "text", text }] } });
    expect(firstDifference(beat("chapter 1"), beat("chapter 01"), "one-ulp")).not.toBeNull();
    expect(firstDifference(beat("1"), beat("1.0"), "one-ulp")).not.toBeNull();
    expect(firstDifference(beat("1e999"), beat("9e999"), "one-ulp")).not.toBeNull();
    expect(firstDifference(beat("1e999"), beat("1e999"), "one-ulp")).toBeNull();
    expect(firstDifference(beat("count -0"), beat("count 0"), "one-ulp")).not.toBeNull();
    expect(firstDifference(beat("count -1e-999"), beat("count 0"), "one-ulp")).not.toBeNull();
    expect(firstDifference(beat("count 5e-324"), beat("count 0"), "one-ulp")).toBeNull();
  });
});

describe("the schema of a case's files", () => {
  test("accepts each step the format has", () => {
    checkedSteps(
      [
        { op: "createVm", options: { collapseWhitespace: false } },
        { op: "setProgram", edit: "first-edit" },
        { op: "reset", seed: 7 },
        { op: "start", target: { kind: "flow", name: "main", args: [1, "two", { $number: "nan" }, { entries: [{ key: "a", value: null }] }] } },
        { op: "run", options: { steps: 3, history: "skip" } },
        { op: "run", options: { steps: -1, callDepth: -1 } },
        { op: "choose", index: 0 },
        { op: "call", name: "double", args: [[1, 2], { a: null, $$b: 1 }] },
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

  test("refuses a start argument that is no literal, and a value with a key no case writes", () => {
    const start = (args: unknown[]) => [{ op: "createVm" }, { op: "start", target: { kind: "flow", name: "f", args } }];
    expect(() => checkedSteps(start([[1]]), "steps")).toThrow();
    expect(() => checkedSteps(start([{ a: 1 }]), "steps")).toThrow();
    expect(() => checkedSteps(start([{ entries: [{ key: null, value: 1 }] }]), "steps")).toThrow();
    const call = (args: unknown[]) => [{ op: "createVm" }, { op: "call", name: "f", args }];
    expect(() => checkedSteps(call([{ count: 1, $count: 2 }]), "steps")).toThrow();
    expect(() => checkedSteps(call([{ $number: "nan", other: 1 }]), "steps")).toThrow();
    expect(() => checkedSteps(call([{ $number: "zero" }]), "steps")).toThrow();
  });

  test("refuses a record with a field the format does not give it", () => {
    const beat = { parts: [{ kind: "text", text: "Hi.\n" }], tags: [], display: [] };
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
    expect(() => checkedRecord({ ...run, standing: { ...standing, at: "a:b.sd:2:1" } }, "record")).toThrow();
    expect(() => checkedRecord({ op: "choose", ok: false, failure: { kind: "noSuchChoice" } }, "record")).toThrow();
    expect(() => checkedRecord({ op: "rewind", ok: true }, "record")).toThrow();
  });

  test("writes a source position as a portable path, and the beginning only as a menu's site", () => {
    const diagnostic = { severity: "warning", message: "m", address: null, declaration: "main.sd:1:1", global: 0 };
    checkedRecord({ op: "createVm", ok: true, diagnostics: [diagnostic] }, "record");
    for (const declaration of ["start", "../outside.sd:1:1", "a\\b.sd:1:1", "main.sd:0:1"]) {
      expect(() => checkedRecord({ op: "createVm", ok: true, diagnostics: [{ ...diagnostic, declaration }] }, "record")).toThrow();
    }
    const menu = { kind: "choices", site: "start", caption: null, choices: [] };
    const standing = { status: "choosing", untouched: false, at: null, previous: null, restsAfter: null, callDepth: 1 };
    checkedRecord({ op: "run", stop: menu, standing, diagnostics: [], conditions: [], draws: 0, ambientReads: 0 }, "record");
    expect(() =>
      checkedRecord({ op: "run", stop: menu, standing: { ...standing, at: "start" }, diagnostics: [], conditions: [], draws: 0, ambientReads: 0 }, "record"),
    ).toThrow();
  });

  test("has no record for a VM that declined its program or an update", () => {
    expect(() => checkedRecord({ op: "createVm", ok: false, failure: { kind: "malformed", message: "bad" } }, "record")).toThrow();
    expect(() => checkedRecord({ op: "setProgram", ok: false, failure: { kind: "wrongBase", message: "bad" } }, "record")).toThrow();
  });

  test("refuses marks without an area or a layer, and a tolerance it does not know", () => {
    checkedMarks({ area: "choices", layer: "luau", tolerance: "one-ulp" }, "marks");
    expect(() => checkedMarks({ area: "choices" }, "marks")).toThrow();
    expect(() => checkedMarks({ area: "Choices", layer: "story" }, "marks")).toThrow();
    expect(() => checkedMarks({ area: "choices", layer: "story", tolerance: "loose" }, "marks")).toThrow();
  });

  test("refuses an exemption without the step and field it differs at, a reason or a ticket", () => {
    const exemption = { case: "a-case", step: 3, field: "stop.choices[0].text", reason: "The current VM sorts by text.", ticket: "I-3025" };
    checkedExemption(exemption, "exemption");
    expect(() => checkedExemption({ ...exemption, reason: "" }, "exemption")).toThrow();
    expect(() => checkedExemption({ ...exemption, ticket: "3025" }, "exemption")).toThrow();
    expect(() => checkedExemption({ ...exemption, step: 0 }, "exemption")).toThrow();
    const { field: _field, ...withoutField } = exemption;
    expect(() => checkedExemption(withoutField, "exemption")).toThrow();
  });
});

describe("reading a case from its area's file", () => {
  const REF = { area: "saves", name: "a-case" };
  const ENDED = {
    op: "run",
    stop: { kind: "ended", ending: "out", last: null, address: null, tunnelReturn: false },
    standing: { status: "stopped", untouched: false, at: null, previous: null, restsAfter: null, callDepth: 0 },
    diagnostics: [],
    conditions: [],
    draws: 0,
    ambientReads: 0,
  };

  const CREATED = { op: "createVm", ok: true, diagnostics: [] };

  const filesOf = (steps: object[], records: object[], more: CaseFileLine[] = [], options: CaseTextOptions = {}): string =>
    caseText(REF, steps, records, more, options);

  const parseCase = parseOneCase;

  const withLine = (text: string, line: number, replaced: string): string => {
    const lines = text.split("\n");
    lines[line - 1] = replaced;
    return lines.join("\n");
  };

  test("reads a case that follows every rule", () => {
    const read = parseCase(
      REF,
      filesOf(
        [{ op: "createVm" }, { op: "run" }, { op: "toSave", gameVersion: "", as: "first" }, { op: "loadSave", save: "first" }],
        [CREATED, ENDED, { op: "toSave", ok: true }, { op: "loadSave", ok: false, failure: { kind: "unreadable", message: "x" } }],
      ),
    );
    expect(read.steps).toHaveLength(4);
    expect([...read.project.keys()]).toEqual(["main.sd"]);
  });

  test("writes a case as the lines it reads back", () => {
    const text = filesOf(
      [{ op: "createVm" }, { op: "setProgram", edit: "more" }],
      [CREATED, { op: "setProgram", ok: true, declarations: "carried", diagnostics: [] }],
      [{ file: "notes/b.sd", text: "x\n" }, { file: "notes/a.sd", text: "y\n" }, { edit: "more", file: "main.sd", text: "scene start\n  Hi.\nend\n" }],
    );
    const read = parseCase(REF, text);
    expect(`${caseLinesOf(read).join("\n")}\n`).toBe(text);
    expect(caseLinesOf(read)[0]).toBe('{"case":"a-case","marks":{"area":"saves","layer":"story"}}');
  });

  test("refuses to write a case whose expected records and steps differ in number", () => {
    const read = parseCase(REF, filesOf([{ op: "createVm" }], [CREATED]));
    const message = "saves/a-case holds 1 steps and 2 expected records, and a case holds one record for each step.";
    expect(() => caseLinesOf({ ...read, expected: [...read.expected, read.expected[0]!] })).toThrow(message);
    expect(() => caseLinesOf({ ...read, expected: [] })).toThrow("saves/a-case holds 1 steps and 0 expected records");
  });

  test("refuses a blank line in the area's file, naming the line as it stands in the file", () => {
    const text = filesOf([{ op: "createVm" }], [CREATED]);
    expect(() => parseCase(REF, `${text}\n`)).toThrow("cases/saves.jsonl line 4 is blank");
  });

  test("refuses an area's file whose last line has no line feed", () => {
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }], [CREATED]).slice(0, -1))).toThrow(/does not end its last line with a line feed/);
  });

  test("refuses a line that holds none of a case's kinds of line", () => {
    const text = filesOf([{ op: "createVm" }], [CREATED]);
    expect(() => parseCase(REF, withLine(text, 3, JSON.stringify({ step: { op: "createVm" } })))).toThrow(
      "cases/saves.jsonl line 3 holds the keys step, and a line of an area holds a case, a file, an edit's file, a stored save or a step.",
    );
    expect(() => parseCase(REF, withLine(text, 2, JSON.stringify({ file: "main.sd", text: 1 })))).toThrow(
      "cases/saves.jsonl line 2 holds a text that is not a string.",
    );
    expect(() => parseCase(REF, withLine(text, 1, '{ "case": "a-case", "marks": { "area": "saves", "layer": "story" } }'))).toThrow(
      "cases/saves.jsonl line 1 comes before the first case of cases/saves.jsonl.",
    );
  });

  test("refuses a case whose lines are out of their order", () => {
    const steps = [{ op: "createVm" }];
    const stepFirst = caseLines(REF, steps, [CREATED]);
    expect(() => parseCase(REF, `${[stepFirst[0], stepFirst[2], stepFirst[1]].join("\n")}\n`)).toThrow(
      "cases/saves.jsonl line 3 is out of place in saves/a-case",
    );
    const files = caseLines(REF, steps, [CREATED], [{ file: "a.sd", text: "x\n" }]);
    expect(() => parseCase(REF, `${[files[0], files[2], files[1], files[3]].join("\n")}\n`)).toThrow(
      "cases/saves.jsonl line 3 is out of place in saves/a-case",
    );
    expect(() => parseCase(REF, `${[files[0], files[1], files[1], files[3]].join("\n")}\n`)).toThrow(
      "cases/saves.jsonl line 3 is out of place in saves/a-case",
    );
  });

  test("lists an area's cases once each in the order of their names", () => {
    const first = caseText({ area: "saves", name: "b-case" }, [{ op: "createVm" }], [CREATED]);
    const second = caseText(REF, [{ op: "createVm" }], [CREATED]);
    expect(parseArea("saves", `${second}${first}`).map((read) => read.name)).toEqual(["a-case", "b-case"]);
    expect(() => parseArea("saves", `${first}${second}`)).toThrow(
      "cases/saves.jsonl line 4 begins the case a-case after b-case, and an area lists its cases once each in the order of their names.",
    );
    expect(() => parseArea("saves", `${second}${second}`)).toThrow("begins the case a-case after a-case");
  });

  test("refuses a record that is not of its step's operation", () => {
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, { op: "standing" }], [CREATED, ENDED]))).toThrow(
      "Record 2 of saves/a-case is the record of run, and step 2 is standing.",
    );
  });

  test("refuses a step without its expected record", () => {
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, { op: "standing" }], [CREATED]))).toThrow(
      "cases/saves.jsonl line 4 holds the keys step",
    );
  });

  test("refuses a case without main.sd", () => {
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }], [CREATED], [{ file: "other.sd", text: "scene start\nend\n" }], { main: null }))).toThrow(
      "saves/a-case holds no main.sd, the script its story is compiled from.",
    );
  });

  test("refuses a position in a file the project does not hold", () => {
    const placed = { ...ENDED, standing: { ...ENDED.standing, at: "absent.sd:900:1" } };
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, { op: "run" }], [CREATED, placed]))).toThrow(
      "Record 2 of saves/a-case places at at absent.sd:900:1, and the project holds no absent.sd.",
    );
    const inDisplay = { ...ENDED, stop: { ...ENDED.stop, last: { parts: [], tags: [], display: [{ at: "absent.sd:1:1" }] } } };
    parseCase(REF, filesOf([{ op: "createVm" }, { op: "run" }], [CREATED, inDisplay]));
  });

  test("refuses a file path that is not a portable path", () => {
    for (const path of ["wrong//path.sd", "notes\\intro.sd", "notes/intro.sd.", "chap:1.sd", "CON.sd", "notes/lpt1", ".hidden.sd"]) {
      expect(() => parseCase(REF, filesOf([{ op: "createVm" }], [CREATED], [{ file: path, text: "x\n" }]))).toThrow(
        `saves/a-case names a file ${path}, which is not a portable path.`,
      );
    }
  });

  test("refuses two paths one file system would hold as one, or a file inside a file", () => {
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }], [CREATED], [{ file: "MAIN.sd", text: "x\n" }]))).toThrow(
      "saves/a-case names the files MAIN.sd and main.sd, which a file system that ignores case holds as one.",
    );
    expect(() =>
      parseCase(REF, filesOf([{ op: "createVm" }], [CREATED], [{ file: "Assets/a.sd", text: "x\n" }, { file: "assets/b.sd", text: "x\n" }])),
    ).toThrow("saves/a-case spells one folder both Assets and assets, which a file system that ignores case holds as one.");
    expect(() =>
      parseCase(REF, filesOf([{ op: "createVm" }], [CREATED], [{ file: "scenes.sd", text: "x\n" }, { file: "scenes.sd/more.sd", text: "x\n" }])),
    ).toThrow("saves/a-case names a file scenes.sd/more.sd inside scenes.sd, which is a file.");
  });

  test("refuses text a case's files cannot hold as UTF-8 that reads back the same", () => {
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }], [CREATED], [{ file: "notes.sd", text: "\ud800\n" }]))).toThrow(
      "cases/saves.jsonl line 3 holds a string with a lone UTF-16 surrogate",
    );
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }], [CREATED], [{ file: "notes.sd", text: "\ufeffscene notes\nend\n" }]))).toThrow(
      "saves/a-case/notes.sd begins with a byte order mark",
    );
  });

  test("refuses marks that record the case from a path outside the repository, or file it under another area", () => {
    const outside = { area: "saves", layer: "story", recordedFrom: { file: "../outside.test.ts", test: "t" } };
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }], [CREATED], [], { marks: outside }))).toThrow(
      "The marks of saves/a-case record the case from ../outside.test.ts, which is not a path inside the repository.",
    );
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }], [CREATED], [], { marks: { area: "choices", layer: "story" } }))).toThrow(
      "The marks of saves/a-case mark the case as area choices, and it is filed under saves.",
    );
  });

  test("refuses a carriage return in any file", () => {
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }], [CREATED], [], { main: "scene start\r\nend\r\n" }))).toThrow(
      /main\.sd holds a carriage return/,
    );
  });

  test("refuses a key written twice in one object, which would hide what the first one held", () => {
    const text = filesOf([{ op: "createVm" }, { op: "global", name: "x" }], [CREATED, { op: "global", ok: true, value: 1 }]);
    const recordOf = (record: string): string => withLine(text, 4, `{"step":{"op":"global","name":"x"},"expected":${record}}`);
    expect(() => parseCase(REF, recordOf('{"op":"global","ok":true,"value":-0,"value":1}'))).toThrow(/negative zero as the bare number -0/);
    expect(() => parseCase(REF, recordOf('{"op":"global","ok":true,"value":2,"value":1}'))).toThrow(
      'cases/saves.jsonl line 4 writes the key "value" twice in one object.',
    );
    parseCase(REF, recordOf('{"op":"global","ok":true,"value":{"a":1,"b":{"a":2}}}'));
    expect(parseCase(REF, recordOf('{"op":"global","ok":true,"value":[1e-01,1e-0,-1.5e-3,0]}')).expected[1]).toMatchObject({
      value: [0.1, 1, -0.0015, 0],
    });
    expect(() => parseCase(REF, recordOf('{"op":"global","ok":true,"value":-0e+1}'))).toThrow(/negative zero as the bare number -0e\+1/);
    expect(() => parseCase(REF, recordOf('{"op":"global","ok":true,"value":"\\ud800"}'))).toThrow(
      "cases/saves.jsonl line 4 holds a string with a lone UTF-16 surrogate, which a case cannot carry.",
    );
  });

  test("refuses negative zero written as a bare number", () => {
    const text = filesOf([{ op: "createVm" }, { op: "setGlobal", name: "x", value: 0 }], [CREATED, { op: "setGlobal", ok: true }]);
    expect(() => parseCase(REF, withLine(text, 4, '{"step":{"op":"setGlobal","name":"x","value":-0},"expected":{"op":"setGlobal","ok":true}}'))).toThrow(
      /writes negative zero as the bare number -0/,
    );
  });

  test("refuses an area or a case name that is not lowercase words joined by hyphens", () => {
    expect(() => parseCase({ area: "saves", name: "Choices" }, caseText({ area: "saves", name: "Choices" }, [{ op: "createVm" }], [CREATED]))).toThrow(
      /case name Choices is not/,
    );
    expect(() => parseCase({ area: "Saves", name: "a-case" }, filesOf([{ op: "createVm" }], [CREATED]))).toThrow(/area Saves is not/);
  });

  test("refuses two saves of one name, even when the first declined", () => {
    expect(() =>
      parseCase(
        REF,
        filesOf(
          [{ op: "createVm" }, { op: "toSave", gameVersion: "", as: "first" }, { op: "toSave", gameVersion: "", as: "first" }],
          [CREATED, { op: "toSave", ok: false, failure: { kind: "noBeatStart" } }, { op: "toSave", ok: true }],
        ),
      ),
    ).toThrow("Step 3 of saves/a-case names its save first, and an earlier step took that name.");
  });

  test("refuses a load of a save that no earlier step wrote, or whose step declined", () => {
    expect(() =>
      parseCase(REF, filesOf([{ op: "createVm" }, { op: "loadSave", save: "later" }], [CREATED, { op: "loadSave", ok: false, failure: { kind: "unreadable", message: "x" } }])),
    ).toThrow(/loads the save later, and no earlier step wrote it/);
    expect(() =>
      parseCase(
        REF,
        filesOf(
          [{ op: "createVm" }, { op: "toSave", gameVersion: "", as: "first" }, { op: "loadSave", save: "first" }],
          [CREATED, { op: "toSave", ok: false, failure: { kind: "noBeatStart" } }, { op: "loadSave", ok: false, failure: { kind: "unreadable", message: "x" } }],
        ),
      ),
    ).toThrow(/the step that would have written it declined/);
  });

  test("refuses an edit no step applies, an edit of a file the project lacks, and a step applying an edit the case lacks", () => {
    const set = { op: "setProgram", ok: true, declarations: "carried", diagnostics: [] };
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }], [CREATED], [{ edit: "unused", file: "main.sd", text: "x\n" }]))).toThrow(
      "saves/a-case holds the edit unused, and no step applies it.",
    );
    expect(() =>
      parseCase(REF, filesOf([{ op: "createVm" }, { op: "setProgram", edit: "more" }], [CREATED, set], [{ edit: "more", file: "other.sd", text: "x\n" }])),
    ).toThrow("The edit more of saves/a-case replaces other.sd, and the project holds no such file.");
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, { op: "setProgram", edit: "more" }], [CREATED, set]))).toThrow(
      "Step 2 of saves/a-case applies the edit more, and the case holds no edit of that name.",
    );
    expect(() =>
      parseCase(REF, filesOf([{ op: "createVm" }, { op: "setProgram", edit: "More" }], [CREATED, set], [{ edit: "More", file: "main.sd", text: "x\n" }])),
    ).toThrow(/edit More is not/);
  });
});

describe("the files of the corpus's cases", () => {
  const CREATED = { op: "createVm", ok: true, diagnostics: [] };

  const scratchCorpus = (): string => {
    const corpusRoot = mkdtempSync(join(tmpdir(), "corpus-files-"));
    mkdirSync(join(corpusRoot, "cases"));
    return corpusRoot;
  };

  test("reads each area from its file, and refuses one that is not UTF-8", () => {
    const corpusRoot = scratchCorpus();
    try {
      writeFileSync(join(corpusRoot, "cases", "saves.jsonl"), caseText({ area: "saves", name: "a-case" }, [{ op: "createVm" }], [CREATED]));
      expect(listAreas(corpusRoot)).toEqual(["saves"]);
      expect(listCases(corpusRoot)).toEqual([{ area: "saves", name: "a-case" }]);
      writeFileSync(join(corpusRoot, "cases", "saves.jsonl"), Buffer.from([0x7b, 0xff, 0x0a]));
      expect(() => readArea(corpusRoot, "saves")).toThrow("cases/saves.jsonl is not UTF-8 text.");
    } finally {
      rmSync(corpusRoot, { recursive: true, force: true });
    }
  });

  test("refuses a folder or any other file under cases/", () => {
    const corpusRoot = scratchCorpus();
    try {
      mkdirSync(join(corpusRoot, "cases", "saves", "a-case"), { recursive: true });
      expect(() => listCases(corpusRoot)).toThrow(
        "cases/saves is not an area's file, and cases/ holds one file <area>.jsonl for each area and nothing else.",
      );
      rmSync(join(corpusRoot, "cases", "saves"), { recursive: true });
      writeFileSync(join(corpusRoot, "cases", "notes.txt"), "x\n");
      expect(() => listCases(corpusRoot)).toThrow("cases/notes.txt is not an area's file");
      rmSync(join(corpusRoot, "cases", "notes.txt"));
      writeFileSync(join(corpusRoot, "cases", "Saves.jsonl"), "");
      expect(() => listCases(corpusRoot)).toThrow(/area Saves is not/);
    } finally {
      rmSync(corpusRoot, { recursive: true, force: true });
    }
  });
});

describe("the exemption list", () => {
  const corpusRoot = mkdtempSync(join(tmpdir(), "corpus-exemptions-"));

  afterAll(() => {
    rmSync(corpusRoot, { recursive: true, force: true });
  });

  const EXEMPT = { step: 2, field: "stop.kind", reason: "The current VM sorts by text.", ticket: "I-3025" };

  const held = new Map<string, Set<string>>();

  const holdCase = (area: string, name: string): void => {
    const names = held.get(area) ?? new Set<string>();
    held.set(area, names.add(name));
    mkdirSync(join(corpusRoot, "cases"), { recursive: true });
    const lines = [...names].sort().map((each) => `${JSON.stringify({ case: each, marks: { area, layer: "story" } })}\n`);
    writeFileSync(join(corpusRoot, "cases", `${area}.jsonl`), lines.join(""));
  };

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
    holdCase("tables", "sorts-mixed-keys");
    const exemption = { case: "sorts-mixed-keys", ...EXEMPT };
    writeList("tables", [exemption]);
    expect([...readExemptions(corpusRoot)]).toEqual([["tables/sorts-mixed-keys", exemption]]);
  });

  test("refuses a case listed twice", () => {
    const exemption = { case: "sorts-mixed-keys", ...EXEMPT };
    writeList("tables", [exemption, { ...exemption, reason: "Another reason." }]);
    expect(() => readExemptions(corpusRoot)).toThrow(
      "exemptions/tables.jsonl line 2 exempts tables/sorts-mixed-keys, and an earlier line already does.",
    );
    rmSync(join(corpusRoot, "exemptions", "tables.jsonl"));
  });

  test("refuses an exemption of a case the corpus does not hold", () => {
    writeList("tables", [{ case: "no-such-case", ...EXEMPT }]);
    expect(() => readExemptions(corpusRoot)).toThrow(
      "exemptions/tables.jsonl line 1 exempts tables/no-such-case, and the corpus holds no such case.",
    );
    rmSync(join(corpusRoot, "exemptions", "tables.jsonl"));
  });

  test("refuses a list whose file name is no area", () => {
    holdCase("choices", "a-case");
    mkdirSync(join(corpusRoot, "exemptions"), { recursive: true });
    writeFileSync(join(corpusRoot, "exemptions", ".jsonl"), `${JSON.stringify({ case: "choices", ...EXEMPT })}\n`);
    expect(() => readExemptions(corpusRoot)).toThrow("The area of an exemption list  is not lowercase words and numbers joined by hyphens.");
    rmSync(join(corpusRoot, "exemptions", ".jsonl"));
  });

  test("refuses a carriage return in the list", () => {
    holdCase("tables", "sorts-mixed-keys");
    mkdirSync(join(corpusRoot, "exemptions"), { recursive: true });
    writeFileSync(join(corpusRoot, "exemptions", "tables.jsonl"), `${JSON.stringify({ case: "sorts-mixed-keys", ...EXEMPT })}\r\n`);
    expect(() => readExemptions(corpusRoot)).toThrow("exemptions/tables.jsonl holds a carriage return");
    rmSync(join(corpusRoot, "exemptions", "tables.jsonl"));
  });

  test("refuses a line that does not follow the schema, naming the file and the line", () => {
    holdCase("strings", "a-case");
    writeList("strings", [{ case: "a-case", ...EXEMPT }, { case: "another" }]);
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

  test("shortens a long name to a fixed length that still tells two titles apart", () => {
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

  test("ends a name two tests of a file would share in a hash of each test's full name", () => {
    expect(titlesShareCaseName("true + 1", "true == 1")).toBe(true);
    expect(titlesShareCaseName("true + 1", "true")).toBe(false);
    const plus = caseNameOfTest("true + 1", 1, "Booleans > true + 1");
    const equals = caseNameOfTest("true == 1", 1, "Booleans > true == 1");
    expect(plus).toMatch(/^true-1-[0-9a-f]{8}$/);
    expect(equals).toMatch(/^true-1-[0-9a-f]{8}$/);
    expect(plus).not.toBe(equals);
    expect(caseNameOfTest("true + 1", 2, "Booleans > true + 1")).toBe(`${plus}-2`);
  });
});
