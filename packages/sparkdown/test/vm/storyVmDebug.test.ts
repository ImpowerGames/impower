import { describe, expect, test } from "vitest";
import type { Argument, ValueRef } from "../../src/vm";
import { runToStop, script, vmOf } from "./storyVmHarness";

const STORY = script(
  "store score = 0",
  "store bag = {coins = 1}",
  "store sealed = table.freeze({a = 1})",
  "const LIMIT = 3",
  "scene start",
  "  & score = score + 1",
  "  Line one.",
  "  & score = score + 0",
  "  Line two {helper(4)}.",
  "end",
  "",
  "function helper(x)",
  "  local y = x",
  "  return y",
  "end",
);

const tableOf = (vm: ReturnType<typeof vmOf>["vm"], name: string): number => {
  const value = vm.variables({ kind: "globals" })!.find((variable) => variable.name === name)!.value;
  if (value.kind !== "table") throw new Error(`${name} is not a table`);
  return value.table;
};

describe("the story VM's debug operations over ProgramStory", () => {
  test("stops after an instruction at a breakpoint and reports what it hit", () => {
    const { vm } = vmOf(STORY);
    const executed = vmOf(STORY).vm.run({ recordExecuted: true }).executed;
    const target = executed[2]!;
    const hit = vm.run({ breakpoints: [target] });
    expect(hit.stop.kind).toBe("breakpoint");
    expect(hit.breaks).toEqual([{ kind: "address", address: target }]);
    expect(vm.standing()).toMatchObject({ status: "paused", previous: target });
  });

  test("stops on every assignment to a watched global, an equal number included", () => {
    const { vm } = vmOf(STORY);
    vm.setWatches([{ scope: null, name: "score" }]);
    const first = vm.run({ watches: "check" });
    expect(first.stop.kind).toBe("breakpoint");
    expect(first.breaks).toEqual([{ kind: "write", watch: 0 }]);
    expect(vm.global("score")).toEqual({ ok: true, value: 1 });
    const { last } = runToStop(vm, { watches: "check" }, ["breakpoint", "ended"]);
    expect(last.stop.kind).toBe("breakpoint");
    expect(vm.global("score")).toEqual({ ok: true, value: 1 });
    expect(runToStop(vm).last.stop.kind).toBe("ended");
  });

  test("lists threads, frames and variables, and changes a variable", () => {
    const { vm } = vmOf(STORY);
    expect(vm.threads()).toEqual([{ id: 0, current: true }]);
    const frames = vm.frames(0)!;
    expect(frames.length).toBeGreaterThan(0);
    expect(frames[0]).toMatchObject({ kind: "tunnel" });
    expect(vm.frames(99)).toBeNull();
    expect(vm.variables({ kind: "frame", thread: 99, frame: 0 })).toBeNull();
    expect(vm.variables({ kind: "globals" })!.find((variable) => variable.name === "score")).toEqual({
      name: "score",
      value: { kind: "value", value: 0 },
    });

    expect(vm.setVariable({ kind: "globals" }, "score", 4)).toEqual({ ok: true });
    expect(vm.global("score")).toEqual({ ok: true, value: 4 });
    expect(vm.setVariable({ kind: "globals" }, "nothing", 1)).toEqual({
      ok: false,
      failure: { kind: "unknownVariable" },
    });
    expect(vm.setVariable({ kind: "globals" }, "LIMIT", 1)).toEqual({
      ok: false,
      failure: { kind: "constant" },
    });
    expect(vm.setVariable({ kind: "frame", thread: 0, frame: 9 }, "y", 1)).toEqual({
      ok: false,
      failure: { kind: "noSuchFrame" },
    });
  });

  test("writes one entry of a table, refusing a frozen table, a NaN key and a stale id", () => {
    const { vm } = vmOf(STORY);
    const bag = tableOf(vm, "bag");
    expect(vm.setEntry(bag, "coins", 5)).toEqual({ ok: true });
    expect(vm.setEntry(bag, 1, "first")).toEqual({ ok: true });
    expect(vm.global("bag")).toEqual({ ok: true, value: { coins: 5, "1": "first" } });
    expect(vm.setEntry(bag, "coins", null)).toEqual({ ok: true });
    expect(vm.setEntry(bag, Number.NaN, 1)).toEqual({ ok: false, failure: { kind: "nanKey" } });
    expect(vm.setEntry(tableOf(vm, "sealed"), "a", 2)).toEqual({ ok: false, failure: { kind: "frozen" } });
    vm.reset(1);
    expect(vm.setEntry(bag, "coins", 1)).toEqual({ ok: false, failure: { kind: "staleTable" } });
  });

  test("names a function value as the author writes a reference to it", () => {
    const { vm } = vmOf(
      script(
        "store where = -> side",
        "scene start",
        "  Line.",
        "end",
        "",
        "scene side",
        "  Side.",
        "end",
        "",
        "function helper()",
        "  return 17",
        "end",
        "",
        "function named()",
        "  return helper",
        "end",
        "",
        "function library()",
        "  return math.floor",
        "end",
        "",
        "function inline()",
        "  return function(n) return n end",
        "end",
        "",
        "function captured(k)",
        "  return function() return k end",
        "end",
      ),
    );
    const nameOf = (ref: ValueRef | undefined): string | null => {
      if (ref?.kind !== "function") throw new Error(`not a function: ${JSON.stringify(ref)}`);
      return vm.functionName(ref.function);
    };
    const returned = (name: string, args: Argument[] = []): string | null => {
      const called = vm.callTracked(name, args);
      if (!called.ok) throw new Error(`${name} failed: ${called.failure.kind}`);
      return nameOf(called.values[0]);
    };
    expect(nameOf(vm.variables({ kind: "globals" })!.find((variable) => variable.name === "where")?.value)).toBe(
      "-> side",
    );
    expect(returned("named")).toBe("helper");
    expect(returned("library")).toBe("math.floor");
    expect(returned("inline")).toBeNull();
    expect(returned("captured", [{ kind: "value", value: 1 }])).toBeNull();
    expect(vm.functionName(-1)).toBeNull();
  });
});
