import { RangeSet } from "@codemirror/state";
import { NodeSet, NodeType, Tree } from "@lezer/common";
import { describe, expect, test, vi } from "vitest";
import {
  ProjectValidationRunner,
  READ_ENTRY,
  READ_GET,
  READ_HAS,
  READ_NAMES,
  READ_TYPES,
  type CheckStep,
  type FieldPass,
  type PlacedOutcome,
  type ValidationScripts,
} from "../../src/compiler/classes/ProjectValidationRunner";
import { SparkdownAnnotation } from "../../src/compiler/classes/SparkdownAnnotation";
import { DiagnosticSeverity } from "../../src/compiler/types/SparkDiagnostic";
import type { SparkProgram } from "../../src/compiler/types/SparkProgram";
import type {
  AnnotationItem,
  DerivedTable,
  InputTable,
  NodeView,
  Outcome,
  StatementValidator,
} from "../../src/compiler/validators/contracts";

const [SCRIPT, STATEMENT, NAME, UNLOWERED] = ["Script", "Statement", "Name", "Unlowered"].map((name, id) =>
  NodeType.define({ id, name, top: id === 0 }),
) as [NodeType, NodeType, NodeType, NodeType];

const URI = "file:///main.sd";

interface Ref {
  name: string;
  alias?: string;
}

interface Part {
  text: string;
  tree: Tree;
  marks: { from: number; to: number; mark: SparkdownAnnotation<Ref> }[];
}

const statement = (text: string, refs: Record<string, Ref> = {}, type: NodeType = STATEMENT): Part => {
  const marks: Part["marks"] = [];
  const names: [number, number][] = [];
  for (const [word, ref] of Object.entries(refs)) {
    const from = text.indexOf(word);
    names.push([from, from + word.length]);
    marks.push({ from, to: from + word.length, mark: SparkdownAnnotation.mark<Ref>(ref) });
  }
  names.sort((a, b) => a[0] - b[0]);
  marks.sort((a, b) => a.from - b.from);
  const tree = new Tree(type, names.map(([from, to]) => new Tree(NAME, [], [], to - from)), names.map(([from]) => from), text.length);
  return { text, tree, marks };
};

const edited = (part: Part, text: string): Part => ({ ...part, text, tree: new Tree(STATEMENT, [...part.tree.children], [...part.tree.positions], text.length) });

const scriptOf = (parts: readonly Part[]) => {
  let text = "";
  const children: Tree[] = [];
  const positions: number[] = [];
  const ranges: ReturnType<SparkdownAnnotation<Ref>["range"]>[] = [];
  for (const part of parts) {
    if (text) text += "\n";
    positions.push(text.length);
    children.push(part.tree);
    for (const { from, to, mark } of part.marks) ranges.push(mark.range(text.length + from, text.length + to));
    text += part.text;
  }
  const tree = new Tree(SCRIPT, children, positions, text.length);
  return {
    text,
    tree,
    references: RangeSet.of(ranges, true) as unknown as RangeSet<SparkdownAnnotation<unknown>>,
  };
};

const scriptsOf = (parts: readonly Part[]): ValidationScripts => {
  const script = scriptOf(parts);
  return {
    uris: [URI],
    document: () => ({
      read: (from, to) => script.text.slice(from, to),
      range: (from, to) => ({ start: { line: 0, character: from }, end: { line: 0, character: to } }),
    }),
    tree: () => script.tree,
    annotations: (_uri, name) => (name === "references" ? script.references : undefined),
  };
};

const ALIAS_OWNERS: DerivedTable<string, readonly string[]> = {
  name: "testAliasOwners",
  compute: (alias, read) =>
    read.names("character").filter((name) => ((read.entry("character", name) as { aliases?: string[] })?.aliases ?? []).includes(alias)),
  equal: (a, b) => a.length === b.length && a.every((value, i) => value === b[i]),
};

let checks = 0;

const REFS: StatementValidator<AnnotationItem<Ref>> = {
  name: "testReferences",
  items: { annotations: "references" },
  check: (item, read) => {
    checks += 1;
    const outcomes: Outcome[] = [];
    if (item.value.alias !== undefined) {
      if (read.get(ALIAS_OWNERS, item.value.alias).length === 0) {
        outcomes.push({ kind: "diagnostic", from: item.from, to: item.to, code: "no-alias", severity: DiagnosticSeverity.Warning, message: `no alias ${item.value.alias}` });
      }
    } else if (!read.has("image", item.value.name)) {
      outcomes.push({ kind: "diagnostic", from: item.from, to: item.to, code: "missing", severity: DiagnosticSeverity.Warning, message: `missing ${item.value.name}` });
    }
    return outcomes;
  },
};

const program = (): SparkProgram => ({ uri: URI, scripts: { [URI]: 1 }, files: {} }) as SparkProgram;

const run = (
  runner: ProjectValidationRunner,
  parts: readonly Part[],
  context: Record<string, Record<string, unknown>>,
  options: { commit?: boolean; validators?: readonly StatementValidator<any, any>[]; fields?: readonly FieldPass[]; target?: SparkProgram } = {},
) => {
  const placed: PlacedOutcome[] = [];
  const check: CheckStep[] = [...(options.validators ?? [REFS]), { name: "collect", reconcile: (found) => placed.push(...found) }];
  runner.work.begin();
  runner.run({
    program: options.target ?? program(),
    commit: options.commit ?? true,
    fill: [],
    ...(options.fields ? { fields: options.fields } : {}),
    check,
    scripts: () => scriptsOf(parts),
    context: () => context,
    inputs: () => ({ context }),
  });
  return { placed, work: runner.work.reading() };
};

const where = (placed: readonly PlacedOutcome[]) =>
  placed.map(({ range, outcome }) => `${range.start.character}-${range.end.character} ${outcome.kind === "diagnostic" ? outcome.message : outcome.kind}`);

const sameLeaves = (before: ReadonlyMap<string, readonly unknown[]>, after: ReadonlyMap<string, readonly unknown[]>) =>
  [...new Set([...before.keys(), ...after.keys()])].filter((key) => {
    const a = before.get(key);
    const b = after.get(key);
    return !a || !b || a.length !== b.length || a.some((leaf, i) => !Object.is(leaf, b[i]));
  });

describe("ProjectValidationRunner (#3387)", () => {
  test("records each call on the view with the value it returned, types() included", () => {
    let seen: { names?: readonly string[]; types?: readonly string[]; entry?: unknown; owners?: readonly string[] } = {};
    const everyCall: StatementValidator<AnnotationItem<Ref>> = {
      name: "everyCall",
      items: { annotations: "references" },
      check: (_item, read) => {
        read.has("image", "bg");
        seen = {
          entry: read.entry("character", "raffles"),
          names: read.names("image"),
          types: read.types(),
          owners: read.get(ALIAS_OWNERS, "STRANGER"),
        };
        return [];
      },
    };
    const context = { image: { bg: { $name: "bg" } }, character: { raffles: { aliases: ["STRANGER"] } }, empty: {} };
    const runner = new ProjectValidationRunner({ strict: true });
    run(runner, [statement("show bg", { bg: { name: "bg" } })], context, { validators: [everyCall] });
    const evaluation = runner.evaluations.find((e) => e.kind === "validator")!;
    expect(evaluation.reads.map((read) => read.op)).toEqual([READ_HAS, READ_ENTRY, READ_NAMES, READ_TYPES, READ_GET]);
    expect(evaluation.reads[0]!.value).toBe(true);
    expect(evaluation.reads[1]!.value).toBe(context.character.raffles);
    expect(evaluation.reads[2]!.value).toBe(seen.names);
    expect(seen.names).toEqual(["bg"]);
    expect(evaluation.reads[3]!.value).toBe(seen.types);
    expect(seen.types).toEqual(["character", "image"]);
    expect(evaluation.reads[4]!.value).toBe(seen.owners);
    expect(seen.owners).toEqual(["raffles"]);
  });

  test("reuses a result while every recorded call returns the same value, and evaluates it again when one does not", () => {
    const runner = new ProjectValidationRunner();
    const parts = [statement("show bg", { bg: { name: "bg" } }), statement("show fg", { fg: { name: "fg" } })];
    const first = run(runner, parts, { image: { bg: {} } });
    expect(where(first.placed)).toEqual(["13-15 missing fg"]);
    expect(first.work["testReferences"]).toMatchObject({ evaluated: 2, reused: 0 });

    const same = run(runner, parts, { image: { bg: {} } });
    expect(same.work["testReferences"]).toMatchObject({ evaluated: 0, reused: 2 });
    expect(where(same.placed)).toEqual(["13-15 missing fg"]);

    const added = run(runner, parts, { image: { bg: {}, fg: {} } });
    expect(added.work["testReferences"]).toMatchObject({ evaluated: 1, reused: 1 });
    expect(where(added.placed)).toEqual([]);
  });

  test("a table value recomputed equal to the last one leaves the results that read it reused", () => {
    const runner = new ProjectValidationRunner();
    const parts = [statement("STRANGER: Hi.", { STRANGER: { name: "STRANGER", alias: "STRANGER" } })];
    run(runner, parts, { character: { raffles: { aliases: ["STRANGER"], color: "red" } } });
    const recolored = run(runner, parts, { character: { raffles: { aliases: ["STRANGER"], color: "blue" } } });
    expect(recolored.work["testAliasOwners"]).toMatchObject({ evaluated: 1 });
    expect(recolored.work["testReferences"]).toMatchObject({ evaluated: 0, reused: 1 });

    const renamed = run(runner, parts, { character: { raffles: { aliases: ["VISITOR"], color: "blue" } } });
    expect(renamed.work["testReferences"]).toMatchObject({ evaluated: 1, reused: 0 });
    expect(where(renamed.placed)).toEqual(["0-8 no alias STRANGER"]);
  });

  test("serves an untouched statement at its new offset", () => {
    const runner = new ProjectValidationRunner();
    const kept = statement("show fg", { fg: { name: "fg" } });
    expect(where(run(runner, [kept], {}).placed)).toEqual(["5-7 missing fg"]);
    checks = 0;
    const shifted = run(runner, [statement("Hello there."), kept], {});
    expect(checks).toBe(0);
    expect(shifted.work["testReferences"]).toMatchObject({ evaluated: 0, reused: 1 });
    expect(where(shifted.placed)).toEqual(["18-20 missing fg"]);
  });

  test("within a rebuilt statement, reuses an item whose annotation mark is itself unchanged", () => {
    const runner = new ProjectValidationRunner({ strict: true });
    const before = statement("show fg then bg", { fg: { name: "fg" }, bg: { name: "bg" } });
    run(runner, [before], {});
    const after = edited(before, "show fg then bg!");
    const rebuilt = run(runner, [after], {});
    expect(runner.evaluations.filter((e) => e.kind === "validator")).toEqual([]);
    expect(rebuilt.work["testReferences"]).toMatchObject({ evaluated: 0, reused: 1 });
    expect(where(rebuilt.placed)).toEqual(["5-7 missing fg", "13-15 missing bg"]);
  });

  test("a statement that lowers to no block is a statement too, and is served from the cache on an unrelated edit", () => {
    const runner = new ProjectValidationRunner();
    const unlowered = statement("image.lost", { lost: { name: "lost" } }, UNLOWERED);
    const story = statement("Once upon a time.");
    run(runner, [unlowered, story], {});
    const later = run(runner, [unlowered, edited(story, "Once upon a later time.")], {});
    expect(later.work["testReferences"]).toMatchObject({ evaluated: 0, reused: 1 });
    expect(where(later.placed)).toEqual(["6-10 missing lost"]);
  });

  test("replaces a name array or the type array only when a name or a type is added or removed", () => {
    const runner = new ProjectValidationRunner();
    const arrays: (readonly string[])[] = [];
    const reader: StatementValidator<AnnotationItem<Ref>> = {
      name: "reader",
      items: { annotations: "references" },
      check: (_item, read) => {
        arrays.push(read.names("image"), read.types());
        return [];
      },
    };
    const parts = () => [statement("show bg", { bg: { name: "bg" } })];
    run(runner, parts(), { image: { bg: {}, fg: {} } }, { validators: [reader] });
    run(runner, parts(), { image: { fg: { changed: true }, bg: { changed: true } } }, { validators: [reader] });
    expect(arrays[2]).toBe(arrays[0]);
    expect(arrays[3]).toBe(arrays[1]);
    run(runner, parts(), { image: { bg: {}, fg: {}, mg: {} }, audio: { beep: {} } }, { validators: [reader] });
    expect(arrays[4]).not.toBe(arrays[0]);
    expect(arrays[4]).toEqual(["bg", "fg", "mg"]);
    expect(arrays[5]).not.toBe(arrays[1]);
    expect(arrays[5]).toEqual(["audio", "image"]);
    expect(Object.isFrozen(arrays[4])).toBe(true);
  });

  test("refuses a suppress outcome whose code its validator does not name in suppresses", () => {
    const suppressing = (suppresses?: readonly string[]): StatementValidator<AnnotationItem<Ref>> => ({
      name: "suppressing",
      items: { annotations: "references" },
      ...(suppresses ? { suppresses } : {}),
      check: (item) => [{ kind: "suppress", from: item.from, to: item.to, code: "unresolved-variable" }],
    });
    const parts = [statement("show bg", { bg: { name: "bg" } })];
    expect(() => run(new ProjectValidationRunner(), parts, {}, { validators: [suppressing()] })).toThrow(/does not name in suppresses/);
    expect(() => run(new ProjectValidationRunner(), parts, {}, { validators: [suppressing(["unresolved-variable"])] })).not.toThrow();
    const runner = new ProjectValidationRunner();
    run(runner, parts, {}, { validators: [suppressing(["unresolved-variable"])] });
    expect([...runner.suppressedCodes]).toEqual(["unresolved-variable"]);
  });

  test("walks a rebuilt statement once for every node validator, handing each only the nodes it named, bounded by the statement", () => {
    const seen: string[] = [];
    const nodes = (name: string): StatementValidator<NodeView> => ({
      name,
      items: { nodes: ["Name"] },
      check: (node, read) => {
        read.has("image", node.text());
        const parent = node.parent!;
        seen.push(`${name} ${node.name} ${node.from}-${node.to} ${node.text()} in ${parent.name} ${parent.from}-${parent.to} above ${parent.parent}`);
        return [];
      },
    });
    const runner = new ProjectValidationRunner();
    const parts = [statement("Hello."), statement("show bg", { bg: { name: "bg" } })];
    const first = run(runner, parts, {}, { validators: [nodes("first"), nodes("second")] });
    expect(seen).toEqual(["first Name 5-7 bg in Statement 0-7 above null", "second Name 5-7 bg in Statement 0-7 above null"]);
    expect(first.work["first"]).toMatchObject({ evaluated: 2 });
    seen.length = 0;
    const again = run(runner, parts, {}, { validators: [nodes("first"), nodes("second")] });
    expect(seen).toEqual([]);
    expect(again.work["second"]).toMatchObject({ evaluated: 0, reused: 2 });
  });

  test("a preview runs no validator, computes the tables a program field needs in an overlay, and leaves every canonical entry, name array and recorded value as it was", () => {
    const runner = new ProjectValidationRunner({ strict: true });
    const parts = [statement("STRANGER: Hi.", { STRANGER: { name: "STRANGER", alias: "STRANGER" } })];
    const context = { character: { raffles: { aliases: ["STRANGER"] } } };
    run(runner, parts, context);
    const before = runner.snapshot();
    checks = 0;
    const target = program() as SparkProgram & { owners?: readonly string[] };
    const field: FieldPass = {
      name: "fixtureField",
      fill: (filled, read) => {
        (filled as typeof target).owners = read.get(ALIAS_OWNERS, "STRANGER");
      },
    };
    const previewed = run(runner, parts, { character: { bunny: { aliases: ["STRANGER"] } } }, { commit: false, fields: [field], target });
    expect(checks).toBe(0);
    expect(previewed.placed).toEqual([]);
    expect(target.owners).toEqual(["bunny"]);
    expect(runner.evaluations.map((e) => (e.kind === "table" ? e.table.name : e.validator.name))).toEqual(["testAliasOwners"]);
    expect(sameLeaves(before, runner.snapshot())).toEqual([]);

    const resumed = run(runner, parts, context);
    expect(checks).toBe(0);
    expect(resumed.work["testReferences"]).toMatchObject({ evaluated: 0, reused: 1 });
    expect(resumed.work["testAliasOwners"]).toMatchObject({ evaluated: 0, reused: 1 });
  });

  test("freezes every outcome, fact and table value it stores", () => {
    const emitting: StatementValidator<AnnotationItem<Ref>, { name: string }> = {
      name: "emitting",
      items: { annotations: "references" },
      check: (item, read, emit) => {
        emit(item.value.name, { name: item.value.name });
        read.get(ALIAS_OWNERS, "STRANGER");
        return [{ kind: "diagnostic", from: item.from, to: item.to, code: "c", severity: DiagnosticSeverity.Hint, message: { kind: "markdown", value: "m" }, data: { nested: [1] } }];
      },
    };
    const runner = new ProjectValidationRunner({ strict: true });
    run(runner, [statement("show bg", { bg: { name: "bg" } })], { character: { raffles: { aliases: ["STRANGER"] } } }, { validators: [emitting] });
    const validator = runner.evaluations.find((e) => e.kind === "validator")!;
    const table = runner.evaluations.find((e) => e.kind === "table")!;
    expect(validator.kind === "validator" && Object.isFrozen(validator.outcomes[0])).toBe(true);
    expect(validator.kind === "validator" && Object.isFrozen((validator.outcomes[0] as { data: { nested: number[] } }).data.nested)).toBe(true);
    expect(validator.kind === "validator" && Object.isFrozen(validator.facts[0]![1])).toBe(true);
    expect(table.kind === "table" && Object.isFrozen(table.value)).toBe(true);
  });
});

const BUFFER_TYPES = ["Script", "Statement", "Name", "KindA", "KindB", "Empty"].map((name, id) => NodeType.define({ id, name, top: id === 0 }));
const [B_SCRIPT, B_STATEMENT, B_NAME, KIND_A, KIND_B, EMPTY] = BUFFER_TYPES as [NodeType, NodeType, NodeType, NodeType, NodeType, NodeType];
const BUFFER_SET = new NodeSet(BUFFER_TYPES);

interface BufferedStatement {
  text: string;
  type?: NodeType;
  children?: [NodeType, number, number][];
  marks?: [number, number, SparkdownAnnotation<Ref>][];
}

const buffered = (statements: readonly BufferedStatement[]): ValidationScripts => {
  let text = "";
  const buffer: number[] = [];
  const ranges: ReturnType<SparkdownAnnotation<Ref>["range"]>[] = [];
  for (const statement of statements) {
    if (text) text += "\n";
    const from = text.length;
    const children = statement.children ?? [];
    for (const [type, start, end] of children) buffer.push(type.id, from + start, from + end, 4);
    buffer.push((statement.type ?? B_STATEMENT).id, from, from + statement.text.length, 4 * (1 + children.length));
    for (const [start, end, mark] of statement.marks ?? []) ranges.push(mark.range(from + start, from + end));
    text += statement.text;
  }
  const tree = Tree.build({ buffer, nodeSet: BUFFER_SET, topID: B_SCRIPT.id, length: text.length });
  const references = RangeSet.of(ranges, true) as unknown as RangeSet<SparkdownAnnotation<unknown>>;
  return {
    uris: [URI],
    document: () => ({
      read: (from, to) => text.slice(from, to),
      range: (from, to) => ({ start: { line: 0, character: from }, end: { line: 0, character: to } }),
    }),
    tree: () => tree,
    annotations: (_uri, name) => (name === "references" ? references : undefined),
  };
};

const runOn = (
  runner: ProjectValidationRunner,
  scripts: ValidationScripts,
  context: Record<string, Record<string, unknown>>,
  validators: readonly StatementValidator<any, any>[],
) => {
  const placed: PlacedOutcome[] = [];
  runner.work.begin();
  runner.run({
    program: program(),
    commit: true,
    fill: [],
    check: [...validators, { name: "collect", reconcile: (found) => placed.push(...found) }],
    scripts: () => scripts,
    context: () => context,
    inputs: () => ({ context }),
  });
  return { placed, work: runner.work.reading() };
};

const nodeChecker = (name: string, nodes: readonly string[]): StatementValidator<NodeView> => ({
  name,
  items: { nodes },
  check: (node, read) => {
    read.types();
    return [{ kind: "diagnostic", from: node.from, to: node.to, code: "seen", severity: DiagnosticSeverity.Hint, message: `${node.name} ${node.from}-${node.to}` }];
  },
});

describe("ProjectValidationRunner over statements lezer keeps in a buffer (#3387)", () => {
  test("tells statements with the same text apart by their marks, and serves each from its own result", () => {
    const first = SparkdownAnnotation.mark<Ref>({ name: "bg" });
    const second = SparkdownAnnotation.mark<Ref>({ name: "fg" });
    const scripts = buffered([
      { text: "show x", children: [[B_NAME, 5, 6]], marks: [[5, 6, first]] },
      { text: "show x", children: [[B_NAME, 5, 6]], marks: [[5, 6, second]] },
    ]);
    expect(scripts.tree(URI)!.topNode.firstChild!.tree).toBeNull();
    const runner = new ProjectValidationRunner();
    const once = runOn(runner, scripts, { image: { bg: {} } }, [REFS]);
    expect(where(once.placed)).toEqual(["12-13 missing fg"]);
    expect(once.work["testReferences"]).toMatchObject({ evaluated: 2, reused: 0 });
    const again = runOn(runner, scripts, { image: { bg: {} } }, [REFS]);
    expect(where(again.placed)).toEqual(["12-13 missing fg"]);
    expect(again.work["testReferences"]).toMatchObject({ evaluated: 0, reused: 2 });
  });

  test("hands node validators each buffered statement's own nodes, whatever text another statement shares with it", () => {
    for (const order of [
      [KIND_A, KIND_B],
      [KIND_B, KIND_A],
    ]) {
      const scripts = buffered(order.map((type) => ({ text: "x", type })));
      const runner = new ProjectValidationRunner();
      const seen = (found: readonly PlacedOutcome[]) =>
        found.map(({ range, outcome }) => `${range.start.character} ${outcome.kind === "diagnostic" ? outcome.message : ""}`);
      const once = runOn(runner, scripts, {}, [nodeChecker("kindA", ["KindA"])]);
      const at = order.indexOf(KIND_A) * 2;
      expect(seen(once.placed)).toEqual([`${at} KindA 0-1`]);
      const again = runOn(runner, scripts, {}, [nodeChecker("kindA", ["KindA"])]);
      expect(seen(again.placed)).toEqual([`${at} KindA 0-1`]);
      expect(again.work["kindA"]).toMatchObject({ evaluated: 0, reused: 2 });
    }
  });

  test("walks a zero-width node at a statement's end", () => {
    const scripts = buffered([{ text: "ab", children: [[EMPTY, 2, 2]] }, { text: "cd", children: [[EMPTY, 0, 0]] }]);
    const found = runOn(new ProjectValidationRunner(), scripts, {}, [nodeChecker("empties", ["Empty"])]);
    expect(found.placed.map(({ range, outcome }) => `${range.start.character} ${outcome.kind === "diagnostic" ? outcome.message : ""}`)).toEqual([
      "2 Empty 2-2",
      "3 Empty 0-0",
    ]);
  });
});

describe("ProjectValidationRunner's views, inputs and cache size (#3387)", () => {
  test("a node's parent is the node above it inside the statement, even one with the same name and span", () => {
    const outer = new Tree(STATEMENT, [new Tree(STATEMENT, [], [], 4)], [0], 4);
    const tree = new Tree(SCRIPT, [outer], [0], 4);
    const parents: (string | null)[] = [];
    const statements: StatementValidator<NodeView> = {
      name: "statements",
      items: { nodes: ["Statement"] },
      check: (node, read) => {
        read.types();
        parents.push(node.parent ? `${node.parent.name} ${node.parent.from}-${node.parent.to} above ${node.parent.parent}` : null);
        return [];
      },
    };
    runOn(
      new ProjectValidationRunner(),
      {
        uris: [URI],
        document: () => ({ read: () => "text", range: (from, to) => ({ start: { line: 0, character: from }, end: { line: 0, character: to } }) }),
        tree: () => tree,
        annotations: () => undefined,
      },
      {},
      [statements],
    );
    expect(parents).toEqual([null, "Statement 0-4 above null"]);
  });

  test("leaves the arrays an input table hands it as their owner made them", () => {
    const owned = [1, 2, 3, 4, 5];
    const LOCATION: InputTable<string, number[] | undefined> = { name: "location", input: (key) => (key === "go_on" ? owned : undefined) };
    const reader: StatementValidator<AnnotationItem<Ref>> = {
      name: "reader",
      items: { annotations: "references" },
      check: (_item, read) => {
        read.get(LOCATION, "go_on");
        return [];
      },
    };
    for (const strict of [false, true]) {
      run(new ProjectValidationRunner({ strict }), [statement("show bg", { bg: { name: "bg" } })], {}, { validators: [reader] });
      expect(Object.isFrozen(owned)).toBe(false);
    }
  });

  test("reads the project's inputs only when a table asks for one", () => {
    let reads = 0;
    const runner = new ProjectValidationRunner();
    runner.run({
      program: program(),
      commit: false,
      fill: [],
      check: [],
      scripts: () => scriptsOf([]),
      context: () => ({}),
      inputs: () => {
        reads += 1;
        return {};
      },
    });
    expect(reads).toBe(0);
  });

  test("drops a table value no result read in the last compile that ran validators", () => {
    const runner = new ProjectValidationRunner();
    const context = { character: { raffles: { aliases: ["STRANGER", "VISITOR"] } } };
    run(runner, [statement("STRANGER: Hi.", { STRANGER: { name: "STRANGER", alias: "STRANGER" } })], context);
    const kept = (snapshot: ReadonlyMap<string, readonly unknown[]>) => [...snapshot.keys()].filter((key) => key.startsWith("table\u0000testAliasOwners"));
    expect(kept(runner.snapshot())).toEqual(["table\u0000testAliasOwners\u0000STRANGER"]);
    run(runner, [statement("VISITOR: Hi.", { VISITOR: { name: "VISITOR", alias: "VISITOR" } })], context);
    expect(kept(runner.snapshot())).toEqual(["table\u0000testAliasOwners\u0000VISITOR"]);
  });
});

describe("timing the comparison of recorded reads (#3387)", () => {
  const timed = (failing: boolean) => {
    let clock = 0;
    const spy = vi.spyOn(performance, "now").mockImplementation(() => clock);
    const LEAF: DerivedTable<string, unknown> = {
      name: "testTimedLeaf",
      compute: (key, read) => {
        const value = read.entry("image", key);
        clock += 50;
        if (failing && (value as { broken?: boolean })?.broken) throw new Error("leaf failed");
        return value;
      },
    };
    const MIDDLE: DerivedTable<string, unknown> = { name: "testTimedMiddle", compute: (key, read) => read.get(LEAF, key) };
    const TOP: DerivedTable<string, unknown> = {
      name: "testTimedTop",
      compute: (_key, read) => {
        try {
          return read.get(MIDDLE, "shared");
        } catch {
          return undefined;
        }
      },
    };
    const TIMED: StatementValidator<AnnotationItem<Ref>> = {
      name: "testTimed",
      items: { annotations: "references" },
      check: (item, read) => {
        read.get(TOP, item.value.name);
        return [];
      },
    };
    try {
      const runner = new ProjectValidationRunner();
      run(runner, [statement("show a", { a: { name: "a" } })], { image: { shared: {} } }, { validators: [TIMED] });
      run(runner, [statement("show b", { b: { name: "b" } })], { image: { shared: { broken: true } } }, { validators: [TIMED] });
      return runner.lastRun.compare.ms;
    } finally {
      spy.mockRestore();
    }
  };

  test("leaves out a table value recomputed while a comparison runs inside another table's computation", () => {
    expect(timed(false)).toBe(0);
  });

  test("leaves out a recomputation that throws while a comparison runs inside another table's computation", () => {
    expect(timed(true)).toBe(0);
  });
});
