import { describe, expect, test } from "vitest";
import { DebugInspector, type DebugHost } from "../../../src/game/core/debug/DebugInspector";
import { ProgramView } from "../../../src/game/core/program/ProgramView";
import type { HeldStop } from "../../../src/game/core/types/HeldStop";
import type { Variable } from "../../../src/game/core/types/Variable";
import { compileSrc, newGame, URI } from "../../harness/startingValuesGame";

const SOURCE = [
  "store gold = 1",
  'store party = {"Ada", "Lin"}',
  "const LIMIT = 3",
  "scene start",
  '  local bag = {"rope"}',
  "  Gold {gold}.",
  "  After {bag[1]}.",
  "end",
];

const { program } = compileSrc(SOURCE.join("\n"));

const inspectorOf = (host: Partial<DebugHost> = {}) => {
  const { vm } = newGame(program);
  const view = new ProgramView();
  view.update(program);
  vm.run();
  const inspector = new DebugInspector(vm, view, {
    defines: {},
    executingLocation: null,
    awaiting: null,
    endedAt: null,
    lastExecutedAddress: () => undefined,
    ...host,
  });
  const thread = inspector.getThreads()[0]!.id;
  return { inspector, vm, view, thread };
};

const named = (variables: Variable[], name: string): Variable =>
  variables.find((variable) => variable.name === name)!;

const valuesOf = (variables: Variable[]) =>
  Object.fromEntries(variables.map((variable) => [variable.name, variable.value]));

describe("a story's values in the debugger", () => {
  test("are listed as the script's own globals, the frame's locals and the entries of their tables", () => {
    const { inspector, thread } = inspectorOf();
    const globals = inspector.getVarVariables();
    expect(valuesOf(globals)).toMatchObject({ gold: "1", party: "{...}" });
    expect(inspector.getBuiltinVariables().map((variable) => variable.name)).not.toContain("gold");
    expect(valuesOf(inspector.getChildVariables(named(globals, "party").variablesReference))).toEqual({
      "1": '"Ada"',
      "2": '"Lin"',
    });
    expect(valuesOf(inspector.getTempVariables(thread, 0))).toEqual({ bag: "{...}" });
    expect(inspector.getEvaluationContext(thread, 0, "bag").bag["1"]).toBe("rope");
  });

  test("are changed by name and through the reference of the table that holds them", () => {
    const { inspector, vm, thread } = inspectorOf();
    expect(inspector.setVariable("vars", "gold", "12")).toMatchObject({ name: "gold", value: "12" });
    expect(vm.global("gold")).toEqual({ ok: true, value: 12 });
    const bag = named(inspector.getTempVariables(thread, 0), "bag");
    expect(inspector.setChildVariable(bag.variablesReference, "1", '"lamp"')).toMatchObject({ value: '"lamp"' });
    expect(inspector.getEvaluationContext(thread, 0, "bag").bag["1"]).toBe("lamp");
  });

  test("refuse a change with the reason it cannot be made", () => {
    const { inspector } = inspectorOf();
    const party = named(inspector.getVarVariables(), "party").variablesReference;
    expect(() => inspector.setVariable("vars", "silver", "1")).toThrow("silver is not a story value.");
    expect(() => inspector.setVariable("temps", "silver", "1")).toThrow("silver is not a local value in this frame.");
    expect(() => inspector.setVariable("vars", "LIMIT", "1")).toThrow("LIMIT is a constant.");
    expect(() => inspector.setChildVariable(party, "9", "1")).toThrow("9 is not in party.");
    inspector.setVariable("vars", "party", "2");
    expect(() => inspector.setChildVariable(party, "1", "1")).toThrow("party is no longer a table.");
  });
});

describe("the references handed to the debugger", () => {
  test("are numbered from 2000 again and no longer reach a value once cleared", () => {
    const { inspector } = inspectorOf();
    const first = inspector.getVariableInfo("a", { x: 1 });
    const second = named(inspector.getVarVariables(), "party");
    expect(first.variablesReference).toBe(2000);
    expect(second.variablesReference).toBe(2001);
    inspector.clearVariableReferences();
    expect(() => inspector.setChildVariable(second.variablesReference, "1", "1")).toThrow(
      "Only story and local values can be changed.",
    );
    expect(valuesOf(inspector.getChildVariables(second.variablesReference))).toEqual({ "": "undefined" });
    expect(inspector.getVariableInfo("a", { x: 1 }).variablesReference).toBe(2000);
  });
});

describe("the defines in the debugger", () => {
  test("are listed without the engine's own system entry or a define's marker fields", () => {
    const { inspector } = inspectorOf({
      defines: { system: { now: 1 }, character: { hero: { $type: "character", name: "Ada", tags: ["a", "b"] } } },
    });
    const [character, ...rest] = inspector.getDefineVariables();
    expect(rest).toEqual([]);
    const [hero] = inspector.getChildVariables(character!.variablesReference);
    expect(hero).toMatchObject({ name: "hero", type: "character", value: "{...}", namedVariables: 3 });
    const fields = inspector.getChildVariables(hero!.variablesReference);
    expect(valuesOf(fields)).toEqual({ name: '"Ada"', tags: "[2]" });
    expect(named(fields, "tags")).toMatchObject({ type: "array", indexedVariables: 2 });
  });
});

describe("the top frame", () => {
  const lineOf = (inspector: DebugInspector, thread: number) =>
    inspector.getStackTrace(thread).stackFrames[0]!.location.range.start.line;

  test("stands where the story ended, or else where it waits, or else where it runs", () => {
    const running = inspectorOf();
    const runsOn = lineOf(running.inspector, running.thread);
    expect(SOURCE[runsOn]).toContain("Gold");
    const waiting = inspectorOf({ awaiting: [0, 6, 0, 6, 0] });
    expect(lineOf(waiting.inspector, waiting.thread)).toBe(6);
    const range = { start: { line: 7, character: 0 }, end: { line: 7, character: 0 } };
    const ended = inspectorOf({ awaiting: [0, 6, 0, 6, 0], endedAt: { uri: URI, range } });
    expect(lineOf(ended.inspector, ended.thread)).toBe(7);
  });
});

describe("a held stop", () => {
  const stop: HeldStop = {
    reason: "breakpoint",
    beat: undefined,
    runMoves: 3,
    address: 40,
    location: null,
    queued: false,
  };

  test("is held only while the run has not moved and the story stands where it stopped", () => {
    const { inspector } = inspectorOf();
    expect(inspector.stopHeldAt(3, 40)).toBeNull();
    inspector.holdStop(stop);
    expect(inspector.stopHeldAt(3, 40)).toBe(stop);
    expect(inspector.stopHeldAt(4, 40)).toBeNull();
    expect(inspector.stopHeldAt(3, 41)).toBeNull();
  });

  test("is announced once for each step", () => {
    const { inspector } = inspectorOf();
    expect(inspector.announcedStop).toBe(false);
    inspector.announceStop();
    expect(inspector.announcedStop).toBe(true);
    inspector.beginStep();
    expect(inspector.announcedStop).toBe(false);
  });
});
