import { describe, expect, test } from "vitest";
import { BreakpointRegistry } from "../../../src/game/core/debug/BreakpointRegistry";
import { ProgramView } from "../../../src/game/core/program/ProgramView";
import { compileSrc, newGame, URI } from "../../harness/startingValuesGame";

const SOURCE = [
  "store gold = 1",
  "",
  "function pay(amount)",
  "  local fee = amount",
  "  gold = gold + fee",
  "end",
  "",
  "scene start",
  "  Before.",
  "  & pay(2)",
  "  After.",
  "end",
];

const lineOf = (text: string) => SOURCE.findIndex((line) => line.includes(text));

const { program } = compileSrc(SOURCE.join("\n"));

const registryOf = () => {
  const { vm } = newGame(program);
  const view = new ProgramView();
  view.update(program);
  const watched: { scope: string | null; name: string }[][] = [];
  const registry = new BreakpointRegistry(view, {
    variables: (scope) => vm.variables(scope),
    setWatches: (watches) => {
      watched.push([...watches]);
      return vm.setWatches(watches);
    },
  });
  const linesStoppedAt = () =>
    registry.addresses.map((address) => view.locationOf(address)!.startLine).sort((a, b) => a - b);
  return { registry, view, watched, linesStoppedAt };
};

const verifiedOn = (line: number) => ({
  verified: true,
  location: {
    uri: URI,
    range: { start: { line, character: 0 }, end: { line, character: 0 } },
  },
});

describe("line and function breakpoints", () => {
  test("stop where a statement or a function's body runs", () => {
    const { registry, linesStoppedAt } = registryOf();
    const after = lineOf("After.");
    expect(registry.setLines([{ file: URI, line: after }])).toEqual([verifiedOn(after)]);
    expect(linesStoppedAt()).toEqual([after]);
    const [inPay] = registry.setFunctions([{ name: "pay" }]);
    expect(inPay!.verified).toBe(true);
    expect(linesStoppedAt()).toEqual([inPay!.location!.range.start.line, after].sort((a, b) => a - b));
    registry.setLines([]);
    expect(linesStoppedAt()).toEqual([inPay!.location!.range.start.line]);
    registry.setFunctions([]);
    expect(registry.addresses).toEqual([]);
  });

  test("are refused with a reason on a declaration, past the script's end and for an unknown function", () => {
    const { registry } = registryOf();
    expect(
      registry.setLines([
        { file: URI, line: lineOf("store gold") },
        { file: "inmemory:///other.sd", line: 0 },
      ]),
    ).toEqual([
      { verified: false, reason: "failed", message: "A declaration runs before the story starts" },
      { verified: false, reason: "failed", message: "No statement to stop at here." },
    ]);
    expect(registry.setFunctions([{ name: "steal" }])).toEqual([
      { verified: false, reason: "failed", message: "No instruction found at the breakpoint" },
    ]);
    expect(registry.addresses).toEqual([]);
  });

  test("asked for on a line with no statement stop there once the next program has one", () => {
    const { registry, view, linesStoppedAt } = registryOf();
    const line = lineOf("After.") + 1;
    expect(registry.setLines([{ file: URI, line }])[0]!.verified).toBe(false);
    view.update(compileSrc(SOURCE.join("\n").replace("  Before.", "  Before.\n  Between.")).program);
    registry.resolve();
    expect(linesStoppedAt()).toEqual([line]);
  });

  test("are offered on the lines of a range that hold a statement", () => {
    const { registry } = registryOf();
    const lines = registry.possibleLines({
      uri: URI,
      range: { start: { line: lineOf("scene start") + 1 }, end: { line: SOURCE.length } },
    });
    expect(lines).toEqual([lineOf("Before."), lineOf("& pay(2)"), lineOf("After.")]);
  });
});

describe("data breakpoints", () => {
  test("watch a global or a function's local, and hand every watch to the VM", () => {
    const { registry, watched } = registryOf();
    const set = registry.setData([{ dataId: "gold" }, { dataId: "pay.fee" }, { dataId: "silver" }, { dataId: "pay.tip" }]);
    const missing = { verified: false, reason: "failed", message: "No variable found at the breakpoint" };
    expect(set).toEqual([verifiedOn(lineOf("store gold")), verifiedOn(lineOf("local fee")), missing, missing]);
    expect(registry.watches).toEqual([
      { dataId: "gold", scope: undefined, name: "gold" },
      { dataId: "pay.fee", scope: "pay", name: "fee" },
    ]);
    expect(watched.at(-1)).toEqual([
      { scope: null, name: "gold" },
      { scope: "pay", name: "fee" },
    ]);
    registry.setData([]);
    expect(watched.at(-1)).toEqual([]);
  });

  test("find their captures in a save by name when the breakpoints were set in another order", () => {
    const { registry } = registryOf();
    registry.setData([{ dataId: "gold" }, { dataId: "pay.fee" }]);
    const cells = registry.watchedCells([
      { watch: 0, savedAs: 4, lineage: 1 },
      { watch: 1, savedAs: 5, lineage: 2 },
    ]);
    expect(cells).toEqual([
      { dataId: "gold", savedAs: 4, lineage: 1 },
      { dataId: "pay.fee", savedAs: 5, lineage: 2 },
    ]);
    registry.setData([{ dataId: "pay.fee" }, { dataId: "gold" }]);
    expect(registry.watchedInSave(cells)).toEqual([
      { watch: 1, savedAs: 4, lineage: 1 },
      { watch: 0, savedAs: 5, lineage: 2 },
    ]);
  });

  test("skip a saved cell that is repeated, malformed or no longer watched", () => {
    const { registry } = registryOf();
    registry.setData([{ dataId: "gold" }]);
    expect(registry.watchedInSave(undefined)).toEqual([]);
    expect(
      registry.watchedInSave([
        { dataId: "pay.fee", savedAs: 1, lineage: 1 },
        { dataId: "gold", savedAs: "4" as never, lineage: 1 },
        null as never,
        { dataId: "gold", savedAs: 4, lineage: 1 },
        { dataId: "gold", savedAs: 9, lineage: 9 },
      ]),
    ).toEqual([{ watch: 0, savedAs: 4, lineage: 1 }]);
  });
});

test("the entry code of a program's functions is read once for each program", () => {
  const { registry, view } = registryOf();
  const entry = registry.entryCode();
  expect(entry.size).toBeGreaterThan(0);
  expect(registry.entryCode()).toBe(entry);
  view.update(compileSrc(SOURCE.join("\n")).program);
  expect(registry.entryCode()).not.toBe(entry);
});
