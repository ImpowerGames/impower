import { describe, expect, test } from "vitest";
import { loadProgram, loadProgramUpdate } from "../../src/program/loadProgram";
import { packProgram, packProgramUpdate } from "../../src/program/packProgram";
import type { PackedUpdate } from "../../src/program/packedProgram";
import { decodePacked, isPackedProgram } from "../../src/program/packedProgramCodec";
import type { ProgramRoot } from "../../src/program/ProgramRoot";
import { EDIT_CASES, TRANSACTIONS } from "../incremental/editCases";
import { type Edit, replaceEdit } from "../incremental/incremental";
import {
  editingSession,
  firstDifference,
  quietly,
  scriptProject,
  transcriptOf,
  type EditingSession,
} from "./packedProgramHarness";

const session = (source: string): EditingSession =>
  editingSession(scriptProject("updates", [["main.sd", source]]));

class UpdateChain {
  previous: ProgramRoot | undefined;
  loaded: ProgramRoot | undefined;
  applied = 0;
  unexpected = 0;
  updates: PackedUpdate[] = [];

  get sections(): Set<string> {
    return new Set(this.updates.flatMap((update) => Object.keys(update.sections)));
  }

  follow(root: ProgramRoot | undefined): number {
    if (!root) {
      return -1;
    }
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

describe("an update applied to the previous packed program equals a fresh pack of the next", () => {
  test("after each edit of the incremental parser's edit cases", () => {
    const differing: string[] = [];
    let applied = 0;
    let unexpected = 0;
    for (const { name, source, steps } of EDIT_CASES) {
      const editing = session(source);
      const chain = new UpdateChain();
      chain.follow(editing.compile());
      steps.forEach((step, i) => {
        if (chain.follow(editing.edit([step(editing.text)])) >= 0) {
          differing.push(`${name}, edit ${i + 1}`);
        }
      });
      applied += chain.applied;
      unexpected += chain.unexpected;
    }
    expect(differing).toEqual([]);
    expect(unexpected).toBe(0);
    const edits = EDIT_CASES.reduce((count, { steps }) => count + steps.length, 0);
    expect(applied).toBeGreaterThan(edits * 0.8);
  }, 600_000);

  test("after each of the incremental parser's fuzzed transactions, and after each is taken back", () => {
    const source = TRANSACTIONS[0]!.source;
    const editing = session(source);
    const chain = new UpdateChain();
    chain.follow(editing.compile());
    const differing: string[] = [];
    let programs = 0;
    for (const { name, changes } of TRANSACTIONS) {
      const changed = editing.edit(changes);
      programs += changed ? 1 : 0;
      if (chain.follow(changed) >= 0) {
        differing.push(name);
      }
      if (chain.follow(editing.edit(takenBack(changes, source))) >= 0) {
        differing.push(`${name}, taken back`);
      }
      if (editing.text !== source) {
        differing.push(`${name} was not taken back`);
      }
    }
    expect(differing).toEqual([]);
    expect(chain.unexpected).toBe(0);
    expect(programs).toBeGreaterThan(TRANSACTIONS.length * 0.8);
    expect(chain.applied).toBeGreaterThan(TRANSACTIONS.length * 1.6);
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
    expect(chain.follow(editing.compile())).toBe(-1);
    for (const [find, insert] of edits) {
      expect(
        chain.follow(editing.edit([replaceEdit(editing.text, find, insert)])),
        `after ${JSON.stringify(find)} became ${JSON.stringify(insert)}`,
      ).toBe(-1);
    }
    expect(chain.applied).toBe(edits.length);
    expect(chain.unexpected).toBe(0);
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

  test("a constant added replaces the constant names", () => {
    expect(
      [...edited([["const LIMIT = 3", "const LIMIT = 3\nconst FLOOR = 1"]]).sections],
    ).toContain("constantNames");
  });

  test("a scene added, renamed and removed replaces the flows and the definitions", () => {
    const chain = edited([
      ["function double(n)", "scene extra\n  Extra line.\nend\n\nfunction double(n)"],
      ["scene extra", "scene extras"],
      ["scene extras\n  Extra line.\nend\n\n", ""],
    ]);
    expect([...chain.sections]).toEqual(
      expect.arrayContaining(["flows", "scriptFlows", "definitions", "symbols", "countIds"]),
    );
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
      const { symbols, countIds, definitions } = update.sections;
      expect(countIds!.items).toHaveLength(symbols!.items.length);
      expect(countIds!.base).toBe(symbols!.base);
      return {
        symbol: symbols!.base,
        named: symbols!.items.map((name) => name.codePointAt(0) !== 0),
        defined: definitions!.records.map((record) => record.key),
      };
    });
    expect(added.map((update) => update.named)).toEqual([[true], [false], [false]]);
    expect(added.map((update) => update.defined)).toEqual(added.map((update) => [update.symbol]));
    expect(inline!.sections.labels!.records.map((record) => record.key)).toEqual([added[1]!.symbol]);
    expect(unlabelled!.sections.definitions!.removed).toEqual([added[0]!.symbol]);
    expect(unlabelled!.sections.symbols).toBeUndefined();
  });

  test("a compile that makes no program leaves the next update to follow the last program", () => {
    const editing = session(STORY);
    const chain = new UpdateChain();
    chain.follow(editing.compile());
    const first = chain.previous!;
    const broken = editing.edit([replaceEdit(editing.text, "store hp = 100", "store hp = nothing.field")]);
    const mended = editing.edit([replaceEdit(editing.text, "store hp = nothing.field", "store hp = 5")]);
    expect(broken === undefined).toBe(true);
    expect(mended!.since).toBe(first.id);
    expect(chain.follow(broken)).toBe(-1);
    expect(chain.follow(mended)).toBe(-1);
    expect(chain.applied).toBe(1);
  });

  test("an update from two programs back applies to that program", () => {
    const editing = session(STORY);
    const first = editing.compile()!;
    editing.edit([replaceEdit(editing.text, "First line.", "Second line.")]);
    const third = editing.edit([replaceEdit(editing.text, "store hp = 100", "store hp = 7")])!;
    const loaded = loadProgramUpdate(loadProgram(packProgram(first)), packProgramUpdate(third, first));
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

  test("a preview compile between two programs leaves the update between them whole", () => {
    const editing = session(STORY);
    const chain = new UpdateChain();
    chain.follow(editing.compile());
    const at = editing.text.indexOf("First line.");
    const before = editing.text.slice(0, at).split("\n");
    const start = { line: before.length - 1, character: before.at(-1)!.length };
    quietly(() =>
      editing.compiler.previewCompile({
        textDocument: { uri: "inmemory://updates/main.sd", version: 2 },
        contentChanges: [{ range: { start, end: start }, text: "A previewed string. " }],
        root: { uri: "inmemory://updates/main.sd" },
        startFrom: { file: "inmemory://updates/main.sd", line: start.line },
      } as never),
    );
    expect(
      chain.follow(editing.edit([replaceEdit(editing.text, "First line.", "A committed string.")])),
    ).toBe(-1);
    expect(chain.loaded!.table.strings).toContain("A committed string.");
  });

  test("a program of a later table generation arrives as a whole program", () => {
    const editing = session(STORY);
    const first = editing.compile()!;
    const compiler = editing.compiler as unknown as {
      _binaryTable: { strings: string[] };
      maybeReseedBinaryTable(): void;
    };
    const unused = compiler._binaryTable.strings.length * 2 + 600;
    for (let i = 0; i < unused; i += 1) {
      compiler._binaryTable.strings.push(`unused ${i}`);
    }
    compiler.maybeReseedBinaryTable();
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
