import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { describe, expect, test, vi } from "vitest";
import type { TableId } from "@impower/sparkdown/src/vm";
import { RegionLifetimes, type LivedRegion } from "../../src/game/modules/ui/reactive/RegionLifetimes";
import { ScopeRefArena } from "../../src/game/modules/ui/reactive/ScopeRefArena";
import type { StoryRef } from "../../src/game/modules/ui/reactive/storyValues";
import { VmBindingRuntime, type VmBindingPort } from "../../src/game/modules/ui/reactive/VmBindingRuntime";
import { createHarness } from "./harness/uiTestHarness";

const STORY = `store hero = {name = "Ada"}

function the_hero()
  return hero
end

function name_of(who)
  return who.name
end

function broken()
  local missing = nil
  return missing.name
end

scene start
  hello
end
`;

const span = { line: 0, from: 0, to: 0 };

const bindingOf = (exprId: string, params?: string[]) => ({ exprId, source: `${exprId}()`, span, params }) as never;

const table = (id: number): StoryRef => ({ kind: "table", table: id as unknown as TableId });

function runtimeOver() {
  const { vm } = createHarness(STORY, 0, { connect: false }).game;
  const reported: string[] = [];
  const noted = vi.fn();
  const building = { writes: false };
  const port: VmBindingPort = {
    vm: () => vm,
    tree: () => undefined,
    building: () => building,
    noteCall: noted,
    diagnosticsAt: (record) => record,
    report: (message) => reported.push(message),
    reported: () => reported.length,
  };
  return { vm, reported, noted, building, runtime: new VmBindingRuntime(port) };
}

const heroOf = (runtime: VmBindingRuntime) => runtime.evaluate(bindingOf("the_hero"));

describe("VmBindingRuntime", () => {
  test("a binding calls the story once and nothing else", () => {
    const { vm, runtime, reported } = runtimeOver();
    const hero = heroOf(runtime);
    const callTracked = vi.spyOn(vm, "callTracked");
    const hasFunction = vi.spyOn(vm, "hasFunction");
    const { value, deps } = runtime.tracked(() => runtime.evaluate(bindingOf("name_of", ["who"]), { who: hero }));
    expect(value).toBe("Ada");
    expect(deps.tables.size).toBe(1);
    expect(callTracked).toHaveBeenCalledTimes(1);
    expect(hasFunction).not.toHaveBeenCalled();
    expect(reported).toEqual([]);
  });

  test("an outer read collects what an inner one read", () => {
    const { runtime } = runtimeOver();
    const hero = heroOf(runtime);
    const { deps } = runtime.tracked(() => {
      runtime.tracked(() => runtime.evaluate(bindingOf("name_of", ["who"]), { who: hero }));
    });
    expect(deps.tables.size).toBe(1);
  });

  test("a parameter with no value is an error only when the expression exists", () => {
    const { vm, runtime, reported, building } = runtimeOver();
    const callTracked = vi.spyOn(vm, "callTracked");
    expect(runtime.evaluate(bindingOf("never_hoisted", ["who"]), {})).toBeUndefined();
    expect(reported).toEqual([]);
    expect(building.writes).toBe(false);
    expect(runtime.evaluate(bindingOf("name_of", ["who"]), {})).toBeUndefined();
    expect(reported).toEqual(["Error evaluating `name_of()`: `who` has no value"]);
    expect(building.writes).toBe(true);
    expect(callTracked).not.toHaveBeenCalled();
  });

  test("an expression the story does not have is nothing, without an error", () => {
    const { runtime, reported, noted } = runtimeOver();
    expect(runtime.evaluate(bindingOf("never_hoisted"))).toBeUndefined();
    expect(reported).toEqual([]);
    expect(noted).not.toHaveBeenCalled();
  });

  test("an expression that raises hands the game its record", () => {
    const { runtime, noted, building } = runtimeOver();
    expect(runtime.evaluate(bindingOf("broken"))).toBeUndefined();
    expect(noted).toHaveBeenCalledTimes(1);
    expect(noted.mock.calls[0]![0].diagnostics.length).toBeGreaterThan(0);
    expect(building.writes).toBe(true);
  });

  test("a call that paints nothing keeps the changes that were waiting", () => {
    const { vm, runtime } = runtimeOver();
    runtime.takeChanges();
    vm.setGlobal("hero", 1);
    expect(runtime.withoutChanges(() => "built")).toBe("built");
    expect(runtime.takeChanges().globals).toContain("hero");
    expect(runtime.takeChanges().globals).toEqual([]);
  });

  test("a scope holds the values bound to it until it is released", () => {
    const { vm, runtime } = runtimeOver();
    const hero = heroOf(runtime);
    const holdRef = vi.spyOn(vm, "holdRef");
    const releaseRef = vi.spyOn(vm, "releaseRef");
    const env = {};
    runtime.bind(env, "who", hero);
    expect(holdRef).toHaveBeenCalledTimes(1);
    runtime.refs.releaseScope(env);
    expect(releaseRef.mock.calls).toEqual([[hero]]);
  });
});

function arenaOver() {
  const counts = new Map<number, number>();
  const step = (ref: StoryRef, by: number) => {
    const id = Number(ref.kind === "table" ? ref.table : ref.function);
    counts.set(id, (counts.get(id) ?? 0) + by);
  };
  const arena = new ScopeRefArena({
    hold: (ref) => {
      step(ref, 1);
      return true;
    },
    release: (ref) => step(ref, -1),
  });
  return { arena, counts };
}

describe("ScopeRefArena", () => {
  test("binding a name again releases the value it had", () => {
    const { arena, counts } = arenaOver();
    const env: Record<string, unknown> = {};
    arena.bind(env, "who", table(1));
    arena.bind(env, "who", table(1));
    expect(counts.get(1)).toBe(1);
    arena.bind(env, "who", table(2));
    expect([counts.get(1), counts.get(2)]).toEqual([0, 1]);
    arena.bind(env, "who", 7);
    expect(counts.get(2)).toBe(0);
    expect(env["who"]).toBe(7);
    expect(arena.held).toBe(0);
  });

  test("a scope is released once, and only its own values", () => {
    const { arena, counts } = arenaOver();
    const first = {};
    const second = {};
    arena.bind(first, "who", table(1));
    arena.bind(second, "who", table(1));
    arena.releaseScope(first);
    arena.releaseScope(first);
    expect(counts.get(1)).toBe(1);
    arena.releaseAll();
    arena.releaseAll();
    arena.releaseScope(second);
    expect(counts.get(1)).toBe(0);
    expect(arena.held).toBe(0);
  });

  test("a scope bound again after everything was released is held again", () => {
    const { arena, counts } = arenaOver();
    const env = {};
    arena.bind(env, "who", table(1));
    arena.releaseAll();
    arena.bind(env, "who", table(2));
    expect(arena.held).toBe(1);
    arena.releaseAll();
    expect(counts.get(2)).toBe(0);
  });

  test("values held for a piece of work are released when it throws", () => {
    const { arena, counts } = arenaOver();
    expect(() =>
      arena.whileHolding([table(1), "words", table(2)], () => {
        expect([counts.get(1), counts.get(2)]).toEqual([1, 1]);
        throw new Error("stopped");
      }),
    ).toThrow("stopped");
    expect([counts.get(1), counts.get(2)]).toEqual([0, 0]);
  });

  test("a scope collected while it still holds a value is reported, a released one is not", async () => {
    setFlagsFromString("--expose-gc");
    const collect = runInNewContext("gc") as () => void;
    const { arena } = arenaOver();
    const reported: string[] = [];
    arena.reportUndisposed((names) => reported.push(...names));
    (() => {
      arena.bind({}, "forgotten", table(1));
      const released = {};
      arena.bind(released, "released", table(2));
      arena.releaseScope(released);
    })();
    await vi.waitFor(() => {
      collect();
      expect(reported).toEqual(["forgotten"]);
    });
  });
});

describe("RegionLifetimes", () => {
  type Owner = { name: string };
  const lifetimes = () => {
    const released: string[] = [];
    const regions = new RegionLifetimes<Owner, LivedRegion<Owner> & { name: string }>(({ name }) => released.push(name));
    return { released, regions };
  };

  test("a region ends with its owner, once", () => {
    const { released, regions } = lifetimes();
    const parent = { name: "box" };
    const region: LivedRegion<Owner> & { name: string } = { parent, name: "loop" };
    regions.place(region);
    regions.ownerGone(parent);
    regions.ownerGone(parent);
    expect(region.ended).toBe(true);
    expect(released).toEqual(["loop"]);
  });

  test("a region that ended by itself does not end again with its owner", () => {
    const { released, regions } = lifetimes();
    const parent = { name: "box" };
    const region = { parent, name: "loop" };
    regions.place(region);
    regions.end([region]);
    regions.ownerGone(parent);
    expect(released).toEqual(["loop"]);
  });

  test("work waiting for no owner runs at once", () => {
    const { regions } = lifetimes();
    const done = vi.fn();
    regions.onceGone([], done);
    expect(done).toHaveBeenCalledTimes(1);
  });

  test("work waiting for several owners runs when the last one has gone", () => {
    const { regions } = lifetimes();
    const [a, b] = [{ name: "a" }, { name: "b" }];
    const done: string[] = [];
    regions.onceGone([a, b], () => done.push("both"));
    regions.onceGone([a], () => done.push("first"));
    regions.ownerGone(a);
    expect(done).toEqual(["first"]);
    regions.ownerGone(b);
    regions.ownerGone(b);
    expect(done).toEqual(["first", "both"]);
  });
});
