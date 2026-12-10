import { describe, expect, test } from "vitest";
import { loadProgram, loadProgramUpdate } from "../../src/program/loadProgram";
import { packProgram, packProgramUpdate } from "../../src/program/packProgram";
import type { PackedUpdate } from "../../src/program/packedProgram";
import { decodePacked, encodePacked, isPackedProgram } from "../../src/program/packedProgramCodec";
import { ProgramStory } from "../../src/program/ProgramStory";
import { exportCount, exportSymbol } from "../../src/program/ProgramChunk";
import { ProgramRoot, type ProgramRootParts } from "../../src/program/ProgramRoot";
import { SymbolKind } from "../../src/program/ProgramSymbols";
import { EDIT_CASES, TRANSACTIONS } from "../incremental/editCases";
import { type Edit, replaceEdit } from "../incremental/incremental";
import { derivedParts, sameDerivedParts } from "./derivedParts";
import {
  bodyRowsAwayFromTheirHolder,
  editingSession,
  firstDifference,
  quietly,
  scriptProject,
  transcriptOf,
  type EditingSession,
} from "./packedProgramHarness";
import { reseedBinaryTable, storyBeats } from "./programHarness";

const session =(source: string): EditingSession =>
  editingSession(scriptProject("updates", [["main.sd", source]]));

class UpdateChain {
  previous: ProgramRoot | undefined;
  loaded: ProgramRoot | undefined;
  applied = 0;
  unexpected = 0;
  rebuiltOtherwise = 0;
  updates: PackedUpdate[] = [];

  get sections(): Set<string> {
    return new Set(this.updates.flatMap((update) => Object.keys(update.sections)));
  }

  follow(root: ProgramRoot): number {
    if (!this.previous || !this.loaded) {
      this.loaded = loadProgram(packProgram(root));
    } else {
      const update = packProgramUpdate(root, this.previous);
      const decoded = decodePacked(update);
      this.updates.push(decoded);
      const whole = root.generation !== this.previous.generation;
      const expected = whole
        ? isPackedProgram(decoded)
        : decoded.header.base === this.previous.id;
      this.unexpected += expected ? 0 : 1;
      this.loaded = loadProgramUpdate(this.loaded, update);
      this.applied += 1;
    }
    this.previous = root;
    this.rebuiltOtherwise += sameDerivedParts(this.loaded, root) ? 0 : 1;
    return firstDifference(packProgram(this.loaded), packProgram(root));
  }
}

const takenBack = (changes: readonly Edit[], source: string): Edit[] => {
  let shift = 0;
  return [...changes]
    .sort((a, b) => a.from - b.from)
    .map((change) => {
      const from = change.from + shift;
      shift += change.insert.length - (change.to - change.from);
      return {
        from,
        to: from + change.insert.length,
        insert: source.slice(change.from, change.to),
      };
    });
};

const COMPILES_WITHOUT_A_PROGRAM = [
  "fuzzed single change 59",
  "fuzzed transaction 5",
  "fuzzed transaction 35",
  "fuzzed transaction 43",
  "fuzzed transaction 68",
  "fuzzed transaction 129",
];

describe("an update applied to the previous packed program equals a fresh pack of the next", () => {
  test("after each edit of the incremental parser's edit cases, every one of which makes a program", () => {
    const differing: string[] = [];
    const withoutProgram: string[] = [];
    let applied = 0;
    let unexpected = 0;
    let rebuiltOtherwise = 0;
    const strayBodyRows: string[] = [];
    for (const { name, source, steps } of EDIT_CASES) {
      const editing = session(source);
      const chain = new UpdateChain();
      const first = editing.compile();
      if (!first) {
        withoutProgram.push(`${name}, before its edits`);
        continue;
      }
      chain.follow(first);
      steps.forEach((step, i) => {
        const root = editing.edit([step(editing.text)]);
        if (!root) {
          withoutProgram.push(`${name}, edit ${i + 1}`);
          return;
        }
        strayBodyRows.push(
          ...bodyRowsAwayFromTheirHolder(root).map((row) => `${name}, edit ${i + 1}: ${row}`),
        );
        if (chain.follow(root) >= 0) {
          differing.push(`${name}, edit ${i + 1}`);
        }
      });
      applied += chain.applied;
      unexpected += chain.unexpected;
      rebuiltOtherwise += chain.rebuiltOtherwise;
    }
    expect(withoutProgram).toEqual([]);
    expect(differing).toEqual([]);
    expect(unexpected).toBe(0);
    expect(rebuiltOtherwise).toBe(0);
    expect(strayBodyRows).toEqual([]);
    expect(applied).toBe(EDIT_CASES.reduce((count, { steps }) => count + steps.length, 0));
    expect(applied).toBe(164);
  }, 600_000);

  test("after each of the incremental parser's fuzzed transactions, and after each is taken back, but for the listed compiles, which make no program cold either", () => {
    const source = TRANSACTIONS[0]!.source;
    const editing = session(source);
    const chain = new UpdateChain();
    chain.follow(editing.compile()!);
    const differing: string[] = [];
    const withoutProgram: string[] = [];
    const withoutProgramOnlyIncrementally: string[] = [];
    const strayBodyRows: string[] = [];
    const followed = (name: string, root: ProgramRoot | undefined) => {
      if (!root) {
        withoutProgram.push(name);
        if (session(editing.text).compile()) {
          withoutProgramOnlyIncrementally.push(name);
        }
        return;
      }
      strayBodyRows.push(...bodyRowsAwayFromTheirHolder(root).map((row) => `${name}: ${row}`));
      if (chain.follow(root) >= 0) {
        differing.push(name);
      }
    };
    for (const { name, changes } of TRANSACTIONS) {
      followed(name, editing.edit(changes));
      followed(`${name}, taken back`, editing.edit(takenBack(changes, source)));
      if (editing.text !== source) {
        differing.push(`${name} was not taken back`);
      }
    }
    expect(withoutProgramOnlyIncrementally).toEqual([]);
    expect(withoutProgram).toEqual(COMPILES_WITHOUT_A_PROGRAM);
    expect(differing).toEqual([]);
    expect(chain.unexpected).toBe(0);
    expect(chain.rebuiltOtherwise).toBe(0);
    expect(strayBodyRows).toEqual([]);
    expect(chain.applied).toBe(TRANSACTIONS.length * 2 - COMPILES_WITHOUT_A_PROGRAM.length);
    expect(chain.applied).toBe(1002);
  }, 600_000);
});

const STORY = `store hp = 100
const LIMIT = 3
define hero as character with
  name = "Hero"
end

scene start
  First line.
  if hp > LIMIT then
    Strong.
  else
    Weak.
  end
  choose
    * Left
      You go left.
    * Right
      You go right.
  end
  -> finale
end

scene finale
  The end of {hp}.
end

function double(n)
  return n * 2
end
`;

describe("what an update holds", () => {
  const edited = (
    edits: readonly (readonly [string, string])[],
    source = STORY,
  ): UpdateChain => {
    const editing = session(source);
    const chain = new UpdateChain();
    expect(chain.follow(editing.compile()!)).toBe(-1);
    for (const [find, insert] of edits) {
      expect(
        chain.follow(editing.edit([replaceEdit(editing.text, find, insert)])!),
        `after ${JSON.stringify(find)} became ${JSON.stringify(insert)}`,
      ).toBe(-1);
    }
    expect(chain.applied).toBe(edits.length);
    expect(chain.unexpected).toBe(0);
    expect(chain.rebuiltOtherwise).toBe(0);
    return chain;
  };

  test("an edited line of a scene replaces its chunk and its sequence's row, and appends its strings", () => {
    expect([...edited([["First line.", "First line, edited."]]).sections].sort()).toEqual([
      "chunks",
      "sequences",
      "strings",
    ]);
  });

  test("an edited store value replaces the initialization", () => {
    expect([...edited([["store hp = 100", "store hp = 250"]]).sections]).toContain(
      "initialization",
    );
  });

  test("an edited define replaces the struct definitions", () => {
    expect([...edited([['name = "Hero"', 'name = "Heroine"']]).sections]).toContain(
      "structDefinitions",
    );
  });

  test("a define edited to nest 66 tables deep goes in an update and plays", () => {
    const DEPTH = 66;
    const source = [
      "define Tree with",
      "  nested = {}",
      "end",
      "define cfg as Tree with",
      "  nested = { child = 42 }",
      "end",
      "scene start",
      "  Hello.",
      "end",
      "",
    ].join("\n");
    const deep = `nested = ${"{ child = ".repeat(DEPTH)}42${" }".repeat(DEPTH)}`;
    const chain = edited([["nested = { child = 42 }", deep]], source);
    expect([...chain.sections]).toContain("structDefinitions");
    let depth = 0;
    let value: unknown = chain.loaded!.tables!.structDefinitions["Tree"]!["cfg"].nested;
    while (typeof value === "object" && value !== null) {
      value = (value as { child: unknown }).child;
      depth += 1;
    }
    expect([depth, value]).toEqual([DEPTH, 42]);
    expect(transcriptOf(chain.loaded!).beats.map((beat) => beat.text)).toEqual(["Hello.\n"]);
  });

  test("two choices given one label, which the compiler reports and still builds, load cold and as the update that names them", () => {
    const source = [
      "scene start",
      "  choose",
      "    * (same) Hi",
      "      You said hi.",
      "    * (other) Again",
      "      You said it again.",
      "  end",
      "end",
      "",
    ].join("\n");
    const chain = edited([["(other)", "(same)"]], source);
    const root = chain.previous!;
    const exported = [...root.sequences()]
      .flatMap((row) => row.arrays.chunks)
      .map((chunk) =>
        Array.from({ length: exportCount(chunk) }, (_, r) => exportSymbol(chunk, r)),
      )
      .find((symbols) => symbols.length === 2)!;
    expect(exported[0]).toBe(exported[1]);
    const cold = loadProgram(packProgram(root));
    expect(firstDifference(packProgram(cold), packProgram(root))).toBe(-1);
    const played = transcriptOf(chain.loaded!);
    expect(played.menus[0]!.choices.map((choice) => choice.text)).toEqual(["Hi", "Again"]);
    expect(JSON.stringify(played)).toBe(JSON.stringify(transcriptOf(root)));
    expect(JSON.stringify(transcriptOf(cold))).toBe(JSON.stringify(played));
  });

  test("a constant added replaces the constant names", () => {
    expect(
      [...edited([["const LIMIT = 3", "const LIMIT = 3\nconst FLOOR = 1"]]).sections],
    ).toContain("constantNames");
  });

  test("a scene added, renamed and removed replaces the order of the flows and adds its symbols", () => {
    const chain = edited([
      ["function double(n)", "scene extra\n  Extra line.\nend\n\nfunction double(n)"],
      ["scene extra", "scene extras"],
      ["scene extras\n  Extra line.\nend\n\n", ""],
    ]);
    expect([...chain.sections]).toEqual(
      expect.arrayContaining(["flowOrder", "sequences", "chunks", "symbols", "countIds"]),
    );
    expect([...chain.sections]).not.toContain("kinds");
    expect(chain.updates.map((update) => update.sections.flowOrder?.length)).toEqual([4, 4, 3]);
  });

  test("a body added and removed adds and removes its sequence", () => {
    const [added, removed] = edited([
      ["  First line.", "  First line.\n  if hp > 1 then\n    Inner.\n  end"],
      ["  if hp > 1 then\n    Inner.\n  end\n", ""],
    ]).updates;
    const body = added!.sections.sequences!.records.find((record) => record.value.owner >= 0)!;
    expect(added!.sections.chunks!.records.map((record) => record.key)).toContain(body.value.owner);
    expect(body.value.chunks).toHaveLength(1);
    expect(removed!.sections.sequences!.removed).toEqual([body.key]);
    expect(removed!.sections.chunks!.removed).toEqual(
      expect.arrayContaining([body.value.owner, ...body.value.chunks]),
    );
  });

  test("a label, a function written in a statement and an alternator are symbols an update adds", () => {
    const [label, inline, alternator, unlabelled] = edited([
      ["  First line.", "  First line.\n  label here"],
      ["  First line.", "  First line.\n  & local f = function(n) return n + 1 end"],
      ["  First line.", "  First line.\n  {cycle|\"one\"|\"two\"}"],
      ["  label here\n", ""],
    ]).updates;
    const added = [label!, inline!, alternator!].map((update) => {
      const { symbols, countIds, kinds } = update.sections;
      expect(countIds!.items).toHaveLength(symbols!.items.length);
      expect(countIds!.base).toBe(symbols!.base);
      return {
        symbol: symbols!.base,
        named: symbols!.items.map((name) => name.codePointAt(0) !== 0),
        defined: kinds!.records.map((record) => record.key),
        kinds: kinds!.records.map((record) => record.value),
      };
    });
    expect(added.map((update) => update.named)).toEqual([[true], [false], [false]]);
    expect(added.map((update) => update.defined)).toEqual(added.map((update) => [update.symbol]));
    expect(added.map((update) => update.kinds)).toEqual([
      [SymbolKind.Label],
      [SymbolKind.Function],
      [SymbolKind.Alternator],
    ]);
    expect(inline!.sections.labels!.records.map((record) => record.key)).toEqual([added[1]!.symbol]);
    expect(unlabelled!.sections.kinds!.removed).toEqual([added[0]!.symbol]);
    expect(unlabelled!.sections.symbols).toBeUndefined();
  });

  test("a compile that makes no program leaves the next update to follow the last program", () => {
    const editing = session(STORY);
    const chain = new UpdateChain();
    chain.follow(editing.compile()!);
    const first = chain.previous!;
    const broken = editing.edit([replaceEdit(editing.text, "store hp = 100", "store hp = nothing.field")]);
    const mended = editing.edit([replaceEdit(editing.text, "store hp = nothing.field", "store hp = 5")]);
    expect(broken === undefined).toBe(true);
    expect(mended!.since).toBe(first.id);
    expect(chain.follow(mended!)).toBe(-1);
    expect(chain.applied).toBe(1);
    expect(chain.updates[0]!.header.base).toBe(first.id);
  });

  test("an update from two programs back applies to that program", () => {
    const editing = session(STORY);
    const first = editing.compile()!;
    editing.edit([replaceEdit(editing.text, "First line.", "Second line.")]);
    const third = editing.edit([replaceEdit(editing.text, "store hp = 100", "store hp = 7")])!;
    const update = packProgramUpdate(third, first);
    expect(decodePacked(update).header).toMatchObject({ id: third.id, base: first.id });
    expect(Object.keys(decodePacked(update).sections)).toEqual(
      expect.arrayContaining(["strings", "sequences", "chunks", "initialization"]),
    );
    const loaded = loadProgramUpdate(loadProgram(packProgram(first)), update);
    expect(firstDifference(packProgram(loaded), packProgram(third))).toBe(-1);
  });

  test("two updates applied to one loaded program each give their own program", () => {
    const editing = session(STORY);
    const first = editing.compile()!;
    const second = editing.edit([replaceEdit(editing.text, "First line.", "A second line.")])!;
    const third = editing.edit([replaceEdit(editing.text, "The end of", "A third end of")])!;
    const loadedFirst = loadProgram(packProgram(first));
    const loadedSecond = loadProgramUpdate(loadedFirst, packProgramUpdate(second, first));
    const loadedThird = loadProgramUpdate(loadedFirst, packProgramUpdate(third, first));
    expect(firstDifference(packProgram(loadedThird), packProgram(third))).toBe(-1);
    expect(firstDifference(packProgram(loadedSecond), packProgram(second))).toBe(-1);
    expect(firstDifference(packProgram(loadedFirst), packProgram(first))).toBe(-1);
    expect(loadedSecond.table.strings === loadedFirst.table.strings).toBe(true);
    expect(loadedThird.table.strings === loadedFirst.table.strings).toBe(false);
    expect(loadedThird.table.stringIds.get("A third end of ")).toBe(
      third.table.stringIds.get("A third end of "),
    );
    expect(JSON.stringify(transcriptOf(loadedThird))).toBe(JSON.stringify(transcriptOf(third)));
  });

  test("an update applies to the root a compiler built, and the compiler's table is left as it was", () => {
    const editing = session(STORY);
    const first = editing.compile()!;
    const twin = session(STORY);
    const twinFirst = twin.compile()!;
    const twinSecond = twin.edit([replaceEdit(twin.text, "Strong.", "Weak.")])!;
    const twinThird = twin.edit([replaceEdit(twin.text, "First line.", "A line of the twin.")])!;
    const held = (root: ProgramRoot) => [
      root.table.strings.length,
      root.table.numbers.length,
      root.table.symbols.length,
      root.table.countIds.length,
    ];
    const before = held(first);
    const { extent } = first.table;
    expect(before).toEqual([extent.strings, extent.numbers, extent.symbols, extent.symbols]);
    expect(firstDifference(packProgram(first), packProgram(twinFirst))).toBe(-1);
    const unchanged = packProgramUpdate(twinSecond, twinFirst);
    expect(decodePacked(unchanged).sections.strings).toBeUndefined();
    const loadedSecond = loadProgramUpdate(first, unchanged);
    const loadedThird = loadProgramUpdate(loadedSecond, packProgramUpdate(twinThird, twinSecond));
    const direct = loadProgramUpdate(first, packProgramUpdate(twinThird, twinFirst));
    expect(firstDifference(packProgram(loadedSecond), packProgram(twinSecond))).toBe(-1);
    expect(firstDifference(packProgram(loadedThird), packProgram(twinThird))).toBe(-1);
    expect(firstDifference(packProgram(direct), packProgram(twinThird))).toBe(-1);
    expect(held(first)).toEqual(before);
    const second = editing.edit([replaceEdit(editing.text, "First line.", "A line of its own.")])!;
    expect(second.table.strings[before[0]!]).toBe("A line of its own.");
    expect(firstDifference(packProgram(loadProgram(packProgram(second))), packProgram(second))).toBe(-1);
    expect(
      firstDifference(
        packProgram(loadProgramUpdate(first, packProgramUpdate(second, first))),
        packProgram(second),
      ),
    ).toBe(-1);
  });

  test("a root loaded from an update to a compiler's root keeps its remaps when the compiler reseeds", () => {
    const editing = session(STORY);
    const first = editing.compile()!;
    const second = editing.edit([replaceEdit(editing.text, "Strong.", "Weak.")])!;
    const update = packProgramUpdate(second, first);
    expect(decodePacked(update).sections.symbolRemaps).toBeUndefined();
    const onTheCompilers = loadProgramUpdate(first, update);
    const onALoaded = loadProgramUpdate(loadProgram(packProgram(first)), update);
    const held = () => [onTheCompilers, onALoaded].map((root) => root.parts.symbolRemaps.length);
    expect(held()).toEqual([first.generation, first.generation]);
    reseedBinaryTable(editing.compiler);
    expect(first.parts.symbolRemaps.length).toBeGreaterThan(first.generation);
    expect(held()).toEqual([first.generation, first.generation]);
  });

  test("a preview compile between two programs leaves the update between them whole", () => {
    const editing = session(STORY);
    const chain = new UpdateChain();
    chain.follow(editing.compile()!);
    const at = editing.text.indexOf("First line.");
    const before = editing.text.slice(0, at).split("\n");
    const start = { line: before.length - 1, character: before.at(-1)!.length };
    const uri = "inmemory://updates/main.sd";
    const held = chain.previous!.table.extent.strings;
    const previewed = quietly(() =>
      editing.compiler.previewCompile({
        textDocument: { uri, version: editing.compiler.documents.get(uri)!.version },
        contentChanges: [{ range: { start, end: start }, text: "A previewed string. " }],
        root: { uri },
        startFrom: { file: uri, line: start.line },
      } as never),
    );
    expect(previewed.outdated).toBeUndefined();
    expect(previewed.program?.chunks?.id).toBeGreaterThan(chain.previous!.id);
    const previewedStrings = chain.previous!.table.strings.slice(held);
    expect(previewedStrings.join("\n")).toContain("A previewed string.");
    expect(
      chain.follow(editing.edit([replaceEdit(editing.text, "First line.", "A committed string.")])!),
    ).toBe(-1);
    expect(chain.loaded!.table.strings).toContain("A committed string.");
    expect(chain.loaded!.table.strings).toEqual(expect.arrayContaining(previewedStrings));
  });

  test("a program of a later table generation arrives as a whole program", () => {
    const editing = session(STORY);
    const first = editing.compile()!;
    reseedBinaryTable(editing.compiler);
    const second = editing.edit([replaceEdit(editing.text, "First line.", "Another line.")])!;
    expect(second.generation).toBe(first.generation + 1);
    const update = packProgramUpdate(second, first);
    expect(isPackedProgram(decodePacked(update))).toBe(true);
    const loaded = loadProgramUpdate(loadProgram(packProgram(first)), update);
    expect(firstDifference(packProgram(loaded), packProgram(second))).toBe(-1);
    expect(loaded.symbolFrom(first.flowNamed("start")!.flow, first.generation)).toBe(
      second.flowNamed("start")!.flow,
    );
  });

  type VariedPart = Exclude<
    keyof ProgramRootParts,
    "table" | "generation" | "sequences" | "chunkIndex"
  >;

  const VARIED: {
    [K in VariedPart]: readonly ((parts: ProgramRootParts) => ProgramRootParts[K])[];
  } = {
    id: [(parts) => parts.id + 7],
    since: [(parts) => parts.since + 1],
    flows: [(parts) => new Map([...parts.flows].reverse())],
    scriptFlows: [(parts) => new Map([...parts.scriptFlows].reverse())],
    declarations: [(parts) => new Map([...parts.declarations].reverse())],
    initialization: [(parts) => [...parts.initialization].reverse()],
    definitions: [
      (parts) => {
        const kind = parts.definitions.kind.slice();
        kind[kind.indexOf(SymbolKind.Choice)] = SymbolKind.Alternator;
        return { ...parts.definitions, kind };
      },
      (parts) => {
        const parent = parts.definitions.parent.slice();
        const last = parent.length - 1;
        parent[last] = parent[last] === 0 ? -1 : 0;
        return { ...parts.definitions, parent };
      },
    ],
    labels: [(parts) => new Map([...parts.labels, [0, "another label"]])],
    runFiles: [
      (parts) =>
        new Map([...parts.runFiles, [0, { uri: "inmemory://updates/other.sd", label: "other" }]]),
    ],
    symbolRemaps: [
      (parts) => parts.symbolRemaps.map((remap) => remap.map(() => -1)),
      (parts) => parts.symbolRemaps.map((remap) => remap.slice()),
    ],
    tables: [() => null, (parts) => ({ ...parts.tables!, luauEntry: !parts.tables!.luauEntry })],
  };

  const SECOND_SCRIPT = `store extra = 1

scene more
  More.
end
`;

  test("each part of a root that differs from the root before is carried by the update where the file holds it, and rebuilt where it does not", () => {
    const editing = editingSession(
      scriptProject("updates", [
        ["main.sd", STORY],
        ["extra.sd", SECOND_SCRIPT],
      ]),
    );
    const first = editing.compile()!;
    reseedBinaryTable(editing.compiler);
    const base = editing.edit([replaceEdit(editing.text, "First line.", "Another line.")])!;
    expect(base.parts.symbolRemaps).toHaveLength(1);
    expect(base.parts.scriptFlows.size).toBe(2);
    expect(base.parts.initialization.length).toBeGreaterThan(1);
    expect(base.parts.definitions.kind).toContain(SymbolKind.Choice);
    const whole = packProgram(base);
    const carried: Record<string, string[][]> = {};
    const rebuiltAsTheBase: Record<string, boolean[]> = {};
    for (const part of Object.keys(VARIED) as VariedPart[]) {
      rebuiltAsTheBase[part] = [];
      carried[part] = VARIED[part].map((vary) => {
        const next = new ProgramRoot({ ...base.parts, id: base.id + 1, [part]: vary(base.parts) });
        const update = packProgramUpdate(next, base);
        const decoded = decodePacked(update);
        expect(decoded.header.base, part).toBe(base.id);
        const loaded = loadProgramUpdate(loadProgram(whole), update);
        expect(firstDifference(packProgram(loaded), packProgram(next)), part).toBe(-1);
        rebuiltAsTheBase[part]!.push(sameDerivedParts(loaded, base));
        return Object.keys(decoded.sections);
      });
    }
    expect(carried).toEqual({
      id: [[]],
      since: [[]],
      flows: [["flowOrder"]],
      scriptFlows: [[]],
      declarations: [[]],
      initialization: [["initialization"]],
      definitions: [["kinds"], []],
      labels: [["labels"]],
      runFiles: [["runFiles"]],
      symbolRemaps: [["symbolRemaps"], []],
      tables: [["constantNames", "structDefinitions"], []],
    });
    expect(rebuiltAsTheBase).toEqual({
      id: [true],
      since: [true],
      flows: [false],
      scriptFlows: [true],
      declarations: [true],
      initialization: [true],
      definitions: [false, true],
      labels: [true],
      runFiles: [true],
      symbolRemaps: [true, true],
      tables: [true, true],
    });
    expect(derivedParts(loadProgram(whole))).toEqual(derivedParts(base));
    const start = first.flowNamed("start")!.flow;
    const dropped = new ProgramRoot({
      ...base.parts,
      id: base.id + 1,
      symbolRemaps: VARIED.symbolRemaps[0]!(base.parts),
    });
    const loaded = loadProgramUpdate(loadProgram(whole), packProgramUpdate(dropped, base));
    expect(base.symbolFrom(start, first.generation)).toBe(base.flowNamed("start")!.flow);
    expect(loaded.symbolFrom(start, first.generation)).toBeUndefined();
  });

  test("a program of another compiler arrives as a whole program", () => {
    const first = session(STORY).compile()!;
    const other = session(STORY.replace("First line.", "Other line.")).compile()!;
    expect(isPackedProgram(decodePacked(packProgramUpdate(other, first)))).toBe(true);
  });

  test("a program loaded from an update shares the chunks the update leaves alone and plays as the program read by reference", () => {
    const editing = session(STORY);
    const first = editing.compile()!;
    const second = editing.edit([replaceEdit(editing.text, "First line.", "A new first line.")])!;
    const loadedFirst = loadProgram(packProgram(first));
    const loadedSecond = loadProgramUpdate(loadedFirst, packProgramUpdate(second, first));
    const shared = (a: ProgramRoot, b: ProgramRoot) =>
      [...a.sequences()].flatMap((row) =>
        row.arrays.chunks.filter(
          (chunk) => b.position(chunk[5]!)?.sequence.arrays.chunks.includes(chunk),
        ),
      ).length;
    expect(shared(loadedSecond, loadedFirst)).toBe(shared(second, first));
    expect(shared(second, first)).toBeGreaterThan(0);
    expect(
      loadedSecond.initialization.every((chunk, i) => chunk === loadedFirst.initialization[i]),
    ).toBe(true);
    expect(JSON.stringify(transcriptOf(loadedSecond))).toBe(JSON.stringify(transcriptOf(second)));
    expect(JSON.stringify(transcriptOf(loadedFirst))).toBe(JSON.stringify(transcriptOf(first)));
  });
});

describe("an update's byte strings", () => {
  const shown = (root: ProgramRoot): string[] =>
    storyBeats(new ProgramStory(root)).beats.map((beat) => beat.text);
  const BYTES = 'scene start\n  local s = "\\xff"\n  Byte {string.byte(s)}.\nend\n';

  test("an update that appends a byte string loads and plays the line that uses it", () => {
    const editing = session("scene start\n  First line.\nend\n");
    const first = editing.compile()!;
    const second = editing.edit([{ from: 0, to: editing.text.length, insert: BYTES }])!;
    const update = packProgramUpdate(second, first);
    const added = decodePacked(update).sections.strings!.items;
    expect(added.filter((item) => typeof item !== "string").map((item) => [...item])).toEqual([[0xff]]);
    const loaded = loadProgramUpdate(loadProgram(packProgram(first)), update);
    expect(firstDifference(packProgram(loaded), packProgram(second))).toBe(-1);
    expect(shown(loaded)).toEqual(["Byte 255.\n"]);
  });

  test("an update whose strings repeat a byte string the base holds is refused", () => {
    const editing = session(BYTES);
    const first = editing.compile()!;
    const second = editing.edit([replaceEdit(editing.text, "Byte", "Byte value")])!;
    const decoded = decodePacked(packProgramUpdate(second, first));
    const strings = decoded.sections.strings ?? { base: first.table.extent.strings, items: [] };
    const tampered = encodePacked({
      ...decoded,
      sections: {
        ...decoded.sections,
        strings: { base: strings.base, items: [...strings.items, Uint8Array.of(0xff)] },
      },
    });
    expect(() => loadProgramUpdate(loadProgram(packProgram(first)), tampered)).toThrow(
      /holds the byte string "\u00ff" twice among its strings, and a table holds an entry once/,
    );
  });
});
