import { describe, expect, test } from "vitest";
import { testVm } from "../engineUnderTest";
import { programSession } from "../program/programHarness";
import { runToStop, script, vmOf } from "./storyVmHarness";

const tableOf = (vm: ReturnType<typeof vmOf>["vm"], name: string): number => {
  const value = vm.variables({ kind: "globals" })!.find((variable) => variable.name === name)!.value;
  if (value.kind !== "table") throw new Error(`${name} is not a table`);
  return value.table;
};

describe("the story VM's surface at its boundaries over ProgramStory", () => {
  test("stops with left before an instruction outside the scene a run stays within", () => {
    const { vm } = vmOf(
      script("scene start", "  Here.", "  -> elsewhere", "end", "scene elsewhere", "  There.", "end"),
    );
    const { texts, last } = runToStop(vm, { within: "start" }, ["left", "ended"]);
    expect(texts).toEqual(["Here."]);
    expect(last.stop).toEqual({ kind: "left", scene: "elsewhere" });
    expect(vm.standing().status).toBe("paused");
    expect(vm.run({ within: "start" })).toMatchObject({ stop: { kind: "left" }, steps: 0 });
    expect(runToStop(vm).texts).toEqual(["There."]);
  });

  test("loads a snapshot captured inside a line into that line", () => {
    const { vm } = vmOf(script("scene start", "  First {1 + 1} line.", "  Second.", "end"));
    vm.run({ steps: 1 });
    const paused = vm.capture("keyframe");
    expect(runToStop(vm).texts).toEqual(["First 2 line.", "Second."]);
    expect(vm.loadSnapshot(paused)).toEqual({ ok: true });
    expect(vm.standing().status).toBe("paused");
    expect(runToStop(vm).texts).toEqual(["First 2 line.", "Second."]);
  });

  test("returns the snapshot it holds when a beat capture asks for a keyframe of an unchanged story", () => {
    const { vm } = vmOf(script("scene start", "  Hello.", "end"));
    const first = vm.captureBeat("keyframe");
    expect(vm.captureBeat("keyframe")).toBe(first);
    expect(vm.captureBeat("delta")).toBe(first);
  });

  test("names the flow of a snapshot's position that a replaced program no longer holds", () => {
    const session = programSession(
      script("scene start", "  -> side", "end", "scene side", "  Line A.", "  Line B.", "end"),
    );
    const { vm } = testVm(session.root);
    vm.run({ steps: 2 });
    const inside = vm.capture("keyframe");
    vm.setProgramRoot(session.edit("  Line A.\n  Line B.\n", "  Other.\n"));
    expect(vm.restore(inside, "exact")).toEqual({
      ok: false,
      failure: { kind: "unplaced", flow: "side" },
    });
  });

  test("keeps the host's own field when a restore puts back a table the story wrote", () => {
    const { vm } = vmOf(script("store hud = {coins = 2}", "scene start", "  Hello.", "end"));
    const before = vm.capture("keyframe");
    const hud = tableOf(vm, "hud");
    expect(vm.setEntry(hud, "coins", 9)).toEqual({ ok: true });
    expect(vm.setHostField(["hud", "loading"], true)).toEqual({ ok: true });
    expect(vm.restore(before)).toEqual({ ok: true });
    expect(vm.global("hud")).toEqual({ ok: true, value: { coins: 2, loading: true } });
    expect(vm.setHostField(["hud", "loading"], null)).toEqual({ ok: true });
    expect(vm.restore(before)).toEqual({ ok: true });
    expect(vm.global("hud")).toEqual({ ok: true, value: { coins: 2 } });
  });

  test("copies an own __proto__ key in and out as an entry", () => {
    const { vm } = vmOf(script("store bag = {}", "scene start", "  Hello.", "end"));
    const map = JSON.parse('{"__proto__":{"x":1},"y":2}');
    expect(vm.setGlobal("bag", map)).toEqual({ ok: true });
    const read = vm.global("bag");
    if (!read.ok) throw new Error("no bag");
    expect(Object.getPrototypeOf(read.value)).toBe(Object.prototype);
    expect(Object.hasOwn(read.value as object, "__proto__")).toBe(true);
    expect(JSON.stringify(read.value)).toBe('{"__proto__":{"x":1},"y":2}');
  });

  test("reads a save header whose format is not a number as unreadable", () => {
    const { vm } = vmOf(script("scene start", "  Hello.", "end"));
    const odd = '{"engine":"program","format":{"toString":0}}';
    expect(vm.parseSave(odd)).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
    expect(vm.checkSave(odd)).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
    expect(vm.loadSave(odd)).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
    expect(vm.loadSaveValues(odd)).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
  });

  test("answers null for a position or a key in a form it cannot read", () => {
    const { vm } = vmOf(script("scene start", "  Hello.", "end"));
    const at = vm.standing().at!;
    expect(vm.savedInstruction(at + 1_000)).toBeNull();
    expect(vm.placeSavedInstruction('{"l":[null],"f":"start"}')).toBeNull();
    expect(vm.placeSavedInstruction('{"l":[[0,"x"]],"f":"start"}')).toBeNull();
    expect(vm.placeSavedStatement('{"st":{"levels":[null]}}')).toBeNull();
    expect(vm.placeSavedStatement('{"st":{"levels":[{}]}}')).toBeNull();
    expect(vm.placeSavedKey("form:{")).toBeNull();
    expect(vm.placeSavedKey('form:{"forms":null}')).toBeNull();
    expect(vm.applySaveValues([{ key: "form:{", value: 1 }]).skipped).toEqual([
      { key: "form:{", reason: "unknownKey" },
    ]);
  });

  test("checks each save value against the story as the changes before it left it", () => {
    const story = script("store bag = {coins = 2}", "scene start", "  Hello.", "end");
    const { vm } = vmOf(story);
    expect(
      vm.applySaveValues([
        { key: "store:bag", value: 0 },
        { key: "store:bag.coins", value: 9 },
      ]).skipped,
    ).toEqual([{ key: "store:bag.coins", reason: "unknownKey" }]);
    expect(vm.global("bag")).toEqual({ ok: true, value: 0 });

    const preset = vmOf(story).vm;
    const started = preset.start(
      { kind: "beginning" },
      {
        seed: 1,
        values: [
          { key: "store:bag.coins", value: 9 },
          { key: "store:bag", value: 0 },
        ],
      },
    );
    expect(started).toMatchObject({ ok: true, skipped: [{ key: "store:bag.coins", reason: "unknownKey" }] });
    expect(preset.global("bag")).toEqual({ ok: true, value: 0 });
  });

  test("records a table field a save value or a preset writes in the changed set", () => {
    const story = script("store bag = {coins = 2}", "scene start", "  Hello.", "end");
    const { vm } = vmOf(story);
    vm.trackChanges("on");
    const bag = tableOf(vm, "bag");
    expect(vm.applySaveValues([{ key: "store:bag.coins", value: 9 }]).skipped).toEqual([]);
    expect(vm.takeChanges().tables).toEqual([bag]);
  });
});
