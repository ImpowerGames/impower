import { describe, expect, test } from "vitest";
import { TOP_LEVEL_START } from "../../src/compiler/types/programAddress";
import {
  decodeAssignedGlobal,
  decodeAssignedVariable,
  decodeCalled,
  decodeChanges,
  decodeCheckedSave,
  decodeCursors,
  decodeDeclared,
  decodeDefineOf,
  decodeDiagnostics,
  decodeFrames,
  decodeFunctionName,
  decodeGlobal,
  decodeHistory,
  decodeLoadedSave,
  decodeLoadedSnapshot,
  decodeLoadedValues,
  decodeMade,
  decodeNeeds,
  decodeParsedSave,
  decodeProgramSet,
  decodeReseeded,
  decodeRestored,
  decodeRun,
  decodeSaved,
  decodeSavedAt,
  decodeSavedKey,
  decodeSaveValues,
  decodeSkipped,
  decodeStack,
  decodeStanding,
  decodeStarted,
  decodeThreads,
  decodeTrackedCall,
  decodeTrackedText,
  decodeVariables,
  decodeWriteSummary,
  decodeWrittenEntry,
  encodeArguments,
  encodeChanges,
  encodeEntry,
  encodeRunOptions,
  encodeSaveHistory,
  encodeSaveValues,
  encodeScope,
  encodeStartPreset,
  encodeStartTarget,
  encodeThread,
  encodeValues,
  encodeVariable,
  encodeVerdicts,
  encodeVmOptions,
  encodeWatched,
  encodeWatches,
} from "../../src/rust-vm/wire";
import type { Literal, Standing, Value } from "../../src/vm";

const ADDRESS = 2 ** 21 + 12;

const AT = [12, 0, 0x20, 0, 0, 0, 0, 0];

const READY_BYTES = [1, 0, 1, ...AT, 0, 0, 1, 0, 0, 0];

const READY: Standing = {
  status: "ready",
  untouched: false,
  at: ADDRESS,
  previous: null,
  restsAfter: null,
  callDepth: 1,
};

const OBSERVED_NOTHING = { breaks: [], executed: [], instructionStarts: { executed: [], diagnostics: [] } };

const text = (value: string): number[] => [...new TextEncoder().encode(value)];

const counted = (value: string): number[] => [text(value).length, 0, 0, 0, ...text(value)];

const NOTHING_OBSERVED = new Array<number>(16).fill(0);

const HEADER_BYTES = [3, 0, 0, 0, 0, 0, 0, 0, ...counted("program"), ...counted("2"), ...counted("1.0")];

const HEADER = { format: 3, engine: "program", engineVersion: "2", gameVersion: "1.0" };

const bytes = (...parts: (number | number[])[]): Uint8Array => Uint8Array.from(parts.flat());

describe("the wire form of the Rust VM's results, read as crates/spark-wire/src/result.rs writes it", () => {
  test("a standing is its fields in order", () => {
    expect(decodeStanding(bytes(READY_BYTES))).toEqual(READY);
    expect(decodeStanding(bytes(0, 1, 0, 1, AT, 0, 1, 0, 0, 0))).toEqual({
      status: "stopped",
      untouched: true,
      at: null,
      previous: ADDRESS,
      restsAfter: null,
      callDepth: 1,
    });
  });

  test("a made VM is the flag and what its declarations raised and decided", () => {
    expect(decodeMade(bytes(1, 0, 0, 0, 0, 0, 0, 0, 0))).toEqual({ ok: true, diagnostics: [], conditions: [] });

    const diagnostics = [1, 0, 0, 0, 0, 3, 0, 0, 0, ...text("No."), 1, ...AT, ...AT, 2, 0, 0, 0];
    const conditions = [1, 0, 0, 0, ...AT, 1];
    expect(decodeMade(bytes(1, diagnostics, conditions))).toEqual({
      ok: true,
      diagnostics: [{ severity: "error", message: "No.", address: ADDRESS, declaration: ADDRESS, global: 2 }],
      conditions: [{ site: ADDRESS, value: true }],
    });
  });

  test("a start is the flag or why the story was not placed, a stack its addresses, and a reset what the declarations raised", () => {
    const nothing = [0, 0, 0, 0];
    expect(decodeStarted(bytes(1, nothing, nothing, [1, 0, 0, 0, ...counted("hi"), 1]))).toEqual({
      ok: true,
      diagnostics: [],
      conditions: [],
      skipped: [{ key: "hi", reason: "wrongType" }],
    });
    expect(decodeStarted(bytes(0, 0, 2, 0, 0, 0, text("hi")))).toEqual({
      ok: false,
      failure: { kind: "unknownFlow", name: "hi" },
    });
    expect(decodeStarted(bytes(0, 1, AT))).toEqual({
      ok: false,
      failure: { kind: "unknownAddress", address: ADDRESS },
    });
    expect(decodeStack(bytes(0, 0, 0, 0))).toEqual([]);
    expect(decodeStack(bytes(2, 0, 0, 0, AT, AT))).toEqual([ADDRESS, ADDRESS]);
    expect(decodeDeclared(bytes(0, 0, 0, 0, 0, 0, 0, 0))).toEqual({ diagnostics: [], conditions: [] });
  });

  test("the values of a story are its keys with their literals, its frames, and how far it has come", () => {
    const table = [5, 1, 2, 0, 0, 0, 0, 2, 1, ...[4, ...counted("k")], 3, 0, 0, 0, 0, 0, 0, 0xf8, 0x3f];
    const values = [2, 0, 0, 0, ...counted("seed"), 0, ...counted("store:t"), ...table];
    const scopes = [2, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, ...counted("x"), 1, 1, ...counted("f"), 0];
    const links = [1, 0, 0, 0, ...counted("x"), 0, 0, 0, 0, 1, 0, 0, 0];
    const inside = [1, ...counted("hi"), 1, ...AT, ...scopes, 1, 0, 0, 0, ...counted("hi"), ...links];
    const nowhere = [0, 0, ...new Array<number>(12).fill(0)];
    const turn = new Array<number>(8).fill(0xff);
    const visited = [1, 0, 0, 0, ...counted("visits:hi"), 2, 0, 0, 0, 0, 0, 0, 0];

    expect(decodeSaveValues(bytes(values, [2, 0, 0, 0], inside, nowhere, [9, 0, 0, 0], turn, visited))).toEqual({
      values: [
        { key: "seed", value: null },
        { key: "store:t", value: { entries: [{ value: true }, { key: "k", value: 1.5 }], partial: true } },
      ],
      frames: [
        {
          flow: "hi",
          address: ADDRESS,
          scopes: [[], [{ name: "x", value: false }, { name: "f" }]],
          scopeFlows: ["hi"],
          links: [{ name: "x", frame: 0, scope: 1 }],
        },
        { flow: null, address: null, scopes: [], scopeFlows: [], links: [] },
      ],
      draw: 9,
      turn: -1,
      visitedAt: { "visits:hi": 2 },
    });
  });

  test("a reseed, a skipped value, a saved key, a load of values and a define's name are what they hold or why there is none", () => {
    expect([decodeReseeded(bytes(1)), decodeReseeded(bytes(0, 0)), decodeReseeded(bytes(0, 1))]).toEqual([
      { ok: true },
      { ok: false, failure: { kind: "touched" } },
      { ok: false, failure: { kind: "drawn" } },
    ]);
    expect(decodeSkipped(bytes(1, 0, 0, 0, counted("hi"), 0))).toEqual([{ key: "hi", reason: "unknownKey" }]);
    expect([decodeSavedKey(bytes(0)), decodeSavedKey(bytes(1, counted("hi")))]).toEqual([null, "hi"]);
    expect(decodeLoadedValues(bytes(1))).toEqual({ ok: true });
    expect(decodeLoadedValues(bytes(0, 0, counted("No.")))).toEqual({ ok: false, failure: { kind: "unreadable", message: "No." } });
    expect(decodeDefineOf(bytes(1, 0, counted("item")))).toEqual({ ok: true, type: null, name: "item" });
    expect(decodeDefineOf(bytes(1, 1, counted("item"), counted("axe")))).toEqual({ ok: true, type: "item", name: "axe" });
    const failures = [[0], [1], [2, 3, 0, 0, 0], [3]].map((kind) => decodeDefineOf(bytes(0, kind)));
    expect(failures).toMatchObject([
      { failure: { kind: "unknownGlobal" } },
      { failure: { kind: "staleTable" } },
      { failure: { kind: "notTable", depth: 3 } },
      { failure: { kind: "notDefined" } },
    ]);
  });

  test("a restore and a load of a snapshot are the flag or why the story did not go back", () => {
    expect([decodeRestored(bytes(1)), decodeLoadedSnapshot(bytes(1))]).toEqual([{ ok: true }, { ok: true }]);
    expect(decodeRestored(bytes(0, 0))).toEqual({ ok: false, failure: { kind: "staleSnapshot" } });
    expect(decodeRestored(bytes(0, 1, 0))).toEqual({ ok: false, failure: { kind: "unplaced", flow: null } });
    expect(decodeRestored(bytes(0, 1, 1, 4, 0, 0, 0, text("side")))).toEqual({
      ok: false,
      failure: { kind: "unplaced", flow: "side" },
    });
    expect(decodeLoadedSnapshot(bytes(0, 0))).toEqual({ ok: false, failure: { kind: "staleSnapshot" } });
    expect(decodeLoadedSnapshot(bytes(0, 1))).toEqual({ ok: false, failure: { kind: "unloadable" } });
  });

  test("the snapshots one needs are a list of ids or none, and the history its records", () => {
    const id = [9, 0, 0, 0, 1, 0, 0, 0];

    expect(decodeNeeds(bytes(0))).toBeNull();
    expect(decodeNeeds(bytes(1, 1, 0, 0, 0, id))).toEqual([2 ** 32 + 9]);
    expect(decodeHistory(bytes(1, 0, 0, 0, id, 1, 0, 1, 1, 0, 0, 0, AT))).toEqual([
      { snapshot: 2 ** 32 + 9, waited: true, rewindFloor: false, decisionsFixed: true, decisions: [ADDRESS] },
    ]);
  });

  test("a save is the flag and its text or why none was written", () => {
    expect(decodeSaved(bytes(1, counted("{}"), 0, 0, 0, 0))).toEqual({ ok: true, save: "{}", watched: [] });
    expect(
      decodeSaved(bytes(1, counted("{}"), [1, 0, 0, 0, 2, 0, 0, 0], [3, 0, 0, 0, 0, 0, 0, 0], [4, 0, 0, 0, 0, 0, 0, 0])),
    ).toEqual({ ok: true, save: "{}", watched: [{ watch: 2, savedAs: 3, lineage: 4 }] });
    expect(decodeSaved(bytes(0, 0))).toEqual({ ok: false, failure: { kind: "noBeatStart" } });
    expect(decodeSaved(bytes(0, 1))).toEqual({ ok: false, failure: { kind: "outOfMemory" } });
    expect(decodeSavedAt(bytes(1, counted("{}")))).toEqual({ ok: true, save: "{}" });
    expect(decodeSavedAt(bytes(0, 0))).toEqual({ ok: false, failure: { kind: "staleSnapshot" } });
    expect(decodeSavedAt(bytes(0, 1))).toEqual({ ok: false, failure: { kind: "unrestorable" } });
    expect(decodeSavedAt(bytes(0, 2))).toEqual({ ok: false, failure: { kind: "outOfMemory" } });
    expect((["beat", "history", "reached"] as const).map(encodeSaveHistory)).toEqual([0, 1, 2]);
  });

  test("a read save is the flag and its header or why it was refused", () => {
    const newer = { ok: false, failure: { kind: "newerFormat", format: 4, message: "Hm." } };
    const unplaced = { ok: false, failure: { kind: "unplaced", flow: "side", message: "No." } };

    expect(decodeParsedSave(bytes(1, HEADER_BYTES))).toEqual({ ok: true, header: HEADER });
    expect(decodeParsedSave(bytes(0, 0, counted("No.")))).toEqual({ ok: false, failure: { kind: "unreadable", message: "No." } });
    expect(decodeParsedSave(bytes(0, 1, 4, 0, 0, 0, 0, 0, 0, 0, counted("Hm.")))).toEqual(newer);
    expect(decodeCheckedSave(bytes(1))).toEqual({ ok: true });
    expect(decodeCheckedSave(bytes(0, 2, counted("side"), counted("No.")))).toEqual(unplaced);
    expect(decodeLoadedSave(bytes(0, 2, counted("side"), counted("No.")))).toEqual(unplaced);
    expect(() => decodeParsedSave(bytes(0, 2, counted("side"), counted("No.")))).toThrow("reading a save places nothing");
    expect(() => decodeCheckedSave(bytes(0, 3))).toThrow("a save's failure of kind 3");
  });

  test("a loaded save is its report, the menu it passed and what was raised", () => {
    const start = [1, ...HEADER_BYTES, 1, 0, 0, 0, 2, 0, 0, 0, 1, 1, 0, 0, 0, ...counted("Hm.")];
    const report = { header: HEADER, beat: 1, beats: 2, exact: true, warnings: ["Hm."], chosen: null };
    const menu = [1, 1, ...AT, 0, 1, 0, 0, 0, ...AT, ...new Array<number>(12).fill(0)];
    const raised = [1, 0, 0, 0, 1, ...counted("Mind."), 0];

    expect(decodeLoadedSave(bytes(start, 0, 0, 0, 0, 0, 0))).toEqual({ ok: true, report, chose: null, diagnostics: [] });
    for (const [kind, chosen] of [[1, "taken"], [2, "unplaced"]] as const) {
      expect(decodeLoadedSave(bytes(start, kind, menu, raised))).toEqual({
        ok: true,
        report: { ...report, chosen },
        chose: { site: ADDRESS, caption: null, choices: [{ index: 0, address: ADDRESS, parts: [], tags: [] }], index: 0 },
        diagnostics: [{ severity: "warning", message: "Mind.", address: null }],
      });
    }
  });

  test("a failure is its kind and what the kind holds", () => {
    expect(decodeMade(bytes(0, 0, 4, 0, 0, 0, text("Bad.")))).toEqual({
      ok: false,
      failure: { kind: "malformed", message: "Bad." },
    });
    expect(decodeMade(bytes(0, 1, 5, 0, 0, 0, text("No f."), 1, 0, 0, 0, text("f")))).toEqual({
      ok: false,
      failure: { kind: "unknownFunction", name: "f", message: "No f." },
    });
  });

  test("a program that was set is whether the declarations ran again, and one that was not is why", () => {
    const nothing = [0, 0, 0, 0, 0, 0, 0, 0];
    const declared = { diagnostics: [], conditions: [] };

    expect(decodeProgramSet(bytes(1, 0, nothing))).toEqual({ ok: true, declarations: "carried", ...declared });
    expect(decodeProgramSet(bytes(1, 1, nothing))).toEqual({ ok: true, declarations: "rerun", ...declared });
    expect(decodeProgramSet(bytes(0, 2, 3, 0, 0, 0, text("No.")))).toEqual({
      ok: false,
      failure: { kind: "wrongBase", message: "No." },
    });
    expect(decodeProgramSet(bytes(0, 0, 4, 0, 0, 0, text("Bad.")))).toEqual({
      ok: false,
      failure: { kind: "malformed", message: "Bad." },
    });
    expect(decodeProgramSet(bytes(0, 1, 5, 0, 0, 0, text("None."), 3, 0, 0, 0, text("odd")))).toEqual({
      ok: false,
      failure: { kind: "unknownFunction", name: "odd", message: "None." },
    });
  });

  test("the warnings before a printed line are a list of diagnostics", () => {
    const warning = [1, 5, 0, 0, 0, ...text("Mind."), 1, ...AT];

    expect(decodeDiagnostics(bytes(0, 0, 0, 0))).toEqual([]);
    expect(decodeDiagnostics(bytes(1, 0, 0, 0, warning))).toEqual([
      { severity: "warning", message: "Mind.", address: ADDRESS },
    ]);
  });

  test("a run that finished a line is the beat and the rest of the result", () => {
    const parts = [1, 0, 0, 0, 0, 4, 0, 0, 0, ...text("Hi.\n")];
    const tags = [1, 0, 0, 0, 1, 0, 0, 0, ...text("t")];
    const display = [1, 0, 0, 0, 6, 1, 0, 0, 0, 4, 0, 0, 0, ...text("text"), 5, 1, 0, 0, 0, 4, 3, 0, 0, 0, ...text("Hi.")];
    const rest = [7, 0, 0, 0, 0, 0, 0, 0, ...new Array<number>(12).fill(0), 2, 0, 0, 0, 3, 0, 0, 0, ...NOTHING_OBSERVED];

    expect(decodeRun(bytes(0, parts, tags, display, READY_BYTES, rest))).toEqual({
      stop: {
        kind: "beat",
        beat: { parts: [{ kind: "text", text: "Hi.\n" }], tags: ["t"], display: [{ text: ["Hi."] }] },
      },
      standing: READY,
      steps: 7,
      diagnostics: [],
      conditions: [],
      beatAddresses: [],
      draws: 2,
      ambientReads: 3,
      ...OBSERVED_NOTHING,
    });
  });

  test("a run that shows a menu is its site, its caption and its choices", () => {
    const caption = [1, 1, 0, 0, 0, 0, 1, 0, 0, 0, ...text("?"), 0, 0, 0, 0, 0, 0, 0, 0];
    const choices = [
      ...[2, 0, 0, 0],
      ...[...AT, 1, 0, 0, 0, 0, 2, 0, 0, 0, ...text("Go"), 1, 0, 0, 0, 1, 0, 0, 0, ...text("t")],
      ...[...AT, 0, 0, 0, 0, 0, 0, 0, 0],
    ];
    const rest = [3, ...READY_BYTES.slice(1), ...new Array<number>(44).fill(0)];
    const shown = [
      { index: 0, address: ADDRESS, parts: [{ kind: "text", text: "Go" }], tags: ["t"] },
      { index: 1, address: ADDRESS, parts: [], tags: [] },
    ];

    const run = decodeRun(bytes(1, 1, AT, caption, choices, rest));

    expect(run.stop).toEqual({
      kind: "choices",
      site: ADDRESS,
      caption: { parts: [{ kind: "text", text: "?" }], tags: [], display: [] },
      choices: shown,
    });
    expect(run.standing.status).toBe("choosing");
    expect(decodeRun(bytes(1, 0, 0, choices, rest)).stop).toEqual({
      kind: "choices",
      site: TOP_LEVEL_START,
      caption: null,
      choices: shown,
    });
  });

  test("a part of each kind is its kind and what the kind holds", () => {
    const string = (value: string) => [4, value.length, 0, 0, 0, ...text(value)];
    const key = (value: string) => [value.length, 0, 0, 0, ...text(value)];
    const parts = [
      [3, 0, 0, 0, 1, 1, 0, 0, 0, ...text("r")],
      [2, 6, 2, 0, 0, 0, ...key("name"), ...string("b"), ...key("closes"), 2],
      [3, 6, 3, 0, 0, 0, ...key("kind"), ...string("load"), ...key("assets"), 5, 0, 0, 0, 0, ...key("clauses"), 6, 0, 0, 0, 0],
    ];

    const run = decodeRun(bytes(0, parts.flat(), new Array<number>(8).fill(0), READY_BYTES, new Array<number>(44).fill(0)));

    expect(run.stop).toEqual({
      kind: "beat",
      beat: {
        parts: [
          { kind: "raw", text: "r" },
          { kind: "tag", tag: { name: "b", closes: true } },
          { kind: "directive", directive: { kind: "load", assets: [], clauses: {} } },
        ],
        tags: [],
        display: [],
      },
    });
  });

  test("a call is what it returned or why it returned nothing, and a global its value or none", () => {
    const record = (severity: number) => [
      ...[1, 0, 0, 0, severity, 3, 0, 0, 0, ...text("No."), 0],
      ...[0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0],
    ];
    const did = (severity: string) => ({
      diagnostics: [{ severity, message: "No.", address: null }],
      conditions: [],
      draws: 1,
      ambientReads: 2,
    });

    expect(decodeCalled(bytes(1, 1, 0, 0, 0, 2, record(1)))).toEqual({ ok: true, values: [true], ...did("warning") });
    expect(decodeCalled(bytes(0, 2, record(0)))).toEqual({ ok: false, failure: { kind: "raised", ...did("error") } });
    expect(decodeCalled(bytes(0, 0))).toEqual({ ok: false, failure: { kind: "unknownFunction" } });
    expect(decodeCalled(bytes(0, 1))).toEqual({ ok: false, failure: { kind: "paused" } });
    expect(decodeGlobal(bytes(1, 0))).toEqual({ value: null });
    expect(decodeGlobal(bytes(0))).toBeNull();
  });

  test("a tracked call is a call's answer with references and what it read", () => {
    const id = [7, 0, 0, 0, 0, 0, 0, 0];
    const read = [1, 0, 0, 0, 2, 0, 0, 0, ...text("hp"), 1, 0, 0, 0, ...id];
    const rest = [...read, ...new Array<number>(8).fill(0), 1, 0, 0, 0, 2, 0, 0, 0];
    const reads = { globals: ["hp"], tables: [7] };
    const did = { reads, diagnostics: [], conditions: [], draws: 1, ambientReads: 2 };

    expect(decodeChanges(bytes(read))).toEqual(reads);
    expect(encodeChanges(reads)).toEqual(bytes(read));
    expect(decodeTrackedCall(bytes(1, 1, 0, 0, 0, 2, id, rest))).toEqual({ ok: true, values: [{ kind: "table", table: 7 }], ...did });
    expect(decodeTrackedText(bytes(1, 2, 0, 0, 0, text("hi"), rest))).toEqual({ ok: true, text: "hi", ...did });
    expect(decodeTrackedCall(bytes(0, 2, rest))).toEqual({ ok: false, failure: { kind: "raised", ...did } });
    expect(decodeTrackedText(bytes(0, 2, rest))).toEqual({ ok: false, failure: { kind: "raised", ...did } });
    expect(decodeTrackedCall(bytes(0, 0))).toEqual({ ok: false, failure: { kind: "unknownFunction" } });
    expect(decodeTrackedCall(bytes(0, 1))).toEqual({ ok: false, failure: { kind: "paused" } });
    expect(decodeTrackedCall(bytes(0, 3, 2, 0, 0, 0))).toEqual({ ok: false, failure: { kind: "staleArgument", index: 2 } });
    expect(decodeTrackedText(bytes(0, 3, 0, 0, 0, 0))).toEqual({ ok: false, failure: { kind: "staleArgument", index: 0 } });
    expect(() => decodeTrackedText(bytes(0, 0))).toThrow("a text names none");
    expect(() => decodeTrackedCall(bytes(0, 4))).toThrow("a tracked call's failure of kind 4");
  });

  test("a write from outside is done or the kind of what refused it", () => {
    expect(decodeAssignedGlobal(bytes(1))).toEqual({ ok: true });
    expect(decodeAssignedGlobal(bytes(0, 1))).toEqual({ ok: false, failure: { kind: "constant" } });
    expect(decodeWrittenEntry(bytes(1))).toEqual({ ok: true });
    expect(decodeWrittenEntry(bytes(0, 0))).toEqual({ ok: false, failure: { kind: "staleTable" } });
    expect(() => decodeWrittenEntry(bytes(0, 3))).toThrow("a failure to write an entry of kind 3");
  });

  test("an argument is a value, story text or the number of an id, and a number that is no id is 0", () => {
    const written = [
      ...[5, 0, 0, 0, 0, 2, 1, 1, 0, 0, 0],
      ...[6, 2, 0, 0, 0, 4, 0, 0, 0, ...text("kind"), 4, 3, 0, 0, 0, ...text("raw")],
      ...[4, 0, 0, 0, ...text("text"), 4, 1, 0, 0, 0, ...text("x")],
      ...[2, 7, 0, 0, 0, 0, 0, 0, 0],
      ...[3, 9, 0, 0, 0, 0, 0, 0, 0],
      ...[2, 0, 0, 0, 0, 0, 0, 0, 0],
    ];
    expect(
      encodeArguments([
        { kind: "value", value: true },
        { kind: "text", text: [{ kind: "raw", text: "x" }] },
        { kind: "table", table: 7 },
        { kind: "function", function: 9 },
        { kind: "table", table: NaN },
      ]),
    ).toEqual(bytes(written));
    expect(encodeEntry("k", true)).toEqual(bytes(4, 1, 0, 0, 0, text("k"), 2));
    expect(encodeEntry(1.5, null)).toEqual(bytes(3, 0, 0, 0, 0, 0, 0, 0xf8, 0x3f, 0));
  });

  test("the options and the arguments of a call are written as crates/spark-wire/src/input.rs reads them", () => {
    expect(encodeVmOptions({ processEscapes: false })).toEqual(bytes(0, 1, 0, 0));
    expect(encodeVmOptions({ rewindBeats: 2.5, saveHistory: -1 })).toEqual(bytes(1, 1, 1, 2, 0, 0, 0, 1, 0, 0, 0, 0));
    expect(encodeRunOptions({})).toEqual(bytes(new Array<number>(15).fill(0)));
    expect(encodeRunOptions({ history: "record" })).toEqual(encodeRunOptions({}));
    expect(encodeRunOptions({ tunnelAtBase: "error" })).toEqual(encodeRunOptions({}));
    expect(encodeRunOptions({ stopAtBeats: true, decisions: "take", watches: "ignore" })).toEqual(encodeRunOptions({}));
    expect(encodeRunOptions({ breakpoints: [NaN, TOP_LEVEL_START] })).toEqual(encodeRunOptions({}));
    expect(
      encodeRunOptions({
        steps: 9.7,
        callbackSteps: -1,
        callDepth: 2 ** 40,
        recordBeatAddresses: true,
        tunnelAtBase: "end",
        history: "skip",
        stopAtBeats: false,
        decisions: "pause",
        within: "hi",
        recordExecuted: true,
        breakpoints: [ADDRESS],
        watches: "check",
      }),
    ).toEqual(
      bytes(
        [1, 9, 0, 0, 0, 0, 0, 0, 0],
        [1, 0, 0, 0, 0, 0, 0, 0, 0],
        [1, 0xff, 0xff, 0xff, 0xff],
        [1, 1, 1, 1, 1],
        [1, 2, 0, 0, 0, ...text("hi")],
        [1, 1, 0, 0, 0, ...AT, 1],
      ),
    );
    expect(
      encodeVerdicts([
        { kind: "condition", site: ADDRESS, value: true },
        { kind: "choice", site: TOP_LEVEL_START, choice: ADDRESS },
        { kind: "choice", site: ADDRESS, choice: ADDRESS },
      ]),
    ).toEqual(bytes(3, 0, 0, 0, 0, AT, 1, 1, 0, AT, 1, 1, AT, AT));
    expect(encodeValues([null, true, 1.5, { k: ["hi"] }])).toEqual(
      bytes(
        [4, 0, 0, 0, 0, 2],
        [3, 0, 0, 0, 0, 0, 0, 0xf8, 0x3f],
        [6, 1, 0, 0, 0, 1, 0, 0, 0, ...text("k")],
        [5, 1, 0, 0, 0, 4, 2, 0, 0, 0, ...text("hi")],
      ),
    );
  });

  test("a start target is written as crates/spark-wire/src/input.rs reads it", () => {
    const table: Literal = { entries: [{ value: true }, { key: "k", value: 1.5 }] };
    const written = [
      ...[1, 2, 0, 0, 0, ...text("hi"), 2, 0, 0, 0, 0],
      ...[5, 0, 2, 0, 0, 0, 0, 2],
      ...[1, 4, 1, 0, 0, 0, ...text("k"), 3, 0, 0, 0, 0, 0, 0, 0xf8, 0x3f],
    ];

    expect(encodeStartTarget({ kind: "beginning" })).toEqual(bytes(0));
    expect(encodeStartTarget({ kind: "flow", name: "hi", args: [null, table] })).toEqual(bytes(written));
    expect(encodeStartTarget({ kind: "flow", name: "hi" })).toEqual(bytes(1, 2, 0, 0, 0, text("hi"), 0, 0, 0, 0));
    expect(encodeStartTarget({ kind: "address", address: ADDRESS })).toEqual(bytes(2, AT, 0));
    expect(encodeStartTarget({ kind: "address", address: ADDRESS, args: [false] })).toEqual(
      bytes(2, AT, 1, 1, 0, 0, 0, 1),
    );
  });

  test("a start preset and the changes of a story's values are written as crates/spark-wire/src/input.rs reads them", () => {
    const value = [...counted("seed"), 2];
    const five = [5, 0, 0, 0, 0, 0, 0, 0];
    const before = new Array<number>(8).fill(0xff);

    expect(encodeSaveValues([{ key: "seed", value: true }])).toEqual(bytes(1, 0, 0, 0, value));
    expect(encodeStartPreset({ seed: -1, values: [{ key: "seed", value: true }], draw: 9, turn: 5, visitedAt: { hi: 5 } })).toEqual(
      bytes(before, 1, 0, 0, 0, value, 1, 9, 0, 0, 0, 1, five, 1, 0, 0, 0, counted("hi"), five),
    );
    expect(encodeStartPreset({ seed: 5.5, values: [] })).toEqual(bytes(five, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0));
    expect(encodeStartPreset({ seed: 1e300, values: [] }).slice(0, 8)).toEqual(bytes(before.slice(1), 0x7f));
  });

  test("a seed or a turn of a preset that is no number is 0", () => {
    const preset = (number: number) => encodeStartPreset({ seed: number, values: [], turn: number, visitedAt: { hi: number } });

    expect(preset(NaN)).toEqual(preset(0));
    expect(preset(-Infinity)).toEqual(preset(-(2 ** 63)));
  });

  test("a limit that is no number is no limit", () => {
    expect(encodeRunOptions({ steps: NaN, callbackSteps: NaN, callDepth: NaN })).toEqual(encodeRunOptions({}));
  });

  test("a list or a map nested deeper than the VM copies is written as nil", () => {
    const nested = (depth: number, inside: Value): Value => {
      let value = inside;
      for (let at = 0; at < depth; at += 1) value = at % 2 ? { k: value } : [value];
      return value;
    };
    const cyclic: Value[] = [];
    cyclic.push(cyclic);

    for (const past of [nested(1, 1), nested(200, 1), {}]) {
      expect(encodeValues([nested(64, past)])).toEqual(encodeValues([nested(64, null)]));
    }
    expect(encodeValues([nested(64, true)])).not.toEqual(encodeValues([nested(64, null)]));
    expect(encodeValues([cyclic]).length).toBe(4 + 64 * 5 + 1);
  });

  test("a value of each kind is its kind and what the kind holds", () => {
    const numbers = [
      [3, 0, 0, 0, 0, 0, 0, 0xf8, 0x3f],
      [3, 0, 0, 0, 0, 0, 0, 0, 0x80],
      [3, 0, 0, 0, 0, 0, 0, 0xf8, 0x7f],
    ];
    const display = [1, 0, 0, 0, 5, 6, 0, 0, 0, 0, 1, 2, ...numbers.flat()];
    const empty = new Array<number>(8).fill(0);
    const rest = new Array<number>(44).fill(0);

    const run = decodeRun(bytes(0, empty, display, READY_BYTES, rest));

    expect(run.stop).toEqual({
      kind: "beat",
      beat: { parts: [], tags: [], display: [[null, false, true, 1.5, -0, NaN]] },
    });
    const negativeZero = run.stop.kind === "beat" ? (run.stop.beat.display[0] as number[])[4] : undefined;
    expect(Object.is(negativeZero, -0)).toBe(true);
  });

  test("a run that ended the story says how and where", () => {
    const rest = [...READY_BYTES, 1, 0, 0, 0, 0, 0, 0, 0, ...new Array<number>(36).fill(0)];
    const ended = (ending: string | null, address: number | null) => ({
      stop: { kind: "ended", ending, last: null, address, tunnelReturn: false },
      standing: READY,
      steps: 1,
      diagnostics: [],
      conditions: [],
      beatAddresses: [],
      draws: 0,
      ambientReads: 0,
      ...OBSERVED_NOTHING,
    });

    expect(decodeRun(bytes(3, 1, 0, 1, AT, 0, rest))).toEqual(ended("fin", ADDRESS));
    expect(decodeRun(bytes(3, 2, 0, 1, AT, 0, rest))).toEqual(ended("out", ADDRESS));
    expect(decodeRun(bytes(3, 3, 0, 0, 0, rest))).toEqual(ended("error", null));
    expect(decodeRun(bytes(3, 0, 0, 0, 0, rest))).toEqual(ended(null, null));
  });

  test("a run that a limit stopped is the limit's kind and a paused standing", () => {
    const pausedBytes = [2, ...READY_BYTES.slice(1)];
    const paused: Standing = { ...READY, status: "paused" };
    const rest = [...pausedBytes, 5, 0, 0, 0, 0, 0, 0, 0, ...new Array<number>(36).fill(0)];
    const stoppedBy = (kind: string) => ({
      stop: { kind },
      standing: paused,
      steps: 5,
      diagnostics: [],
      conditions: [],
      beatAddresses: [],
      draws: 0,
      ambientReads: 0,
      ...OBSERVED_NOTHING,
    });

    expect(decodeStanding(bytes(pausedBytes))).toEqual(paused);
    expect(decodeRun(bytes(4, rest))).toEqual(stoppedBy("stepLimit"));
    expect(decodeRun(bytes(5, rest))).toEqual(stoppedBy("depthLimit"));
    expect(decodeRun(bytes(6, rest))).toEqual(stoppedBy("breakpoint"));
    expect(decodeRun(bytes(7, AT, 1, 1, 1, 0, 0, 0, AT, rest)).stop).toEqual({
      kind: "decision",
      site: ADDRESS,
      value: true,
      raised: [ADDRESS],
    });
    expect(decodeRun(bytes(7, AT, 0, 0, 0, 0, 0, rest)).stop).toEqual({
      kind: "decision",
      site: ADDRESS,
      value: null,
      raised: [],
    });
    expect(decodeRun(bytes(8, 4, 0, 0, 0, text("shop"), rest)).stop).toEqual({ kind: "left", scene: "shop" });
  });

  test("a menu whose choice a verdict took is the menu and the choice's index", () => {
    const rest = [...READY_BYTES, 1, 0, 0, 0, 0, 0, 0, 0, ...new Array<number>(36).fill(0)];
    const choices = [1, 0, 0, 0, ...AT, 0, 0, 0, 0, 0, 0, 0, 0];

    expect(decodeRun(bytes(2, 0, 0, choices, 0, 0, 0, 0, rest)).stop).toEqual({
      kind: "chose",
      site: TOP_LEVEL_START,
      caption: null,
      choices: [{ index: 0, address: ADDRESS, parts: [], tags: [] }],
      index: 0,
    });
  });

  test("the cursors are how many verdicts were taken in all and at each site", () => {
    const written = [5, 0, 0, 0, 1, 0, 0, 0, ...AT, 2, 0, 0, 0, 2, 0, 0, 0, 0, 1, 0, 0, 0, 1, ...AT, 2, 0, 0, 0];

    expect(decodeCursors(bytes(written))).toEqual({
      taken: 5,
      conditions: [{ site: ADDRESS, taken: 2 }],
      choices: [
        { site: TOP_LEVEL_START, taken: 1 },
        { site: ADDRESS, taken: 2 },
      ],
    });
  });

  test("a write summary is its fields in order", () => {
    const lists = [1, 0, 0, 0, 4, 0, 0, 0, ...text("gold"), 1, 0, 0, 0, 7, 0, 0, 0, 0, 0, 0, 0];
    const counts = [3, 0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 9, 0, 0, 0, 0, 0, 0, 0, 1];

    expect(decodeWriteSummary(bytes(lists, counts))).toEqual({
      globals: ["gold"],
      tables: [7],
      captures: 3,
      visits: [2, 0],
      calls: 9,
      random: true,
    });
  });

  test("a run that an error ended holds its last beat, its diagnostic and its condition", () => {
    const last = [1, 1, 0, 0, 0, 0, 3, 0, 0, 0, ...text("Hi."), 0, 0, 0, 0, 0, 0, 0, 0];
    const steps = [9, 0, 0, 0, 0, 0, 0, 0];
    const warning = [1, 3, 0, 0, 0, ...text("Hm."), 0];
    const diagnostics = [2, 0, 0, 0, ...warning, 0, 3, 0, 0, 0, ...text("No."), 1, ...AT];
    const conditions = [1, 0, 0, 0, ...AT, 0];
    const rest = [...steps, ...diagnostics, ...conditions, 1, 0, 0, 0, ...AT, ...new Array<number>(24).fill(0)];

    expect(decodeRun(bytes(3, 3, last, 0, 1, READY_BYTES, rest))).toEqual({
      stop: {
        kind: "ended",
        ending: "error",
        last: { parts: [{ kind: "text", text: "Hi." }], tags: [], display: [] },
        address: null,
        tunnelReturn: true,
      },
      standing: READY,
      steps: 9,
      diagnostics: [
        { severity: "warning", message: "Hm.", address: null },
        { severity: "error", message: "No.", address: ADDRESS },
      ],
      conditions: [{ site: ADDRESS, value: false }],
      beatAddresses: [ADDRESS],
      draws: 0,
      ambientReads: 0,
      ...OBSERVED_NOTHING,
    });
  });

  test("the variables are names and references, each by its kind", () => {
    const name = (letter: string) => [1, 0, 0, 0, ...text(letter)];
    const id = (number: number) => [number, 0, 0, 0, 0, 0, 0, 0];
    const written = [
      ...[...name("a"), 0, 3, 0, 0, 0, 0, 0, 0, 0xf0, 0x3f],
      ...[...name("b"), 0, 4, 1, 0, 0, 0, ...text("x")],
      ...[...name("c"), 1, 1, 0, 0, 0, 0, 2, 0, 0, 0, ...text("hi")],
      ...[...name("d"), 2, ...id(7)],
      ...[...name("e"), 3, ...id(9)],
      ...[...name("f"), 0, 0],
      ...[...name("g"), 0, 2],
    ];

    expect(decodeVariables(bytes(1, 7, 0, 0, 0, written))).toEqual([
      { name: "a", value: { kind: "value", value: 1 } },
      { name: "b", value: { kind: "value", value: "x" } },
      { name: "c", value: { kind: "text", text: [{ kind: "text", text: "hi" }] } },
      { name: "d", value: { kind: "table", table: 7 } },
      { name: "e", value: { kind: "function", function: 9 } },
      { name: "f", value: { kind: "value", value: null } },
      { name: "g", value: { kind: "value", value: true } },
    ]);
    expect(decodeVariables(bytes(1, 0, 0, 0, 0))).toEqual([]);
    expect(decodeVariables(bytes(0))).toBeNull();
    expect(() => decodeVariables(bytes(1, 1, 0, 0, 0, name("a"), 4))).toThrow("a reference of kind 4");
  });

  test("a run that hit something says what and where its instructions begin", () => {
    const breaks = [2, 0, 0, 0, 0, ...AT, 1, 2, 0, 0, 0];
    const starts = [1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
    const head = [6, ...READY_BYTES, 1, 0, 0, 0, 0, 0, 0, 0, ...new Array<number>(20).fill(0)];

    expect(decodeRun(bytes(head, breaks, 1, 0, 0, 0, AT, starts))).toMatchObject({
      stop: { kind: "breakpoint" },
      breaks: [{ kind: "address", address: ADDRESS }, { kind: "write", watch: 2 }],
      executed: [ADDRESS],
      instructionStarts: { executed: [0], diagnostics: [1] },
    });
    expect(() => decodeRun(bytes(head, 1, 0, 0, 0, 2))).toThrow("a break of kind 2");
  });

  test("a thread is its number, a frame its kind, its names and its place, and a function its name", () => {
    const names = [...counted("f"), ...counted("a.f")];
    const frames = [1, 3, 0, 0, 0, 1, ...names, 0, 0, ...names, 1, ...AT, 2, ...names, 0];

    expect(decodeThreads(bytes(2, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 1))).toEqual([
      { id: 0, current: false },
      { id: 3, current: true },
    ]);
    expect(decodeFrames(bytes(frames))).toEqual([
      { kind: "tunnel", name: "f", scope: "a.f", address: null },
      { kind: "function", name: "f", scope: "a.f", address: ADDRESS },
      { kind: "call", name: "f", scope: "a.f", address: null },
    ]);
    expect(decodeFrames(bytes(0))).toBeNull();
    expect(decodeFunctionName(bytes(1, counted("f")))).toBe("f");
    expect(decodeFunctionName(bytes(0))).toBeNull();
  });

  test("an assigned variable is the flag or why it was not assigned", () => {
    expect(decodeAssignedVariable(bytes(1))).toEqual({ ok: true });
    for (const [at, kind] of ["noSuchFrame", "unknownVariable", "constant", "boundElsewhere"].entries()) {
      expect(decodeAssignedVariable(bytes(0, at))).toEqual({ ok: false, failure: { kind } });
    }
  });

  test("the watches, a scope and a variable are written as crates/spark-wire/src/input.rs reads them", () => {
    const frame = { kind: "frame", thread: 1, frame: 2 } as const;
    const inFrame = [1, 1, 0, 0, 0, 2, 0, 0, 0];
    const none = [0xff, 0xff, 0xff, 0xff];

    expect(encodeWatches([{ scope: null, name: "g" }, { scope: "f", name: "n" }])).toEqual(
      bytes(2, 0, 0, 0, 0, counted("g"), 1, counted("f"), counted("n")),
    );
    expect(encodeWatched([{ watch: 2, savedAs: 3, lineage: 4 }])).toEqual(
      bytes(1, 0, 0, 0, 2, 0, 0, 0, [3, 0, 0, 0, 0, 0, 0, 0], [4, 0, 0, 0, 0, 0, 0, 0]),
    );
    expect(encodeScope({ kind: "globals" })).toEqual(bytes(0));
    expect(encodeScope(frame)).toEqual(bytes(inFrame));
    expect(encodeScope({ kind: "frame", thread: -1, frame: NaN })).toEqual(bytes(1, none, none));
    expect(encodeVariable(frame, "n", true)).toEqual(bytes(inFrame, counted("n"), 2));
    expect([0, 1.5, NaN].map(encodeThread)).toEqual([0, 2 ** 32 - 1, 2 ** 32 - 1]);
  });

  test("a text keeps the byte order mark it begins with, and a NUL", () => {
    const marked = "﻿Hi.\u0000";
    const written = [7, 0, 0, 0, ...text(marked)];
    const parts = [1, 0, 0, 0, 0, ...written];
    const tags = [1, 0, 0, 0, ...written];
    const display = [1, 0, 0, 0, 6, 1, 0, 0, 0, ...written, 4, ...written];
    const rest = [...READY_BYTES, ...new Array<number>(44).fill(0)];

    expect(text(marked)).toHaveLength(7);
    expect(decodeRun(bytes(0, parts, tags, display, rest)).stop).toEqual({
      kind: "beat",
      beat: { parts: [{ kind: "text", text: marked }], tags: [marked], display: [{ [marked]: marked }] },
    });
    expect(decodeMade(bytes(0, 1, written, written))).toEqual({
      ok: false,
      failure: { kind: "unknownFunction", name: marked, message: marked },
    });
  });

  test("an answer with a kind this reader does not know, or with bytes left over, is refused by name", () => {
    expect(() => decodeStanding(bytes(7, READY_BYTES.slice(1)))).toThrow("a status of kind 7");
    expect(() => decodeRun(bytes(9))).toThrow("a stop of kind 9");
    expect(() => decodeRun(bytes(3, 4))).toThrow("an ending of kind 4");
    expect(() => decodeStarted(bytes(0, 2))).toThrow("a start's failure of kind 2");
    expect(() => decodeMade(bytes(0, 2))).toThrow("a failure of kind 2");
    expect(() => decodeStanding(bytes(READY_BYTES, 0))).toThrow("its answer ends at byte 17");
  });

  test("a flag that is neither 0 nor 1 is refused where it stands, the flag of an optional value too", () => {
    expect(() => decodeStanding(bytes(1, 2, READY_BYTES.slice(2)))).toThrow(
      "The Rust VM answered with a flag of 2 at byte 1, and a flag is 0 or 1.",
    );
    expect(() => decodeStanding(bytes(1, 0, 7, READY_BYTES.slice(3)))).toThrow("a flag of 7 at byte 2");
    expect(() => decodeMade(bytes(2))).toThrow("a flag of 2 at byte 0");
  });

  test("an answer that ends before what it says it holds is refused where it ends, before anything is made of it", () => {
    expect(() => decodeMade(bytes(0, 0, 10, 0, 0, 0, text("AB")))).toThrow(
      "The Rust VM's answer needs 10 bytes at byte 6, and 2 are left.",
    );
    expect(() => decodeStanding(bytes(1, 0, 1, 12, 0))).toThrow(
      "The Rust VM's answer needs 8 bytes at byte 3, and 2 are left.",
    );
    expect(() => decodeMade(bytes(1, 0xff, 0xff, 0xff, 0x7f))).toThrow(
      "The Rust VM answered with a list of 2147483647 entries at byte 1, and 0 bytes are left.",
    );
  });
});
