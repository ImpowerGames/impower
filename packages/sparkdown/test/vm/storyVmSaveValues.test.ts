import { describe, expect, test } from "vitest";
import { MAIN_URI } from "../program/programHarness";
import { runToStop, script, vmOf } from "./storyVmHarness";

const STORY = script(
  "store gold = 1",
  "store bag = {coins = 2}",
  "scene start",
  "  -> shop",
  "end",
  "scene shop",
  "  local price = 3",
  "  Shop.",
  "  choose",
  "    * Buy",
  "      Bought.",
  "    + Look",
  "      Looked.",
  "  end",
  "  -> shop",
  "end",
);

describe("the story VM's save value operations over ProgramStory", () => {
  test("lists the seed, the stores, their fields and the visits under the editor's keys", () => {
    const { vm } = vmOf(STORY);
    const { values } = vm.saveValues();
    expect(values).toContainEqual({ key: "store:gold", value: 1 });
    expect(values).toContainEqual({ key: "store:bag.coins", value: 2 });
    expect(values).toContainEqual({ key: "visits:shop", value: 0 });
    expect(values.some((value) => value.key === "seed")).toBe(true);
  });

  test("applies changes under those keys and lists the ones it skipped", () => {
    const { vm } = vmOf(STORY);
    const applied = vm.applySaveValues([
      { key: "store:gold", value: 5 },
      { key: "store:bag.coins", value: 9 },
      { key: "visits:shop", value: 2 },
      { key: "seed", value: 1.5 },
      { key: "store:nothing", value: 1 },
      { key: "visits:shop", value: -1 },
    ]);
    expect(applied.skipped).toEqual([
      { key: "seed", reason: "wrongType" },
      { key: "store:nothing", reason: "unknownKey" },
      { key: "visits:shop", reason: "wrongType" },
    ]);
    expect(vm.global("gold")).toEqual({ ok: true, value: 5 });
    expect(vm.global("bag")).toEqual({ ok: true, value: { coins: 9 } });
    expect(vm.saveValues().values).toContainEqual({ key: "visits:shop", value: 2 });
    expect(vm.standing().untouched).toBe(false);
  });

  test("lists the frames of the story and changes a local in them", () => {
    const { vm } = vmOf(STORY);
    const holdsPrice = () =>
      vm.saveValues().frames.findIndex((frame) => frame.scopes.flat().some((local) => local.name === "price"));
    while (holdsPrice() < 0) {
      vm.run({ steps: 1 });
    }
    const frame = holdsPrice();
    expect(vm.saveValues().frames[frame]!.address).toBe(vm.standing().at);
    expect(vm.applySaveValues([{ key: `local:${frame}:price`, value: 7 }]).skipped).toEqual([]);
    expect(vm.saveValues().frames[frame]!.scopes.flat()).toContainEqual({ name: "price", value: 7 });
    expect(vm.applySaveValues([{ key: `local:${frame}:nothing`, value: 7 }]).skipped).toEqual([
      { key: `local:${frame}:nothing`, reason: "unknownKey" },
    ]);
  });

  test("loads only the values of a save, keeping its frames for listing", () => {
    const { vm } = vmOf(STORY);
    vm.setGlobal("gold", 8);
    runToStop(vm);
    const saved = vm.toSave("");
    if (!saved.ok) throw new Error("no save");
    const other = vmOf(STORY).vm;
    expect(other.loadSaveValues(saved.save)).toEqual({ ok: true });
    expect(other.standing().status).toBe("stopped");
    expect(other.global("gold")).toEqual({ ok: true, value: 8 });
    const { frames } = other.saveValues();
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.every((frame) => frame.address === null)).toBe(true);
    expect(other.loadSaveValues("{}")).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
  });

  test("keeps the keys the declarations give a table store when the story replaces the table", () => {
    const { vm } = vmOf(STORY);
    expect(vm.setGlobal("bag", { hearts: 3 })).toEqual({ ok: true });
    const keys = vm.saveValues().values.map((value) => value.key);
    expect(keys).toContain("store:bag.coins");
    expect(keys).not.toContain("store:bag.hearts");
    expect(vm.applySaveValues([{ key: "store:bag.hearts", value: 4 }]).skipped).toEqual([
      { key: "store:bag.hearts", reason: "unknownKey" },
    ]);
    expect(vm.applySaveValues([{ key: "store:bag.coins", value: 5 }]).skipped).toEqual([]);
    expect(vm.global("bag")).toEqual({ ok: true, value: { hearts: 3, coins: 5 } });
  });

  test("turns the key of a once-only option into its saved form and back", () => {
    const { vm } = vmOf(STORY);
    runToStop(vm);
    vm.choose(0);
    runToStop(vm);
    const place = vm.saveValues().values.find((value) => value.key.startsWith("place:"));
    expect(place?.key.endsWith(MAIN_URI)).toBe(true);
    const form = vm.savedKey(place!.key);
    expect(form?.startsWith("form:")).toBe(true);
    expect(vm.placeSavedKey(form!)).toBe(place!.key);
    expect(vm.savedKey("store:gold")).toBeNull();
    expect(vm.placeSavedKey("form:{}")).toBeNull();
  });

  test("records an edited visit count in the snapshots captured after it", () => {
    const { vm } = vmOf(script("scene start", "  Start.", "end", "", "scene side", "  Side.", "end"));
    const before = vm.capture("keyframe");
    expect(vm.applySaveValues([{ key: "visits:side", value: 7 }]).skipped).toEqual([]);
    const after = vm.capture("delta");
    expect(vm.restore(before)).toEqual({ ok: true });
    expect(vm.saveValues().values).toContainEqual({ key: "visits:side", value: 0 });
    vm.reset(1);
    expect(vm.restore(after)).toEqual({ ok: true });
    expect(vm.saveValues().values).toContainEqual({ key: "visits:side", value: 7 });
  });

  test("replaces a loaded local that holds something with no literal form", () => {
    const story = script("scene start", "  local item = function() return 1 end", "  First.", "  Second.", "end");
    const { vm } = vmOf(story);
    vm.run();
    const saved = vm.toSave("");
    if (!saved.ok) throw new Error("no save");
    const other = vmOf(story).vm;
    expect(other.loadSaveValues(saved.save)).toEqual({ ok: true });
    const frame = other.saveValues().frames.findIndex((listed) =>
      listed.scopes.flat().some((local) => local.name === "item"),
    );
    expect(other.saveValues().frames[frame]!.scopes.flat()).toContainEqual({ name: "item" });
    expect(other.applySaveValues([{ key: `local:${frame}:item`, value: 2 }]).skipped).toEqual([]);
    expect(other.saveValues().frames[frame]!.scopes.flat()).toContainEqual({ name: "item", value: 2 });
  });

  test.each([
    ["applying a save value", (vm: ReturnType<typeof vmOf>["vm"]) => vm.applySaveValues([{ key: "store:gold", value: 8 }])],
    ["setting a global", (vm: ReturnType<typeof vmOf>["vm"]) => vm.setGlobal("gold", 8)],
  ])("writes into a save made right after a choice a value set by %s", (_, write) => {
    const story = script(
      "store gold = 1",
      "scene start",
      "  Before.",
      "  choose",
      "    * [Apple]",
      "      Apple {gold}.",
      "    * [Pear]",
      "      Pear {gold}.",
      "  end",
      "end",
    );
    const { vm } = vmOf(story);
    expect(runToStop(vm).last.stop.kind).toBe("choices");
    expect(vm.choose(1)).toEqual({ ok: true });
    write(vm);
    const saved = vm.toSave("");
    if (!saved.ok) throw new Error("no save");
    const other = vmOf(story).vm;
    expect(other.loadSave(saved.save).ok).toBe(true);
    expect(runToStop(other).texts).toContain("Pear 8.");
  });

  test("lists a store and a local whose tables hold a function as partial literals", () => {
    const story = script(
      "store kit = {count = 2, use = function() return 1 end}",
      "scene start",
      "  local pack = {size = 3, open = function() return 2 end}",
      "  First.",
      "  Second.",
      "end",
    );
    const { vm } = vmOf(story);
    vm.run();
    const { values, frames } = vm.saveValues();
    expect(values).toContainEqual({
      key: "store:kit",
      value: { entries: [{ key: "count", value: 2 }], partial: true },
    });
    expect(frames.flatMap((frame) => frame.scopes.flat())).toContainEqual({
      name: "pack",
      value: { entries: [{ key: "size", value: 3 }], partial: true },
    });
    expect(vm.applySaveValues([{ key: "store:kit", value: { entries: [{ key: "count", value: 4 }], partial: true } }]).skipped).toEqual([]);
    expect(vm.global("kit")).toEqual({ ok: true, value: { count: 4 } });
  });
});
