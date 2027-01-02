import { describe, expect, test } from "vitest";
import { caseText, parseOneCase as parseCase } from "./caseText";
import { checkedRecord, checkedSteps } from "./caseSchema";
import { CasePlayer } from "./CasePlayer";
import { CaseProgram } from "./CaseProgram";

const REF = { area: "debugger", name: "a-case" };

const CREATED = { op: "createVm", ok: true, diagnostics: [] };

const STANDING = { status: "paused", untouched: false, at: null, previous: null, restsAfter: null, callDepth: 1 };

const RUN_FIELDS = { standing: STANDING, diagnostics: [], conditions: [], draws: 0, ambientReads: 0 };

const DECISION = {
  op: "run",
  stop: { kind: "decision", site: "main.sd:2:3", value: true, raised: [] },
  ...RUN_FIELDS,
};

const NO_READS = { globals: [], tables: [], otherTables: 0 };

const filesOf = (steps: object[], records: object[]): string => caseText(REF, steps, records);

describe("the schema of the debug, search, write tracking and reactive steps", () => {
  test("accepts each of their steps and run options", () => {
    checkedSteps(
      [
        { op: "createVm" },
        { op: "setWatches", watches: [{ scope: null, name: "health" }, { scope: "outer", name: "n" }] },
        {
          op: "run",
          options: {
            breakpoints: ["main.sd:2:3"],
            watches: "check",
            decisions: "pause",
            stopAtBeats: false,
            recordExecuted: true,
            recordBeatAddresses: true,
          },
        },
        { op: "threads" },
        { op: "frames", thread: 0 },
        { op: "variables", scope: { kind: "globals" }, as: "globals" },
        { op: "variables", scope: { kind: "frame", thread: 0, frame: 1 }, as: "locals" },
        { op: "setVariable", scope: { kind: "frame", thread: 0, frame: 1 }, name: "n", value: { entries: [] } },
        { op: "setDecisions", verdicts: [{ kind: "condition", site: "main.sd:2:3", value: false }] },
        { op: "extendDecisions", verdicts: [{ kind: "choice", site: "start", choice: "main.sd:3:5" }] },
        { op: "decisionCursors" },
        { op: "snapshotDigest", snapshot: "top", as: "top" },
        { op: "trackWrites", tracking: "on" },
        { op: "takeWriteSummary" },
        { op: "trackChanges", tracking: "off" },
        { op: "callTracked", name: "f", args: [{ kind: "value", value: 1 }, { kind: "table", table: "globals-1" }], as: "f" },
        { op: "textTracked", value: { kind: "value", value: null } },
        { op: "textTracked", value: { kind: "text", text: [{ kind: "text", text: "Ada" }] } },
        { op: "textTracked", value: { kind: "table", table: "globals-1" } },
        { op: "textTracked", value: { kind: "function", function: "globals-2" } },
        { op: "takeChanges", as: "c" },
        { op: "takeChanges", as: "d", table: "written" },
        { op: "setEntry", table: "written", key: 1, value: { entries: [] } },
        { op: "setEntry", table: "written", key: { $number: "nan" }, value: null },
        { op: "restoreChanges", changes: "c" },
        { op: "defineOf", path: ["item", "axe"] },
        { op: "defineOf", table: "written" },
        { op: "sibling" },
      ],
      "steps",
    );
  });

  test("refuses a breakpoint that is not a position, a verdict of a kind the format does not have and a tracking that is neither on nor off", () => {
    expect(() => checkedSteps([{ op: "createVm" }, { op: "run", options: { breakpoints: [12] } }], "steps")).toThrow(/is not the steps/);
    expect(() =>
      checkedSteps([{ op: "createVm" }, { op: "setDecisions", verdicts: [{ kind: "jump", site: "main.sd:2:3", value: true }] }], "steps"),
    ).toThrow(/is not the steps/);
    expect(() => checkedSteps([{ op: "createVm" }, { op: "trackWrites", tracking: "paused" }], "steps")).toThrow(/is not the steps/);
    expect(() => checkedSteps([{ op: "createVm" }, { op: "frames" }], "steps")).toThrow(/is not the steps/);
    expect(() => checkedSteps([{ op: "createVm" }, { op: "textTracked" }], "steps")).toThrow(/is not the steps/);
    expect(() => checkedSteps([{ op: "createVm" }, { op: "setEntry", table: "t", key: true, value: 1 }], "steps")).toThrow(/is not the steps/);
    expect(() => checkedSteps([{ op: "createVm" }, { op: "textTracked", value: { kind: "table", table: 7 } }], "steps")).toThrow(/is not the steps/);
    expect(() => checkedSteps([{ op: "createVm" }, { op: "defineOf", path: [] }], "steps")).toThrow(/is not the steps/);
    expect(() => checkedSteps([{ op: "createVm" }, { op: "defineOf", path: ["item"], table: "t" }], "steps")).toThrow(/is not the steps/);
  });

  test("accepts each of their records, and refuses a thread's id or a digest's value", () => {
    for (const record of [
      DECISION,
      { op: "run", stop: { kind: "breakpoint" }, ...RUN_FIELDS, breaks: [{ kind: "address", address: "main.sd:2:3" }, { kind: "write", watch: 0 }] },
      { op: "run", stop: { kind: "chose", site: "start", caption: null, choices: [], index: 0 }, ...RUN_FIELDS, executed: ["main.sd:2:3"], instructionStarts: { executed: [0], diagnostics: [0] }, beatAddresses: [] },
      { op: "setWatches" },
      { op: "threads", threads: [{ current: true }] },
      { op: "frames", frames: [{ kind: "function", name: "hurt", scope: "hurt", address: "main.sd:2:3" }] },
      { op: "frames", frames: null },
      { op: "variables", variables: [{ name: "n", value: { kind: "value", value: { $number: "nan" } } }, { name: "t", value: { kind: "table", table: "v-1" } }] },
      { op: "setVariable", ok: false, failure: { kind: "boundElsewhere" } },
      { op: "setEntry", ok: true },
      { op: "setEntry", ok: false, failure: { kind: "staleTable" } },
      { op: "decisionCursors", taken: 1, conditions: [{ site: "main.sd:2:3", taken: 1 }], choices: [] },
      { op: "snapshotDigest", digest: null },
      { op: "takeWriteSummary", ...NO_READS, captures: 0, visits: ["visits:shop"], calls: 2, random: true },
      { op: "callTracked", ok: true, values: [{ kind: "function", function: "f-1" }], reads: NO_READS, diagnostics: [], conditions: [], draws: 0, ambientReads: 0 },
      { op: "callTracked", ok: false, failure: { kind: "staleArgument", index: 0 } },
      { op: "callTracked", ok: false, failure: { kind: "raised", reads: NO_READS, diagnostics: [], conditions: [], draws: 0, ambientReads: 0 } },
      { op: "textTracked", ok: true, text: "table: 0x00000001", reads: NO_READS, diagnostics: [], conditions: [], draws: 0, ambientReads: 0 },
      { op: "textTracked", ok: false, failure: { kind: "paused" } },
      { op: "textTracked", ok: false, failure: { kind: "staleArgument", index: 0 } },
      { op: "textTracked", ok: false, failure: { kind: "raised", reads: NO_READS, diagnostics: [], conditions: [], draws: 0, ambientReads: 0 } },
      { op: "takeChanges", ...NO_READS },
      { op: "sibling", ok: true, diagnostics: [] },
      { op: "defineOf", ok: true, type: null, name: "item" },
      { op: "defineOf", ok: false, failure: { kind: "notTable", depth: 1 } },
      { op: "defineOf", ok: false, failure: { kind: "staleTable" } },
    ]) {
      checkedRecord(record, "record");
    }
    expect(() => checkedRecord({ op: "threads", threads: [{ id: 2, current: true }] }, "record")).toThrow(/is not an expected record/);
    expect(() => checkedRecord({ op: "snapshotDigest", digest: "8f3a:91" }, "record")).toThrow(/is not an expected record/);
    expect(() => checkedRecord({ op: "takeChanges", globals: [], tables: [7], otherTables: 0 }, "record")).toThrow(/is not an expected record/);
    expect(() => checkedRecord({ op: "defineOf", ok: false, failure: { kind: "notTable" } }, "record")).toThrow(/is not an expected record/);
    expect(() => checkedRecord({ op: "textTracked", ok: true, text: "Ada", diagnostics: [], conditions: [], draws: 0, ambientReads: 0 }, "record")).toThrow(
      /is not an expected record/,
    );
    expect(() => checkedRecord({ op: "textTracked", ok: false, failure: { kind: "staleArgument", index: 1 } }, "record")).toThrow(
      /is not an expected record/,
    );
    checkedRecord({ op: "decisionCursors", taken: 1, conditions: [], choices: [{ site: "start", taken: 1 }] }, "record");
    expect(() => checkedRecord({ op: "decisionCursors", taken: 1, conditions: [{ site: "start", taken: 1 }], choices: [] }, "record")).toThrow(
      /is not an expected record/,
    );
  });
});

describe("reading a case with debug, search and reactive steps", () => {
  test("refuses a verdict at a position no earlier record gave a decision site", () => {
    const verdict = { op: "extendDecisions", verdicts: [{ kind: "condition", site: "main.sd:2:3", value: true }] };
    const pause = { op: "run", options: { decisions: "pause" } };
    expect(parseCase(REF, filesOf([{ op: "createVm" }, pause, verdict], [CREATED, DECISION, { op: "extendDecisions" }])).steps).toHaveLength(3);
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, verdict, pause], [CREATED, { op: "extendDecisions" }, DECISION]))).toThrow(
      "Step 2 of debugger/a-case names main.sd:2:3 in a verdict, and no earlier record gave that position to a decision site, a menu's site or a choice.",
    );
  });

  test("refuses a verdict at a position only a record before a setProgram step gave", () => {
    const verdict = { op: "extendDecisions", verdicts: [{ kind: "condition", site: "main.sd:2:3", value: true }] };
    const pause = { op: "run", options: { decisions: "pause" } };
    const set = { op: "setProgram", ok: true, declarations: "carried", diagnostics: [] };
    const files = (steps: object[], records: object[]): string =>
      caseText(REF, steps, records, [{ edit: "more", file: "main.sd", text: "scene start\nend\n" }]);
    const edit = { op: "setProgram", edit: "more" };
    expect(parseCase(REF, files([{ op: "createVm" }, edit, pause, verdict], [CREATED, set, DECISION, { op: "extendDecisions" }])).steps).toHaveLength(4);
    expect(() => parseCase(REF, files([{ op: "createVm" }, pause, edit, verdict], [CREATED, DECISION, set, { op: "extendDecisions" }]))).toThrow(
      "Step 4 of debugger/a-case names main.sd:2:3 in a verdict, and no earlier record gave that position to a decision site, a menu's site or a choice.",
    );
  });

  test("refuses a set of reads or a list of cursors out of order or listing a name twice", () => {
    const changes = (globals: string[]): [object[], object[]] => [
      [{ op: "createVm" }, { op: "takeChanges", as: "c" }],
      [CREATED, { op: "takeChanges", globals, tables: [], otherTables: 0 }],
    ];
    expect(parseCase(REF, filesOf(...changes(["bag", "gold"]))).steps).toHaveLength(2);
    expect(() => parseCase(REF, filesOf(...changes(["gold", "bag"])))).toThrow(
      "Record 2 of debugger/a-case lists the global bag after gold, and a record lists them once each in UTF-16 code unit order.",
    );
    expect(() => parseCase(REF, filesOf(...changes(["gold", "gold"])))).toThrow(
      "Record 2 of debugger/a-case lists the global gold after gold, and a record lists them once each in UTF-16 code unit order.",
    );
    const cursors = (...sites: [string, number][]) => ({ op: "decisionCursors", taken: 2, conditions: sites.map(([site, taken]) => ({ site, taken })), choices: [] });
    const read = (record: object) => parseCase(REF, filesOf([{ op: "createVm" }, { op: "decisionCursors" }], [CREATED, record]));
    expect(read(cursors(["main.sd:12:3", 1], ["main.sd:12:3", 2], ["main.sd:7:3", 1])).steps).toHaveLength(2);
    expect(() => read(cursors(["main.sd:7:3", 1], ["main.sd:12:3", 1]))).toThrow(
      "Record 2 of debugger/a-case lists the cursor at main.sd:12:3 after the one at main.sd:7:3, and a record sorts cursors by site in UTF-16 code unit order and then by taken.",
    );
    expect(() => read(cursors(["main.sd:12:3", 2], ["main.sd:12:3", 1]))).toThrow(/lists the cursor at main.sd:12:3 after the one at main.sd:12:3/);
  });

  test("takes a verdict's site from the site of a decision cursor, of a condition or of a menu", () => {
    const verdict = { op: "extendDecisions", verdicts: [{ kind: "choice", site: "main.sd:4:3", choice: "main.sd:4:3" }] };
    const cursors = { op: "decisionCursors", taken: 1, conditions: [], choices: [{ site: "main.sd:4:3", taken: 1 }] };
    expect(parseCase(REF, filesOf([{ op: "createVm" }, { op: "decisionCursors" }, verdict], [CREATED, cursors, { op: "extendDecisions" }])).steps).toHaveLength(3);
    const conditions = { ...cursors, choices: [], conditions: [{ site: "main.sd:4:3", taken: 1 }] };
    expect(parseCase(REF, filesOf([{ op: "createVm" }, { op: "decisionCursors" }, verdict], [CREATED, conditions, { op: "extendDecisions" }])).steps).toHaveLength(3);
  });

  test("refuses a thread named before a threads step listed the threads", () => {
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, { op: "frames", thread: 0 }], [CREATED, { op: "frames", frames: null }]))).toThrow(
      "Step 2 of debugger/a-case names a thread by its place in a threads record, and no threads step came before it.",
    );
  });

  test("refuses a table no earlier record named, as an argument and in a set", () => {
    const named = [
      { op: "variables", scope: { kind: "globals" }, as: "g" },
      { op: "variables", variables: [{ name: "bag", value: { kind: "table", table: "g-1" } }] },
    ];
    const call = (table: string) => ({ op: "callTracked", name: "same", args: [{ kind: "table", table }], as: "same" });
    const called = { op: "callTracked", ok: true, values: [], reads: NO_READS, diagnostics: [], conditions: [], draws: 0, ambientReads: 0 };
    expect(parseCase(REF, filesOf([{ op: "createVm" }, named[0]!, call("g-1")], [CREATED, named[1]!, called])).steps).toHaveLength(3);
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, named[0]!, call("g-2")], [CREATED, named[1]!, called]))).toThrow(
      "Step 3 of debugger/a-case passes the table g-2, and no earlier record gave a table that name.",
    );
    expect(() =>
      parseCase(REF, filesOf([{ op: "createVm" }, { op: "takeChanges", as: "c" }], [CREATED, { op: "takeChanges", globals: [], tables: ["g-1"], otherTables: 0 }])),
    ).toThrow("Record 2 of debugger/a-case lists the table g-1, and no earlier record gave a table that name.");
    expect(() =>
      parseCase(
        REF,
        filesOf(
          [{ op: "createVm" }, { op: "variables", scope: { kind: "globals" }, as: "g" }],
          [CREATED, { op: "variables", variables: [{ name: "bag", value: { kind: "table", table: "other-1" } }] }],
        ),
      ),
    ).toThrow("Record 2 of debugger/a-case names a table other-1, which is neither g-1, the next name step 2 gives, nor one an earlier record gave a table.");
  });

  test("refuses a name out of sequence, and one name given to a table and a function", () => {
    const variables = (...values: object[]): [object[], object[]] => [
      [{ op: "createVm" }, { op: "variables", scope: { kind: "globals" }, as: "g" }],
      [CREATED, { op: "variables", variables: values.map((value, at) => ({ name: `v${at}`, value })) }],
    ];
    const table = (name: string) => ({ kind: "table", table: name });
    const fn = (name: string) => ({ kind: "function", function: name });
    expect(parseCase(REF, filesOf(...variables(table("g-1"), fn("g-2"), table("g-1")))).steps).toHaveLength(2);
    expect(() => parseCase(REF, filesOf(...variables(table("g-2"))))).toThrow(
      "Record 2 of debugger/a-case names a table g-2, which is neither g-1, the next name step 2 gives, nor one an earlier record gave a table.",
    );
    expect(() => parseCase(REF, filesOf(...variables(table("g-1"), fn("g-1"))))).toThrow(
      "Record 2 of debugger/a-case names a function g-1, which is neither g-2, the next name step 2 gives, nor one an earlier record gave a function.",
    );
  });

  test("counts a table a tracked call first names in its values among its other reads", () => {
    const steps = [{ op: "createVm" }, { op: "callTracked", name: "purse", args: [], as: "purse" }];
    const called = (tables: string[], otherTables: number) => ({
      op: "callTracked",
      ok: true,
      values: [{ kind: "table", table: "purse-1" }],
      reads: { globals: ["bag"], tables, otherTables },
      diagnostics: [],
      conditions: [],
      draws: 0,
      ambientReads: 0,
    });
    expect(parseCase(REF, filesOf(steps, [CREATED, called([], 1)])).steps).toHaveLength(2);
    expect(() => parseCase(REF, filesOf(steps, [CREATED, called(["purse-1"], 0)]))).toThrow(
      "Record 2 of debugger/a-case lists the table purse-1, and no earlier record gave a table that name.",
    );
  });

  test("refuses a tracked text of a table or a function no earlier record named, and reads out of order", () => {
    const got = { op: "callTracked", name: "get", args: [], as: "get" };
    const gave = {
      op: "callTracked",
      ok: true,
      values: [{ kind: "table", table: "get-1" }, { kind: "function", function: "get-2" }],
      reads: NO_READS,
      diagnostics: [],
      conditions: [],
      draws: 0,
      ambientReads: 0,
    };
    const written = (reads: object = NO_READS) => ({ op: "textTracked", ok: true, text: "Ada", reads, diagnostics: [], conditions: [], draws: 0, ambientReads: 0 });
    const read = (value: object, record: object = written()) =>
      parseCase(REF, filesOf([{ op: "createVm" }, got, { op: "textTracked", value }], [CREATED, gave, record]));
    expect(read({ kind: "table", table: "get-1" }, written({ globals: ["bag", "gold"], tables: ["get-1"], otherTables: 0 })).steps).toHaveLength(3);
    expect(read({ kind: "function", function: "get-2" }).steps).toHaveLength(3);
    expect(() => read({ kind: "table", table: "get-3" })).toThrow(
      "Step 3 of debugger/a-case passes the table get-3, and no earlier record gave a table that name.",
    );
    expect(() => read({ kind: "function", function: "get-1" })).toThrow(
      "Step 3 of debugger/a-case passes the function get-1, and no earlier record gave a function that name.",
    );
    expect(() => read({ kind: "table", table: "get-1" }, written({ globals: [], tables: ["get-3"], otherTables: 0 }))).toThrow(
      "Record 3 of debugger/a-case lists the table get-3, and no earlier record gave a table that name.",
    );
    expect(() => read({ kind: "table", table: "get-1" }, written({ globals: ["gold", "bag"], tables: [], otherTables: 0 }))).toThrow(
      "Record 3 of debugger/a-case lists the global bag after gold, and a record lists them once each in UTF-16 code unit order.",
    );
  });

  test("refuses a changed set restored before a takeChanges step took it", () => {
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, { op: "restoreChanges", changes: "c" }], [CREATED, { op: "restoreChanges" }]))).toThrow(
      "Step 2 of debugger/a-case restores the set c, and no earlier takeChanges step took that name.",
    );
  });

  test("reads the name that a takeChanges step gives a table, and refuses one that its record does not list or an earlier one gave", () => {
    const steps = (table: string) => [
      { op: "createVm" },
      { op: "takeChanges", as: "c", table: "written" },
      { op: "takeChanges", as: "d", table },
      { op: "setEntry", table: "written", key: "x", value: 1 },
    ];
    const taken = (...tables: string[]) => ({ op: "takeChanges", globals: [], tables, otherTables: 0 });
    const records = (...tables: string[]) => [CREATED, taken("written"), taken(...tables), { op: "setEntry", ok: true }];
    expect(parseCase(REF, filesOf(steps("other"), records("other", "written"))).steps).toHaveLength(4);
    expect(() => parseCase(REF, filesOf(steps("other"), records("written")))).toThrow(
      "Step 3 of debugger/a-case names a table other, and its record does not list it.",
    );
    expect(() => parseCase(REF, filesOf(steps("written"), records("written")))).toThrow(
      "Step 3 of debugger/a-case names a table written, and an earlier record gave that name.",
    );
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, steps("x")[3]!], [CREATED, { op: "setEntry", ok: true }]))).toThrow(
      "Step 2 of debugger/a-case writes the table written, and no earlier record gave a table that name.",
    );
  });

  test("refuses a table that a defineOf step names and no record of its VM gave, where a sibling step makes another VM", () => {
    const taken = { op: "takeChanges", globals: [], tables: ["written"], otherTables: 0 };
    const defineOf = { op: "defineOf", table: "written" };
    const steps = [{ op: "createVm" }, { op: "takeChanges", as: "c", table: "written" }, defineOf];
    const records = [CREATED, taken, { op: "defineOf", ok: false, failure: { kind: "notDefined" } }];
    expect(parseCase(REF, filesOf(steps, records)).steps).toHaveLength(3);
    const sibling = (list: object[], made: object): object[] => [...list.slice(0, 2), made, list[2]!];
    expect(() => parseCase(REF, filesOf(sibling(steps, { op: "sibling" }), sibling(records, { op: "sibling", ok: true, diagnostics: [] })))).toThrow(
      "Step 4 of debugger/a-case asks for the define of the table written, and no earlier record gave a table that name.",
    );
  });

  test("refuses a digest name that is neither its step's nor an earlier record's", () => {
    const steps = [
      { op: "createVm" },
      { op: "capture", kind: "keyframe", as: "top" },
      { op: "snapshotDigest", snapshot: "top", as: "first" },
      { op: "snapshotDigest", snapshot: "top", as: "second" },
    ];
    const records = (second: string) => [CREATED, { op: "capture", snapshot: "top" }, { op: "snapshotDigest", digest: "first" }, { op: "snapshotDigest", digest: second }];
    expect(parseCase(REF, filesOf(steps, records("first"))).steps).toHaveLength(4);
    expect(parseCase(REF, filesOf(steps, records("second"))).steps).toHaveLength(4);
    expect(() => parseCase(REF, filesOf(steps, records("third")))).toThrow(
      "Record 4 of debugger/a-case names a digest third, which is neither the name step 4 gives nor one an earlier record gave.",
    );
  });

  test("holds a run's breaks, executed list and beat addresses exactly when its step asks for them", () => {
    const run = (options: object) => ({ op: "run", options });
    const record = (fields: object) => ({ op: "run", stop: { kind: "stepLimit" }, ...RUN_FIELDS, ...fields });
    expect(parseCase(REF, filesOf([{ op: "createVm" }, run({ watches: "check" })], [CREATED, record({ breaks: [] })])).steps).toHaveLength(2);
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, run({ watches: "check" })], [CREATED, record({})]))).toThrow(
      "Record 2 of debugger/a-case lacks breaks, which a run record holds exactly when its step asks for it.",
    );
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, run({})], [CREATED, record({ executed: [] })]))).toThrow(
      "Record 2 of debugger/a-case holds executed, which a run record holds exactly when its step asks for it.",
    );
    expect(() => parseCase(REF, filesOf([{ op: "createVm" }, run({ recordExecuted: true })], [CREATED, record({ executed: [] })]))).toThrow(
      "Record 2 of debugger/a-case lacks instructionStarts, which a run record holds exactly when its step asks for it.",
    );
  });

  test("refuses a breakpoint in a file the project does not hold", () => {
    expect(() =>
      parseCase(REF, filesOf([{ op: "createVm" }, { op: "run", options: { breakpoints: ["other.sd:1:1"] } }], [CREATED, { op: "run", stop: { kind: "stepLimit" }, ...RUN_FIELDS, breaks: [] }])),
    ).toThrow("Step 2 of debugger/a-case sets a breakpoint at other.sd:1:1, and the project holds no other.sd.");
  });

  test("refuses, when played, a breakpoint at a position no instruction has", () => {
    const player = new CasePlayer(new CaseProgram(new Map([["main.sd", "scene start\n  Hi.\nend\n"]])));
    player.play({ op: "createVm" });
    expect(() => player.play({ op: "run", options: { breakpoints: ["main.sd:9:1"] } })).toThrow(
      "A breakpoint names main.sd:9:1, and no instruction of the program has that position.",
    );
  });
});
