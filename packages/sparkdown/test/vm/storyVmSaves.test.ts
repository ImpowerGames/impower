import { describe, expect, test } from "vitest";
import { fixedHost } from "../engineUnderTest";
import { runToStop, script, vmOf } from "./storyVmHarness";

const STORY = script(
  "store gold = 1",
  "scene start",
  "  First.",
  "  & gold = 2",
  "  Second.",
  "  choose",
  "    * Pay",
  "      Paid.",
  "    * Leave",
  "      Left.",
  "  end",
  "  fin",
  "end",
);

describe("the story VM's save operations over ProgramStory", () => {
  test("writes a save that another VM loads and plays on from", () => {
    const { vm } = vmOf(STORY);
    vm.run();
    const saved = vm.toSave("1.0");
    if (!saved.ok) throw new Error("no save");
    expect(saved.watched).toEqual([]);
    expect(vm.parseSave(saved.save)).toEqual({
      ok: true,
      header: expect.objectContaining({ engine: "program", gameVersion: "1.0" }),
    });
    expect(vm.checkSave(saved.save)).toEqual({ ok: true });

    const other = vm.sibling(fixedHost()).vm;
    const loaded = other.loadSave(saved.save);
    expect(loaded).toMatchObject({
      ok: true,
      chose: null,
      diagnostics: [],
      report: { exact: true, chosen: null, header: { gameVersion: "1.0" } },
    });
    expect(runToStop(other).texts).toEqual(["Second."]);
  });

  test("takes a recorded choice again when it loads the save written after it", () => {
    const { vm } = vmOf(STORY);
    runToStop(vm);
    vm.choose(1);
    const saved = vm.toSave("");
    if (!saved.ok) throw new Error("no save");
    const other = vm.sibling(fixedHost()).vm;
    const loaded = other.loadSave(saved.save);
    if (!loaded.ok) throw new Error("not loaded");
    expect(loaded.report.chosen).toBe("taken");
    expect(loaded.chose).toMatchObject({ index: 1 });
    expect(runToStop(other).texts).toEqual(["Leave", "Left."]);
  });

  test("refuses text that is not a save, and a save of a newer format", () => {
    const { vm } = vmOf(STORY);
    expect(vm.parseSave("not json")).toMatchObject({ ok: false, failure: { kind: "unreadable" } });
    expect(vm.loadSave('{"engine":"other","format":1}')).toMatchObject({
      ok: false,
      failure: { kind: "unreadable" },
    });
    expect(vm.checkSave('{"engine":"program","format":99}')).toMatchObject({
      ok: false,
      failure: { kind: "newerFormat", format: 99 },
    });
  });

  test("declines a save of a beat whose start a run did not keep", () => {
    const { vm } = vmOf(STORY);
    vm.run({ steps: 1, history: "skip" });
    expect(vm.toSave("")).toEqual({ ok: false, failure: { kind: "noBeatStart" } });
  });

  test("writes a save at a snapshot and leaves the story where it stands", () => {
    const { vm } = vmOf(STORY);
    vm.run();
    const snapshot = vm.captureBeat("keyframe");
    runToStop(vm);
    expect(vm.canSaveAt(snapshot)).toBe(true);
    const saved = vm.toSaveAt(snapshot, "", "beat");
    if (!saved.ok) throw new Error("no save");
    expect(vm.standing().status).toBe("choosing");
    const other = vm.sibling(fixedHost()).vm;
    expect(other.loadSave(saved.save).ok).toBe(true);
    expect(runToStop(other).texts).toEqual(["Second."]);
    expect(vm.toSaveAt(-1, "", "beat")).toEqual({ ok: false, failure: { kind: "staleSnapshot" } });
  });
});
