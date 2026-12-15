import { describe, expect, test } from "vitest";
import { buildPreviewFixture } from "../../../../scripts/bench/preview-fixture.mjs";
import { loadProgram } from "../../src/program/loadProgram";
import { packProgram } from "../../src/program/packProgram";
import { NO_BASE, type PackedProgram } from "../../src/program/packedProgram";
import {
  PACKED_SECTION_NAMES,
  decodePacked,
  encodePacked,
  isPackedProgram,
} from "../../src/program/packedProgramCodec";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { SymbolKind, parentScene, type SequenceKind } from "../../src/program/ProgramSymbols";
import { derivedParts, sameDerivedParts } from "./derivedParts";
import { describeRoot } from "./describeRoot";
import {
  editingSession,
  firstDifference,
  quietly,
  runtimeFixtureProjects,
  scriptProject,
  shows,
  transcriptOf,
  type ScriptProject,
} from "./packedProgramHarness";

const COMPILE_ERROR_FIXTURES = ["functions/function-call-restrictions"];

const FIXTURES_THAT_SHOW_NOTHING = [
  "bindings/game-ink-back-and-forth",
  "booleans/false-plus-false",
  "booleans/true-plus-one",
  "booleans/true-plus-true",
  "booleans/two-plus-true",
  "conditions/all-switch-branches-fail-is-clean",
  "conditions/empty-conditional-branch",
  "conditions/trivial-condition",
  "diverts/divert-in-conditional",
  "diverts/done-stops-flow",
  "functions/argument-name-collisions",
  "functions/argument-shouldnt-conflict-with-gather",
  "functions/function-and-increment-together",
  "misc/empty",
];

const roundTrip = (root: ProgramRoot, played = transcriptOf(root)) => {
  const packed = packProgram(root);
  const loaded = loadProgram(packed);
  return {
    repacked: firstDifference(packProgram(loaded), packed),
    described: describeRoot(loaded).join("\n") === describeRoot(root).join("\n"),
    rebuilt: sameDerivedParts(loaded, root),
    played: JSON.stringify(transcriptOf(loaded)) === JSON.stringify(played),
  };
};

const ROUND_TRIPPED = { repacked: -1, described: true, rebuilt: true, played: true };

const benchFixtureProject = (): ScriptProject =>
  scriptProject(
    "preview-bench-fixture",
    [...buildPreviewFixture().files].filter(([path]) => path.endsWith(".sd")),
  );

describe("a packed program loads as the program it was packed from", () => {
  test("every runtime fixture packs, loads, and plays as the program read by reference does, from its start and from each flow it names, and each but the listed ones shows a line, a choice or a host call", () => {
    const failed: Record<string, unknown> = {};
    const withoutProgram: string[] = [];
    const silent: string[] = [];
    for (const project of runtimeFixtureProjects()) {
      const root = editingSession(project).compile();
      if (!root) {
        withoutProgram.push(project.name);
        continue;
      }
      const played = transcriptOf(root);
      const outcome = roundTrip(root, played);
      if (!shows(played)) {
        silent.push(project.name);
      }
      if (JSON.stringify(outcome) !== JSON.stringify(ROUND_TRIPPED)) {
        failed[project.name] = outcome;
      }
    }
    expect(failed).toEqual({});
    expect(withoutProgram).toEqual(COMPILE_ERROR_FIXTURES);
    expect(silent).toEqual(FIXTURES_THAT_SHOW_NOTHING);
  }, 300_000);

  test("the preview bench's fixture project packs, loads and plays to the same transcript", () => {
    const root = editingSession(benchFixtureProject()).compile();
    expect(root === undefined).toBe(false);
    expect(roundTrip(root!)).toEqual(ROUND_TRIPPED);
    expect(transcriptOf(root!).beats.length).toBeGreaterThan(100);
  }, 300_000);

  test("a transcript holds what a story shows from its start and from each flow it names: beats, choices, errors, host calls and globals", () => {
    const root = editingSession(
      scriptProject("transcript", [
        [
          "main.sd",
          [
            "external ping(x)",
            "external inspect(table)",
            "store visits = 0",
            "scene start",
            "  First line.",
            "  choose",
            "    * One",
            "      You chose one.",
            "    * Two",
            "      You chose two.",
            "  end",
            "  & visits = visits + nothing.field",
            "  Last line.",
            "end",
            "scene aside",
            "  & visits = 4",
            "  & ping(visits)",
            "  & inspect({ score = 7, inner = { deep = true } })",
            "  A line only its name reaches.",
            "end",
            "function double(n)",
            "  return n * 2",
            "end",
            "",
          ].join("\n"),
        ],
      ]),
    ).compile();
    const transcript = transcriptOf(root!);
    expect(transcript.thrown).toBe(null);
    expect({
      beats: transcript.beats.map((beat) => beat.text),
      menus: transcript.menus.map((menu) => menu.choices.map((choice) => choice.text)),
      errors: transcript.errors.length,
      globals: transcript.globals,
      flows: transcript.flows.map((run) => [run.flow, run.beats.map((beat) => beat.text)]),
      hostCalls: transcript.hostCalls,
    }).toEqual({
      beats: ["First line.\n", "One\n", "You chose one.\n"],
      menus: [["One", "Two"]],
      errors: 1,
      globals: [["visits", "0"]],
      flows: [
        ["start", ["First line.\n", "One\n", "You chose one.\n"]],
        ["aside", ["A line only its name reaches.\n"]],
      ],
      hostCalls: [
        ["ping", 4],
        [
          "inspect",
          [
            ["score", 7],
            ["inner", [["deep", true]]],
          ],
        ],
      ],
    });
    expect(shows(transcript)).toBe(true);
    expect(roundTrip(root!)).toEqual(ROUND_TRIPPED);
  });
});

describe("what a packed program does not hold is rebuilt from what it does", () => {
  const SOURCE = [
    "store hp = 3",
    "scene start",
    "  branch inner",
    "    Inside.",
    "  end",
    "  label here",
    "  & local twice = function(n) return n * 2 end",
    "  {cycle|\"one\"|\"two\"}",
    "  choose",
    "    * Go",
    "      Gone.",
    "  end",
    "  -> finale",
    "end",
    "scene finale",
    "  The end.",
    "end",
    "function double(n)",
    "  return n * 2",
    "end",
    "",
  ].join("\n");

  test("the flows by symbol, each script's flows, the declarations and every definition come back as the compiler built them", () => {
    const root = editingSession(scriptProject("rebuilt", [["main.sd", SOURCE]])).compile()!;
    const file = decodePacked(packProgram(root));
    const loaded = loadProgram(packProgram(root));
    const built = derivedParts(root);
    expect(derivedParts(loaded)).toEqual(built);
    const symbol = (name: string) => root.table.symbolIds.get(name)!;
    const { definitions } = built;
    expect(built.flows.map(([flow]) => root.table.symbols[flow])).toEqual(
      expect.arrayContaining(["start", "start.inner", "finale", "double"]),
    );
    expect(built.scriptFlows).toHaveLength(1);
    expect(built.declarations).toHaveLength(1);
    expect(definitions.parent[symbol("start.inner")]).toBe(symbol("start"));
    expect(definitions.kind[symbol("start.inner")]).toBe(SymbolKind.Branch);
    expect(definitions.sequence[symbol("finale")]).toBeGreaterThanOrEqual(0);
    const here = symbol("start.here");
    expect([definitions.kind[here], definitions.chunk[here]! >= 0, definitions.offset[here]! >= 0]).toEqual([
      SymbolKind.Label,
      true,
      true,
    ]);
    const kinds = new Map(file.sections.kinds!.records.map((record) => [record.key, record.value]));
    expect([...new Set(kinds.values())].sort()).toEqual([
      SymbolKind.Function,
      SymbolKind.Label,
      SymbolKind.Alternator,
      SymbolKind.Choice,
    ]);
    expect(built.flows.some(([flow]) => kinds.has(flow))).toBe(false);
    expect(file.sections.flowOrder).toEqual(built.flows.map(([, sequence]) => sequence));
  });

  test("a branch's parent is the scene its name puts it in, and a branch outside any scene has none", () => {
    const source = [
      "branch starx",
      "  Aside.",
      "end",
      "scene star",
      "  Hall.",
      "  branch inner",
      "    Inside.",
      "  end",
      "end",
      "",
    ].join("\n");
    const root = editingSession(scriptProject("parents", [["main.sd", source]])).compile()!;
    const symbol = (name: string) => root.table.symbolIds.get(name)!;
    const parents = (program: ProgramRoot) =>
      ["starx", "star", "star.inner"].map((name) => program.parentOf(symbol(name)));
    expect(parents(root)).toEqual([-1, -1, symbol("star")]);
    expect(parents(loadProgram(packProgram(root)))).toEqual([-1, -1, symbol("star")]);
    const file = decodePacked(packProgram(root));
    const withoutItsScene = encodePacked({
      header: file.header,
      sections: {
        ...file.sections,
        sequences: {
          removed: [],
          records: file.sections.sequences!.records.map((record) =>
            record.value.owner === -1 && record.value.flow === symbol("star")
              ? { key: record.key, value: { ...record.value, kind: SymbolKind.Branch } }
              : record,
          ),
        },
      },
    });
    expect(parents(loadProgram(withoutItsScene))).toEqual([-1, -1, -1]);
    const renamed: Record<string, string> = { star: "room.upper", "star.inner": "room.upper.inner" };
    const inADottedScene = encodePacked({
      header: file.header,
      sections: {
        ...file.sections,
        symbols: {
          base: 0,
          items: file.sections.symbols!.items.map((name) => renamed[name] ?? name),
        },
      },
    });
    expect(parents(loadProgram(inADottedScene))).toEqual([-1, -1, symbol("star")]);
  });

  test("the one rule for a parent reads a branch's name up to its last dot and takes a scene alone", () => {
    const symbols = new Map([
      ["room", 0],
      ["room.upper", 1],
      ["hall", 2],
    ]);
    const kinds = new Map<number, SequenceKind>([
      [0, SymbolKind.Scene],
      [1, SymbolKind.Scene],
      [2, SymbolKind.Branch],
    ]);
    const parent = (name: string, kind: SequenceKind = SymbolKind.Branch) =>
      parentScene(
        { name, kind },
        (named) => symbols.get(named),
        (scene) => kinds.get(scene),
      );
    expect({
      inADottedScene: parent("room.upper.inner"),
      inAScene: parent("room.side"),
      inABranch: parent("hall.side"),
      inNoFlow: parent("nowhere.side"),
      withNoDot: parent("side"),
      aScene: parent("room.side", SymbolKind.Scene),
      aFunction: parent("room.side", SymbolKind.Function),
    }).toEqual({
      inADottedScene: 1,
      inAScene: 0,
      inABranch: -1,
      inNoFlow: -1,
      withNoDot: -1,
      aScene: -1,
      aFunction: -1,
    });
  });
});

describe("the packed form of a program's values", () => {
  const compiled = (source = "scene start\n  Hello.\nend\n"): PackedProgram => {
    const root = editingSession(scriptProject("values", [["main.sd", source]])).compile();
    const file = decodePacked(packProgram(root!));
    if (!isPackedProgram(file)) {
      throw new Error("A root packs as a program.");
    }
    return file;
  };

  const withSections = (
    file: PackedProgram,
    sections: Partial<PackedProgram["sections"]>,
    header: Partial<PackedProgram["header"]> = {},
  ): Uint8Array =>
    encodePacked({
      header: { ...file.header, ...header },
      sections: { ...file.sections, ...sections },
    });

  const units = (...codes: number[]): string => String.fromCharCode(...codes);

  test("a number keeps its 64 bits, so negative zero, the infinities and NaN survive", () => {
    const file = compiled();
    const numbers = [0, -0, NaN, Infinity, -Infinity, 5e-324, 1.7976931348623157e308, 0.1 + 0.2];
    const root = loadProgram(
      withSections(file, {
        numbers: { base: 0, items: [...file.sections.numbers.items, ...numbers] },
      }),
    );
    const loaded = root.table.numbers.slice(-numbers.length);
    expect(loaded.map((n, i) => Object.is(n, numbers[i]))).toEqual(numbers.map(() => true));
    expect(Object.is(root.table.numbers[root.table.numberIds.get(0)!], 0)).toBe(true);
    expect(Object.is(decodePacked(packProgram(root)).sections.numbers!.items.at(-7), -0)).toBe(true);
  });

  test("a NaN is written one way and read no other way", () => {
    const file = compiled();
    const zero = 0;
    const held = file.sections.numbers.items;
    const written = [NaN, zero / zero, -(zero / zero), Math.sqrt(-1)].map((nan) => {
      const bytes = withSections(file, { numbers: { base: 0, items: [...held, nan] } });
      const view = new DataView(bytes.buffer);
      const at = view.getUint32(36 + 8, true) + 8 + held.length * 8;
      return { bytes, view, at, bits: view.getBigUint64(at, true).toString(16) };
    });
    expect(written.map(({ bits }) => bits)).toEqual([
      "7ff8000000000000",
      "7ff8000000000000",
      "7ff8000000000000",
      "7ff8000000000000",
    ]);
    const { bytes, view, at } = written[0]!;
    expect(Number.isNaN(loadProgram(bytes).table.numbers.at(-1))).toBe(true);
    view.setBigUint64(at, 0x7ff0000000000001n, true);
    expect(() => loadProgram(bytes)).toThrow(
      /holds a NaN at byte \d+ that is not written as the quiet NaN, 7ff8000000000000/,
    );
  });

  test("bytes given as a view into a larger buffer load as the same program", () => {
    const packed = encodePacked(compiled());
    for (const offset of [8, 3]) {
      const buffer = Buffer.alloc(packed.length + 16, 0xff);
      const view = buffer.subarray(offset, offset + packed.length);
      view.set(packed);
      const loaded = loadProgram(view);
      expect(firstDifference(packProgram(loaded), packed)).toBe(-1);
      buffer.fill(0);
      expect(firstDifference(packProgram(loaded), packed)).toBe(-1);
    }
  });

  test.each([
    ["at the top of a definition", '__proto__ = { title = "entry" }', ["__proto__"]],
    ["inside a table of a definition", 'details = { __proto__ = { title = "entry" } }', ["details", "__proto__"]],
  ])("a field an author names __proto__ %s is the record's own field, and packs and loads", (_name, property, path) => {
    const source = ["define cfg as object with", `  ${property}`, "end", "scene start", "  Hello.", "end", ""].join("\n");
    const root = editingSession(scriptProject("fields", [["main.sd", source]])).compile()!;
    const held = (program: ProgramRoot) => {
      let holder: Record<string, unknown> = program.tables!.structDefinitions["object"]!["cfg"];
      const owned: boolean[] = [];
      for (const name of path) {
        owned.push(Object.hasOwn(holder, name) && Object.getPrototypeOf(holder) === Object.prototype);
        holder = holder[name] as Record<string, unknown>;
      }
      return { owned, value: JSON.stringify(holder) };
    };
    const expected = { owned: path.map(() => true), value: '{"title":"entry"}' };
    expect(held(root)).toEqual(expected);
    const packed = packProgram(root);
    const loaded = loadProgram(packed);
    expect(held(loaded)).toEqual(expected);
    expect(firstDifference(packProgram(loaded), packed)).toBe(-1);
  });

  test.each([
    [
      "named __proto__ beside a reference to another define",
      'details = { __proto__ = "kept", sound = audio.example }',
      "object.cfg.details.__proto__",
      ["details", "__proto__"],
    ],
    ["named __proto__ at the top of a definition", '__proto__ = "kept"', "object.cfg.__proto__", ["__proto__"]],
    ["named by an empty text", '[""] = "kept"', 'object.cfg[""]', [""]],
    ["of an ordinary name", 'plain = "kept"', "object.cfg.plain", ["plain"]],
  ])("a field %s is in the record, in the compiler's context and in what a story reads, compiled and loaded", (_name, property, read, path) => {
    const source = [
      "define cfg as object with",
      `  ${property}`,
      "end",
      "scene start",
      `  Read {${read}}.`,
      "end",
      "",
    ].join("\n");
    const project = scriptProject("fields", [["main.sd", source]]);
    const { compiler } = editingSession(project);
    const program = quietly(() => compiler.compile({ textDocument: { uri: project.mainUri } }).program);
    const root = program.chunks!;
    const field = (record: unknown): unknown => {
      let holder = record as Record<string, unknown>;
      for (const name of path.slice(0, -1)) {
        holder = holder[name] as Record<string, unknown>;
      }
      const last = path.at(-1)!;
      return Object.hasOwn(holder, last) ? holder[last] : "no own field";
    };
    const shown = (played: ProgramRoot) => transcriptOf(played).beats.map((beat) => beat.text.trim());
    const packed = packProgram(root);
    const loaded = loadProgram(packed);
    expect({
      record: field(root.tables!.structDefinitions["object"]!["cfg"]),
      context: field(program.context?.["object"]?.["cfg"]),
      compiled: shown(root),
      loadedRecord: field(loaded.tables!.structDefinitions["object"]!["cfg"]),
      loaded: shown(loaded),
      repacked: firstDifference(packProgram(loaded), packed),
    }).toEqual({
      record: "kept",
      context: "kept",
      compiled: ["Read kept."],
      loadedRecord: "kept",
      loaded: ["Read kept."],
      repacked: -1,
    });
  });

  test.each([
    ["only the define names", 'base = "ordinary"', '__proto__ = "kept"', ["__proto__"]],
    ["only the default names", '__proto__ = "kept"', 'plain = "other"', ["__proto__"]],
    ["both the default and the define name", '__proto__ = "default"', '__proto__ = "kept"', ["__proto__"]],
    [
      "the define names inside a table the default also has",
      'details = { size = 1 }',
      'details = { __proto__ = "kept" }',
      ["details", "__proto__"],
    ],
    ["of an ordinary name the define names", 'base = "ordinary"', 'plain = "kept"', ["plain"]],
  ])("a field %s is the define's own field in the compiler's context after the type's default is inherited", (_name, inherited, property, path) => {
    const read = `widget.cfg.${path.join(".")}`;
    const source = [
      "define widget with",
      `  ${inherited}`,
      "end",
      "define cfg as widget with",
      `  ${property}`,
      "end",
      "scene start",
      `  Read {${read}}.`,
      "end",
      "",
    ].join("\n");
    const project = scriptProject("fields", [["main.sd", source]]);
    const { compiler } = editingSession(project);
    const program = quietly(() => compiler.compile({ textDocument: { uri: project.mainUri } }).program);
    let holder = program.context?.["widget"]?.["cfg"] as Record<string, unknown>;
    for (const name of path.slice(0, -1)) {
      holder = holder[name] as Record<string, unknown>;
    }
    const last = path.at(-1)!;
    expect({
      context: Object.hasOwn(holder, last) ? holder[last] : "no own field",
      prototype: Object.getPrototypeOf(holder) === Object.prototype,
      compiled: transcriptOf(program.chunks!).beats.map((beat) => beat.text.trim()),
    }).toEqual({ context: "kept", prototype: true, compiled: ["Read kept."] });
  });

  test.each([
    ["named __proto__", '__proto__ = "kept"', "widget.__proto__", "__proto__"],
    ["named by an empty text", '[""] = "kept"', 'widget[""]', ""],
    ["of an ordinary name", 'plain = "kept"', "widget.plain", "plain"],
  ])("a field %s of a define with no type is in the default the compiler's context gives the type and in what a story reads, compiled and loaded", (_name, property, read, name) => {
    const source = [
      "define widget with",
      `  ${property}`,
      "end",
      "scene start",
      `  Read {${read}}.`,
      "end",
      "",
    ].join("\n");
    const project = scriptProject("defaults", [["main.sd", source]]);
    const { compiler } = editingSession(project);
    const program = quietly(() => compiler.compile({ textDocument: { uri: project.mainUri } }).program);
    const root = program.chunks!;
    const held = program.context?.["widget"]?.["$default"];
    const shown = (played: ProgramRoot) => transcriptOf(played).beats.map((beat) => beat.text.trim());
    expect({
      context: held && Object.hasOwn(held, name) ? held[name] : "no own field",
      compiled: shown(root),
      loaded: shown(loadProgram(packProgram(root))),
    }).toEqual({ context: "kept", compiled: ["Read kept."], loaded: ["Read kept."] });
  });

  test("a string keeps every code unit, a lone surrogate, a NUL and a leading byte order mark among them", () => {
    const file = compiled();
    const strings = [
      "",
      units(0),
      units(0xd800),
      units(0x61, 0xdc00, 0x62),
      units(0xdc00, 0xd800),
      units(0xfeff, 0x6d),
      units(0xd83d, 0xde00),
      units(0x63, 0xe9),
      units(0xd83d, 0xde00, 0xd83d),
    ];
    const root = loadProgram(
      withSections(file, {
        strings: { base: 0, items: [...file.sections.strings.items, ...strings] },
      }),
    );
    expect(root.table.strings.slice(-strings.length)).toEqual(strings);
    expect(
      decodePacked(packProgram(root)).sections.strings!.items.slice(-strings.length),
    ).toEqual(strings);
  });

  test("a surrogate pair written as two three-byte forms is refused", () => {
    const file = compiled();
    const marker = units(0xd800, 0x23, 0x23, 0x23);
    const bytes = withSections(file, {
      strings: { base: 0, items: [...file.sections.strings.items, marker] },
    });
    const written = [0xed, 0xa0, 0x80, 0x23, 0x23, 0x23];
    const at = bytes.findIndex((_, i) => written.every((byte, k) => bytes[i + k] === byte));
    expect(at).toBeGreaterThan(0);
    expect(loadProgram(bytes).table.strings.at(-1)).toBe(marker);
    bytes.set([0xed, 0xb0, 0x80], at + 3);
    expect(() => loadProgram(bytes)).toThrow(/holds a string at byte \d+ that is not UTF-8/);
  });

  test("a program names its sections in the order the format gives them", () => {
    expect(PACKED_SECTION_NAMES).toEqual([
      "strings",
      "numbers",
      "symbols",
      "countIds",
      "symbolRemaps",
      "kinds",
      "labels",
      "runFiles",
      "sequences",
      "chunks",
      "flowOrder",
      "initialization",
      "constantNames",
      "structDefinitions",
      "chunkParts",
      "tags",
      "directives",
    ]);
    expect(compiled().header.base).toBe(NO_BASE);
  });

  test("a struct definition keeps its key order, its nesting and the bits of its numbers", () => {
    const root = editingSession(
      scriptProject("structs", [
        [
          "main.sd",
          [
            "define hero as character with",
            '  name = "Hero"',
            '  color = "#3366cc"',
            "end",
            "define cfg as object with",
            "  speed = 1.5",
            "  flags = { 1, 2, 3 }",
            '  nested = { deep = { deeper = "x" }, on = true }',
            "end",
            "scene start",
            "  Hello.",
            "end",
            "",
          ].join("\n"),
        ],
      ]),
    ).compile();
    const loaded = loadProgram(packProgram(root!));
    const original = root!.tables!.structDefinitions;
    const copy = loaded.tables!.structDefinitions;
    expect(JSON.stringify(copy)).toBe(JSON.stringify(original));
    expect(Object.keys(copy).length).toBeGreaterThan(0);
    expect(Object.getPrototypeOf(copy)).toBe(null);
    expect([...loaded.tables!.constantNames]).toEqual([...root!.tables!.constantNames]);
  });

  test("a struct value of every kind survives, an own key named __proto__ and the numbers JSON cannot hold among them", () => {
    const file = compiled();
    const value = JSON.parse('{"__proto__": 1, "b": [], "a": {}}') as Record<string, unknown>;
    const structDefinitions = {
      zeta: {
        every: {
          nil: null,
          no: false,
          yes: true,
          zero: -0,
          none: NaN,
          most: Infinity,
          text: units(0xd800),
          list: [1, [2, [3]], {}],
          map: value,
          10: "ten",
          2: "two",
        },
        scalar: 7,
      },
      alpha: {},
    };
    const root = loadProgram(withSections(file, { structDefinitions }, { tables: true }));
    const loaded = root.tables!.structDefinitions;
    const every = loaded["zeta"]!["every"];
    expect(Object.keys(loaded)).toEqual(["zeta", "alpha"]);
    expect(Object.keys(every)).toEqual(Object.keys(structDefinitions.zeta.every));
    expect([Object.is(every.zero, -0), Number.isNaN(every.none), every.most]).toEqual([true, true, Infinity]);
    expect([every.nil, every.no, every.yes, every.text]).toEqual([null, false, true, units(0xd800)]);
    expect(every.list).toEqual([1, [2, [3]], {}]);
    expect(Object.keys(every.map)).toEqual(["__proto__", "b", "a"]);
    expect(Object.getPrototypeOf(every.map)).toBe(Object.prototype);
    expect(loaded["zeta"]!["scalar"]).toBe(7);
    expect(firstDifference(packProgram(root), withSections(file, { structDefinitions }, { tables: true }))).toBe(-1);
  });

  test("the story tables and the entry kind a root holds are the header's flags", () => {
    const file = compiled();
    const without = loadProgram(
      withSections(file, { constantNames: [], structDefinitions: {} }, { tables: false, luauEntry: false }),
    );
    expect(without.tables).toBe(null);
    expect(decodePacked(packProgram(without)).header.tables).toBe(false);
    const luau = loadProgram(withSections(file, {}, { tables: true, luauEntry: true }));
    expect(luau.tables!.luauEntry).toBe(true);
    expect(decodePacked(packProgram(luau)).header.luauEntry).toBe(true);
    expect(loadProgram(withSections(file, {}, { tables: true, luauEntry: false })).tables!.luauEntry).toBe(false);
  });

  test("a label and a run file come back under their symbols", () => {
    const file = compiled();
    const symbol = file.sections.sequences.records.find((record) => record.value.flow >= 0)!.value.flow;
    const root = loadProgram(
      withSections(file, {
        labels: { removed: [], records: [{ key: symbol, value: "a shown label" }] },
        runFiles: {
          removed: [],
          records: [{ key: symbol, value: { uri: "inmemory://values/run.luau", label: "run.luau" } }],
        },
      }),
    );
    expect(root.labelOf(symbol)).toBe("a shown label");
    expect(root.runFileOf(symbol)).toEqual({ uri: "inmemory://values/run.luau", label: "run.luau" });
    expect(root.shownLabelOf(symbol)).toBe("run.luau");
    const repacked = decodePacked(packProgram(root)).sections;
    expect(repacked.labels!.records).toEqual([{ key: symbol, value: "a shown label" }]);
    expect(repacked.runFiles!.records.map((record) => record.key)).toEqual([symbol]);
  });

  test("a label is written where it differs from its symbol's name, and a function's own name is not written again", () => {
    const source = "scene start\n  & local twice = function(n) return n * 2 end\n  Hello.\nend\nfunction double(n)\n  return n * 2\nend\n";
    const root = editingSession(scriptProject("labels", [["main.sd", source]])).compile()!;
    const double = root.table.symbolIds.get("double")!;
    expect(root.parts.labels.get(double)).toBe("double");
    const packed = packProgram(root);
    const written = decodePacked(packed).sections.labels!.records;
    expect(written.map((record) => record.key)).not.toContain(double);
    expect(written.length).toBeGreaterThan(0);
    expect(written.every((record) => record.value !== root.table.symbols[record.key])).toBe(true);
    const loaded = loadProgram(packed);
    expect(loaded.labelOf(double)).toBe("double");
    expect(written.map((record) => loaded.labelOf(record.key))).toEqual(
      written.map((record) => root.labelOf(record.key)),
    );
  });

  test("the constant names are written in the order the root holds them, and come back in it", () => {
    const source = "const ZETA = 2\nconst ALPHA = 1\nconst MIDDLE = 3\nscene start\n  Hello.\nend\n";
    const root = editingSession(scriptProject("constants", [["main.sd", source]])).compile()!;
    expect([...root.tables!.constantNames]).toEqual(["ZETA", "ALPHA", "MIDDLE"]);
    const packed = packProgram(root);
    expect(decodePacked(packed).sections.constantNames).toEqual(["ZETA", "ALPHA", "MIDDLE"]);
    expect([...loadProgram(packed).tables!.constantNames]).toEqual(["ZETA", "ALPHA", "MIDDLE"]);
  });

  test.each([
    ["an empty script", ""],
    ["a script of declarations alone", "store hp = 1\nconst LIMIT = 2\n"],
    ["a script of one function", "function f()\n  return 1\nend\n"],
  ])("%s packs and loads", (_name, source) => {
    const root = editingSession(scriptProject("small", [["main.sd", source]])).compile();
    expect(root === undefined).toBe(false);
    expect(roundTrip(root!)).toEqual(ROUND_TRIPPED);
  });
});
