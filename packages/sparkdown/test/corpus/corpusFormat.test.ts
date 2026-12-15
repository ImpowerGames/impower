import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { parseCase, readCase, readExemptions } from "./caseFiles";
import type { Files, Plain } from "./caseFormat";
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

describe("reading a case from its files", () => {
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

  const filesOf = (steps: object[], records: object[], more: [string, string][] = []): Files =>
    new Map([
      ["main.sd", "scene start\nend\n"],
      ["case.json", '{ "area": "saves", "layer": "story" }\n'],
      ["steps.json", `${JSON.stringify(steps)}\n`],
      ["expected.jsonl", records.map((record) => `${JSON.stringify(record)}\n`).join("")],
      ...more,
    ]);

  const CREATED = { op: "createVm", ok: true, diagnostics: [] };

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

  test("refuses a blank line in the records, naming the line as it stands in the file", () => {
    const files = new Map(filesOf([{ op: "createVm" }], [CREATED]));
    files.set("expected.jsonl", `\n${JSON.stringify(CREATED)}\n`);
    expect(() => parseCase(REF, files)).toThrow("saves/a-case/expected.jsonl line 1 is blank");
  });

  test("refuses records whose last line has no line feed", () => {
    const files = new Map(filesOf([{ op: "createVm" }], [CREATED]));
    files.set("expected.jsonl", JSON.stringify(CREATED));
    expect(() => parseCase(REF, files)).toThrow(/does not end its last line with a line feed/);
  });

  test("refuses a record that is not of its step's operation", () => {
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, { op: "standing" }], [CREATED, ENDED]))).toThrow(
      "saves/a-case/expected.jsonl line 2 is the record of run, and step 2 is standing.",
    );
  });

  test("refuses a case without main.sd", () => {
    const files = new Map(filesOf([{ op: "createVm" }], [CREATED]));
    files.delete("main.sd");
    files.set("other.sd", "scene start\nend\n");
    expect(() => parseCase(REF, files)).toThrow("saves/a-case holds no main.sd, the script its story is compiled from.");
  });

  test("refuses a position in a file the project does not hold", () => {
    const placed = { ...ENDED, standing: { ...ENDED.standing, at: "absent.sd:900:1" } };
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, { op: "run" }], [CREATED, placed]))).toThrow(
      "saves/a-case/expected.jsonl line 2 places at at absent.sd:900:1, and the project holds no absent.sd.",
    );
    const inDisplay = { ...ENDED, stop: { ...ENDED.stop, last: { parts: [], tags: [], display: [{ at: "absent.sd:1:1" }] } } };
    parseCase(REF, filesOf([{ op: "createVm" }, { op: "run" }], [CREATED, inDisplay]));
  });

  test("refuses a file path that is not a path inside the case's folder", () => {
    const files = new Map(filesOf([{ op: "createVm" }], [CREATED]));
    files.set("wrong//path.sd", "x\n");
    expect(() => parseCase(REF, files)).toThrow("saves/a-case names a file wrong//path.sd, which is not a portable path inside its folder.");
    for (const path of ["notes\\intro.sd", "notes/intro.sd.", "chap:1.sd", "CON.sd", "notes/lpt1", ".hidden.sd"]) {
      const odd = new Map(filesOf([{ op: "createVm" }], [CREATED]));
      odd.set(path, "x\n");
      expect(() => parseCase(REF, odd)).toThrow(`saves/a-case names a file ${path}, which is not a portable path inside its folder.`);
    }
  });

  test("refuses two paths one file system would hold as one, or a reserved name in other letters", () => {
    const alias = new Map(filesOf([{ op: "createVm" }], [CREATED]));
    alias.set("CASE.JSON", "{}\n");
    expect(() => parseCase(REF, alias)).toThrow("saves/a-case names the files case.json and CASE.JSON, which a file system that ignores case holds as one.");
    const edits = new Map(filesOf([{ op: "createVm" }], [CREATED]));
    edits.set("Edits/more/main.sd", "x\n");
    expect(() => parseCase(REF, edits)).toThrow("saves/a-case names a file Edits/more/main.sd, which a file system that ignores case puts at edits.");
    const folders = new Map(filesOf([{ op: "createVm" }], [CREATED]));
    folders.set("Assets/a.sd", "x\n");
    folders.set("assets/b.sd", "x\n");
    expect(() => parseCase(REF, folders)).toThrow("saves/a-case spells one folder both Assets and assets, which a file system that ignores case holds as one.");
  });

  test("refuses text a case's files cannot hold as UTF-8 that reads back the same", () => {
    const surrogate = new Map(filesOf([{ op: "createVm" }], [CREATED]));
    surrogate.set("notes.sd", "\ud800\n");
    expect(() => parseCase(REF, surrogate)).toThrow("saves/a-case/notes.sd holds a lone UTF-16 surrogate");
    const marked = new Map(filesOf([{ op: "createVm" }], [CREATED]));
    marked.set("notes.sd", "\ufeffscene notes\nend\n");
    expect(() => parseCase(REF, marked)).toThrow("saves/a-case/notes.sd begins with a byte order mark");
  });

  test("refuses marks that record the case from a path outside the repository", () => {
    const files = new Map(filesOf([{ op: "createVm" }], [CREATED]));
    files.set("case.json", `${JSON.stringify({ area: "saves", layer: "story", recordedFrom: { file: "../outside.test.ts", test: "t" } })}\n`);
    expect(() => parseCase(REF, files)).toThrow("saves/a-case/case.json records the case from ../outside.test.ts, which is not a path inside the repository.");
  });

  test("refuses an empty folder in a case", () => {
    const corpusRoot = mkdtempSync(join(tmpdir(), "corpus-empty-"));
    try {
      const folder = join(corpusRoot, "cases", "saves", "a-case");
      mkdirSync(join(folder, "edits", "unused"), { recursive: true });
      for (const [path, text] of filesOf([{ op: "createVm" }], [CREATED])) {
        writeFileSync(join(folder, path), text);
      }
      expect(() => readCase(corpusRoot, REF)).toThrow("saves/a-case/edits/unused is an empty folder, and a case holds none.");
    } finally {
      rmSync(corpusRoot, { recursive: true, force: true });
    }
  });

  test("refuses a file that is not UTF-8", () => {
    const corpusRoot = mkdtempSync(join(tmpdir(), "corpus-utf8-"));
    try {
      const folder = join(corpusRoot, "cases", "saves", "a-case");
      mkdirSync(folder, { recursive: true });
      for (const [path, text] of filesOf([{ op: "createVm" }], [CREATED])) {
        writeFileSync(join(folder, path), text);
      }
      writeFileSync(join(folder, "main.sd"), Buffer.from([0x73, 0xff, 0x0a]));
      expect(() => readCase(corpusRoot, REF)).toThrow(/main\.sd is not UTF-8 text/);
    } finally {
      rmSync(corpusRoot, { recursive: true, force: true });
    }
  });

  test("refuses a carriage return in any file", () => {
    const files = new Map(filesOf([{ op: "createVm" }], [CREATED]));
    files.set("main.sd", "scene start\r\nend\r\n");
    expect(() => parseCase(REF, files)).toThrow(/main\.sd holds a carriage return/);
  });

  test("refuses a key written twice in one object, which would hide what the first one held", () => {
    const files = new Map(filesOf([{ op: "createVm" }, { op: "global", name: "x" }], [CREATED, { op: "global", ok: true, value: 1 }]));
    files.set("expected.jsonl", `${JSON.stringify(CREATED)}\n{"op":"global","ok":true,"value":-0,"value":1}\n`);
    expect(() => parseCase(REF, files)).toThrow(/negative zero as the bare number -0/);
    files.set("expected.jsonl", `${JSON.stringify(CREATED)}\n{"op":"global","ok":true,"value":2,"value":1}\n`);
    expect(() => parseCase(REF, files)).toThrow('saves/a-case/expected.jsonl line 2 writes the key "value" twice in one object.');
    files.set("expected.jsonl", `${JSON.stringify(CREATED)}\n{"op":"global","ok":true,"value":{"a":1,"b":{"a":2}}}\n`);
    parseCase(REF, files);
    files.set("expected.jsonl", `${JSON.stringify(CREATED)}\n{"op":"global","ok":true,"value":[1e-01,1e-0,-1.5e-3,0]}\n`);
    expect(parseCase(REF, files).expected[1]).toMatchObject({ value: [0.1, 1, -0.0015, 0] });
    files.set("expected.jsonl", `${JSON.stringify(CREATED)}\n{"op":"global","ok":true,"value":-0e+1}\n`);
    expect(() => parseCase(REF, files)).toThrow(/negative zero as the bare number -0e\+1/);
    files.set("expected.jsonl", `${JSON.stringify(CREATED)}\n{"op":"global","ok":true,"value":"\\ud800"}\n`);
    expect(() => parseCase(REF, files)).toThrow("saves/a-case/expected.jsonl line 2 holds a string with a lone UTF-16 surrogate, which a case cannot carry.");
  });

  test("refuses negative zero written as a bare number", () => {
    const files = new Map(filesOf([{ op: "createVm" }, { op: "setGlobal", name: "x", value: 0 }], [CREATED, { op: "setGlobal", ok: true }]));
    files.set("steps.json", '[{ "op": "createVm" }, { "op": "setGlobal", "name": "x", "value": -0 }]\n');
    expect(() => parseCase(REF, files)).toThrow(/writes negative zero as the bare number -0/);
  });

  test("refuses an area or a case name that is not lowercase words joined by hyphens", () => {
    const files = filesOf([{ op: "createVm" }], [CREATED]);
    expect(() => parseCase({ area: "saves", name: "Choices" }, files)).toThrow(/case name Choices is not/);
    expect(() => parseCase({ area: "Saves", name: "a-case" }, files)).toThrow(/area Saves is not/);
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

  test("refuses an edit no step applies, and an edit of a file the project lacks", () => {
    const set = { op: "setProgram", ok: true, declarations: "carried", diagnostics: [] };
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }], [CREATED], [["edits/unused/main.sd", "x\n"]]))).toThrow(
      "saves/a-case holds the edit unused, and no step applies it.",
    );
    expect(() =>
      parseCase(REF, filesOf([{ op: "createVm" }, { op: "setProgram", edit: "more" }], [CREATED, set], [["edits/more/other.sd", "x\n"]])),
    ).toThrow("The edit more of saves/a-case replaces other.sd, and the project holds no such file.");
  });
});

describe("the exemption list", () => {
  const corpusRoot = mkdtempSync(join(tmpdir(), "corpus-exemptions-"));

  afterAll(() => {
    rmSync(corpusRoot, { recursive: true, force: true });
  });

  const EXEMPT = { step: 2, field: "stop.kind", reason: "The current VM sorts by text.", ticket: "I-3025" };

  const holdCase = (area: string, name: string): void => {
    mkdirSync(join(corpusRoot, "cases", area, name), { recursive: true });
    writeFileSync(join(corpusRoot, "cases", area, name, "case.json"), "{}\n");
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
