import { NodeType, Tree } from "@lezer/common";
import { describe, expect, test } from "vitest";
import {
  ProjectValidationRunner,
  replayEvaluation,
  type CheckStep,
  type PlacedOutcome,
  type ValidationScripts,
} from "../../src/compiler/validators/ProjectValidationRunner";
import { DiagnosticSeverity } from "../../src/compiler/types/diagnosticTypes";
import type { SparkProgram } from "../../src/compiler/types/programTypes";
import type { GroupValidator, NodeView, StatementValidator } from "../../src/compiler/validators/contracts";

const [SCRIPT, STATEMENT] = ["Script", "Statement"].map((name, id) => NodeType.define({ id, name, top: id === 0 })) as [NodeType, NodeType];

const URI = "file:///main.sd";

interface NameFact {
  use: "declare" | "read";
  at: number;
}

const scriptsOf = (lines: readonly string[]): ValidationScripts => {
  const text = lines.join("\n");
  const children: Tree[] = [];
  const positions: number[] = [];
  let at = 0;
  for (const line of lines) {
    let from = at;
    for (const statement of line.split(";")) {
      children.push(new Tree(STATEMENT, [], [], statement.length));
      positions.push(from);
      from += statement.length + 1;
    }
    at += line.length + 1;
  }
  const tree = new Tree(SCRIPT, children, positions, text.length);
  const position = (offset: number) => {
    const before = text.slice(0, offset).split("\n");
    return { line: before.length - 1, character: before.at(-1)!.length };
  };
  return {
    uris: [URI],
    document: () => ({ read: (from, to) => text.slice(from, to), range: (from, to) => ({ start: position(from), end: position(to) }) }),
    tree: () => tree,
    annotations: () => undefined,
  };
};

const NAMES: StatementValidator<NodeView, NameFact> = {
  name: "testNameFacts",
  items: { nodes: ["Statement"] },
  check(node, _read, emit) {
    const found = /(declare|read)\s+(\w+)/.exec(node.text());
    if (found) emit(found[2]!, { use: found[1] === "declare" ? "declare" : "read", at: found.index + found[0].length - found[2]!.length });
    return [];
  },
};

let checked: string[] = [];

const DUPLICATES: GroupValidator<NameFact> = {
  name: "testDuplicates",
  facts: NAMES,
  check(key, facts, read, place) {
    checked.push(key);
    const declared = facts.flatMap((fact, i) => (fact.use === "declare" ? [i] : []));
    if (declared.length === 0 && !read.has("character", key)) {
      return facts.map((fact, i) => ({
        kind: "diagnostic" as const,
        fact: i,
        from: fact.at,
        to: fact.at + key.length,
        code: "undeclared",
        severity: DiagnosticSeverity.Warning,
        message: `\`${key}\` is never declared`,
      }));
    }
    return declared.slice(1).map((i) => ({
      kind: "diagnostic" as const,
      fact: i,
      from: facts[i]!.at,
      to: facts[i]!.at + key.length,
      code: "duplicate",
      severity: DiagnosticSeverity.Warning,
      message: `\`${key}\` is declared again; first on line ${place(declared[0]!).line + 1}`,
    }));
  },
};

const program = (): SparkProgram => ({ uri: URI, scripts: { [URI]: 1 }, files: {} }) as SparkProgram;

const runOver = (runner: ProjectValidationRunner, lines: readonly string[], context: object = {}, check: CheckStep[] = [NAMES, DUPLICATES]) => {
  const placed: PlacedOutcome[] = [];
  checked = [];
  runner.run({
    program: program(),
    commit: true,
    fill: [],
    check: [...check, { name: "collect", reconcile: (outcomes) => placed.push(...outcomes) }],
    scripts: () => scriptsOf(lines),
    context: () => context as never,
    inputs: () => ({}),
  });
  return placed.map(({ range, outcome }) => ({
    line: range.start.line,
    character: range.start.character,
    end: range.end.character,
    message: outcome.kind === "diagnostic" ? outcome.message : outcome.kind,
  }));
};

const LINES = ["declare hero", "read hero", "declare hero", "read villain", "declare sidekick", "read sidekick"];

describe("a group validator checks the facts statements emitted under one key (#3393)", () => {
  test("each key is checked once with its facts in document order, and each outcome is placed from the statement of the fact it names", () => {
    const runner = new ProjectValidationRunner({ strict: true });
    expect(runOver(runner, LINES)).toEqual([
      { line: 2, character: 8, end: 12, message: "`hero` is declared again; first on line 1" },
      { line: 3, character: 5, end: 12, message: "`villain` is never declared" },
    ]);
    expect(checked).toEqual(["hero", "villain", "sidekick"]);
    expect(runner.work.peek("testDuplicates")).toMatchObject({ unit: "keys", evaluated: 3, reused: 0 });
  });

  test("an edit to one statement checks again only the keys whose facts it changed", () => {
    const runner = new ProjectValidationRunner({ strict: true });
    runOver(runner, LINES);
    const edited = [...LINES];
    edited[5] = "read sidekicks";
    expect(runOver(runner, edited)).toEqual([
      { line: 2, character: 8, end: 12, message: "`hero` is declared again; first on line 1" },
      { line: 3, character: 5, end: 12, message: "`villain` is never declared" },
      { line: 5, character: 5, end: 14, message: "`sidekicks` is never declared" },
    ]);
    expect(checked).toEqual(["sidekick", "sidekicks"]);
    expect(runner.work.peek("testDuplicates")).toMatchObject({ evaluated: 5, reused: 2 });
  });

  test("an edit that moves a statement's text along its line reuses the key, and one that moves the line a check read checks it again", () => {
    const runner = new ProjectValidationRunner({ strict: true });
    runOver(runner, LINES);
    const shifted = ["pause;declare hero", ...LINES.slice(1)];
    expect(runOver(runner, shifted)).toContainEqual({ line: 2, character: 8, end: 12, message: "`hero` is declared again; first on line 1" });
    expect(checked).toEqual([]);
    expect(runner.work.peek("testDuplicates")).toMatchObject({ evaluated: 3, reused: 3 });
    const moved = ["", ...shifted];
    expect(runOver(runner, moved)).toContainEqual({ line: 3, character: 8, end: 12, message: "`hero` is declared again; first on line 2" });
    expect(checked).toEqual(["hero"]);
  });

  test("a key is checked again when a call it recorded on the view answers differently", () => {
    const runner = new ProjectValidationRunner({ strict: true });
    runOver(runner, LINES);
    expect(runOver(runner, LINES, { character: { villain: { $type: "character", $name: "villain" } } })).toEqual([
      { line: 2, character: 8, end: 12, message: "`hero` is declared again; first on line 1" },
    ]);
    expect(checked).toEqual(["villain"]);
  });

  test("each group evaluation replays to the same outcomes against only what it read", () => {
    const runner = new ProjectValidationRunner({ strict: true });
    runOver(runner, LINES);
    const groups = runner.evaluations.filter((evaluation) => evaluation.kind === "group");
    expect(groups).toHaveLength(3);
    expect(groups.map((evaluation) => replayEvaluation(evaluation).matches)).toEqual([true, true, true]);
  });

  test("a group validator that runs before the validator whose facts it groups is refused by name", () => {
    expect(() => runOver(new ProjectValidationRunner({ strict: true }), LINES, {}, [DUPLICATES, NAMES])).toThrow(
      "Group validator testDuplicates runs before testNameFacts",
    );
  });
});
