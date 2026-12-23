import { describe, expect, test } from "vitest";
import { testVm } from "../engineUnderTest";
import { programSession } from "../program/programHarness";
import { script } from "./storyVmHarness";
import { vmBackendUnderTest } from "../vmUnderTest";

const STORY = script("store hud = {coins = 2}", "scene start", "  Hello.", "  Bye.", "end");

const NESTED = script(
  "store hud = {coins = 2, bag = {gems = 1}}",
  "scene start",
  "  Hello.",
  "  Bye.",
  "end",
);

const DEFINED = script(
  "define guide {",
  "  store mood = 1",
  '  title = "calm"',
  "}",
  "scene start",
  "  & guide.mood = 5",
  "  Hello.",
  "  Bye.",
  "end",
);

const DEFINE_WRITTEN = script(
  "define guide {",
  "  store mood = 1",
  '  title = "calm"',
  "}",
  "scene start",
  "  & guide.mood = 5",
  '  & guide.title = "fierce"',
  "  Hello.",
  "  Bye.",
  "end",
);

const REASSIGNED = script(
  "store hud = {coins = 2}",
  "store backup = {}",
  "scene start",
  "  & backup.saved = hud",
  "  & hud = {coins = 99}",
  "  Hello.",
  "  Bye.",
  "end",
);

type Vm =ReturnType<typeof testVm>["vm"];

const saveOf = (vm: Vm): string => {
  const s = vm.toSave("");
  if (!s.ok) throw new Error("no save");
  return s.save;
};

const anchor = (...path: string[]) => `"anchor":${JSON.stringify(JSON.stringify(path))}`;

const anchored = (save: string, ...path: string[]) => save.includes(anchor(...path));

const restoredAfterEdit = (
  text: string,
  options: { rerun: boolean; reset: boolean },
): { vm: Vm; next: ReturnType<ReturnType<typeof programSession>["edit"]>; before: string } => {
  const session = programSession(text);
  const { vm } = testVm(session.root);
  vm.run();
  const beforeEdit = vm.capture("keyframe");
  const before = saveOf(vm);
  const next = options.rerun
    ? session.edit("scene start", "store added = 1\nscene start")
    : session.edit("Bye.", "Bye now.");
  expect(vmBackendUnderTest.update(vm, next)).toMatchObject({
    ok: true,
    declarations: options.rerun ? "rerun" : "carried",
  });
  if (options.reset) vm.reset();
  expect(vm.restore(beforeEdit, "translated")).toEqual({ ok: true });
  return { vm, next, before };
};

describe("save after restoring a pre-edit snapshot", () => {
  test("control: a save before the edit carries the declared table's anchor", () => {
    const { before } = restoredAfterEdit(STORY, { rerun: false, reset: false });
    expect(anchored(before, "hud")).toBe(true);
  });

  test("a carried update without a reset keeps the anchor", () => {
    const { vm } = restoredAfterEdit(STORY, { rerun: false, reset: false });
    expect(anchored(saveOf(vm), "hud")).toBe(true);
  });

  test("a carried update followed by a reset keeps the anchor", () => {
    const { vm } = restoredAfterEdit(STORY, { rerun: false, reset: true });
    expect(anchored(saveOf(vm), "hud")).toBe(true);
  });

  test("a rerun update followed by a reset keeps the anchor", () => {
    const { vm } = restoredAfterEdit(STORY, { rerun: true, reset: true });
    expect(anchored(saveOf(vm), "hud")).toBe(true);
  });

  test("a rerun update without a reset keeps the anchor", () => {
    const { vm } = restoredAfterEdit(STORY, { rerun: true, reset: false });
    expect(anchored(saveOf(vm), "hud")).toBe(true);
  });

  test("nested declared tables keep their anchors", () => {
    const { vm } = restoredAfterEdit(NESTED, { rerun: false, reset: true });
    const save = saveOf(vm);
    expect(anchored(save, "hud")).toBe(true);
    expect(anchored(save, "hud", ".bag")).toBe(true);
  });

  test("a define's fields keep their anchor and its written value", () => {
    const session = programSession(DEFINED);
    const control = testVm(session.root).vm;
    control.run();
    const controlSave = saveOf(control);
    const { vm, next } = restoredAfterEdit(DEFINED, { rerun: false, reset: true });
    const save = saveOf(vm);
    expect(save.includes('"anchor"')).toBe(controlSave.includes('"anchor"'));
    const fresh = testVm(next).vm;
    expect(fresh.loadSave(save)).toMatchObject({ ok: true });
    expect(fresh.global("guide")).toMatchObject({ ok: true, value: { mood: 5, title: "calm" } });
  });

  test("a constant table follows the edited program while the store keeps its anchor", () => {
    const session = programSession(
      script("const palette = {red = 1}", "store hud = {coins = 2}", "scene start", "  Hello.", "end"),
    );
    const { vm } = testVm(session.root);
    vm.run();
    const beforeEdit = vm.capture("keyframe");
    const next = session.edit("red = 1", "red = 3");
    expect(vmBackendUnderTest.update(vm, next)).toMatchObject({ ok: true });
    vm.reset();
    expect(vm.restore(beforeEdit, "translated")).toEqual({ ok: true });
    expect(vm.global("palette")).toEqual({ ok: true, value: { red: 3 } });
    const save = saveOf(vm);
    expect(anchored(save, "hud")).toBe(true);
    const fresh = testVm(next).vm;
    expect(fresh.loadSave(save)).toMatchObject({ ok: true });
    expect(fresh.global("palette")).toEqual({ ok: true, value: { red: 3 } });
    expect(fresh.global("hud")).toEqual({ ok: true, value: { coins: 2 } });
  });

  test("the restored state keeps the anchor after a later capture, reset and restore", () => {
    const { vm } = restoredAfterEdit(STORY, { rerun: false, reset: true });
    const later = vm.capture("keyframe");
    vm.reset();
    expect(vm.restore(later, "translated")).toEqual({ ok: true });
    expect(anchored(saveOf(vm), "hud")).toBe(true);
  });

  test("a declared table a store still holds after its global was reassigned keeps its anchor", () => {
    const { vm, before } = restoredAfterEdit(REASSIGNED, { rerun: false, reset: true });
    expect(anchored(before, "hud")).toBe(true);
    expect(anchored(saveOf(vm), "hud")).toBe(true);
  });

  test.each([
    ["directly", false],
    ["after a later capture, reset and restore", true],
  ])("the restored story loading a save gives a define's unsaved field its declared value %s", (_, again) => {
    const session = programSession(DEFINE_WRITTEN);
    const { vm } = testVm(session.root);
    vm.run();
    const beforeEdit = vm.capture("keyframe");
    const saved = saveOf(vm);
    expect(vmBackendUnderTest.update(vm, session.edit("Bye.", "Bye now."))).toMatchObject({
      ok: true,
    });
    vm.reset();
    expect(vm.restore(beforeEdit, "translated")).toEqual({ ok: true });
    if (again) {
      const later = vm.capture("keyframe");
      vm.reset();
      expect(vm.restore(later, "translated")).toEqual({ ok: true });
    }
    expect(vm.loadSave(saved)).toMatchObject({ ok: true });
    expect(vm.global("guide")).toMatchObject({ ok: true, value: { mood: 5, title: "calm" } });
    expect(anchored(saveOf(vm), "guide")).toBe(anchored(saved, "guide"));
  });

  test("a game loaded from the restored save saves with the anchor and the same value", () => {
    const { vm, next } = restoredAfterEdit(STORY, { rerun: false, reset: true });
    const fresh = testVm(next).vm;
    expect(fresh.loadSave(saveOf(vm))).toMatchObject({ ok: true });
    expect(fresh.global("hud")).toEqual({ ok: true, value: { coins: 2 } });
    expect(anchored(saveOf(fresh), "hud")).toBe(true);
  });
});
