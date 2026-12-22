import { describe, expect, test } from "vitest";
import { fixedHost, testVm } from "../engineUnderTest";
import { storyOf } from "../tsVmInternals";
import {
  beatOf,
  beatText,
  canRun,
  choiceTexts,
  globalOf,
  madeByTheFactory,
  runLine,
  runLines,
  savedValueOf,
  seedOf,
  setGlobal,
  stepsRunSoFar,
} from "../vmReads";
import { DEFAULT_VM, VM_SETTING, createVmUnderTest, vmBackendUnderTest, vmNamed } from "../vmUnderTest";
import { packProgram, packProgramUpdate } from "../../src/program/packProgram";
import { rootOf, script } from "./storyVmHarness";

const STORY = script(
  "store gold = 3",
  "scene start",
  "  First.",
  "  Second {gold}.",
  "  choose",
  "    * [Left.]",
  "      Went left.",
  "    * [Right.]",
  "      Went right.",
  "  end",
  "  Last.",
  "end",
);

const started = () => {
  const { vm } = testVm(rootOf(STORY));
  expect(vm.start({ kind: "flow", name: "start" }).ok).toBe(true);
  return vm;
};

describe("the VM factory", () => {
  test("makes the VM the setting names, and refuses a name it does not know with the names it does", () => {
    const { createVm, backend } = vmNamed(DEFAULT_VM);
    const root = rootOf(STORY);
    expect(createVm(packProgram(root), fixedHost()).ok).toBe(true);
    expect(backend.create(root, fixedHost()).vm.run().stop.kind).toBe("beat");
    expect(() => vmNamed("nothing")).toThrow(
      `${VM_SETTING} names no VM "nothing"; the tests can run over ${DEFAULT_VM}.`,
    );
    expect(() => vmNamed("toString")).toThrow(`${VM_SETTING} names no VM "toString"`);
  });

  test("marks the VMs its backend makes, and no other", () => {
    const root = rootOf(STORY);
    expect(madeByTheFactory(vmBackendUnderTest.create(root, fixedHost()).vm)).toBe(true);
    const created = createVmUnderTest(packProgram(root), fixedHost());
    expect(created.ok && madeByTheFactory(created.vm)).toBe(false);
  });
});

describe("reading a VM through the surface", () => {
  test("gives the beat the last run stopped at, as the story holds it", () => {
    const vm = started();
    expect(beatText(vm)).toBe("");
    expect(runLine(vm)).toBe("First.\n");
    expect(storyOf(vm).currentText).toBe("First.\n");
    expect(runLine(vm)).toBe("Second 3.\n");
    expect(choiceTexts(vm)).toEqual([]);
    expect(runLine(vm)).toBe("");
    expect(choiceTexts(vm)).toEqual(["Left.", "Right."]);
    expect(beatText(vm)).toBe(storyOf(vm).currentText);
    expect(vm.choose(1).ok).toBe(true);
    expect(choiceTexts(vm)).toEqual([]);
    expect(runLine(vm)).toBe("Went right.\n");
    expect(runLines(vm)).toBe("Last.\n");
    expect(canRun(vm)).toBe(false);
    expect(beatText(vm)).toBe(storyOf(vm).currentText);
  });

  test.each([0, 1, 2, 3, 4])("replays the beat of a restored snapshot taken after %i lines, and leaves the VM where it is", (lines) => {
    const vm = started();
    for (let line = 0; line < lines; line += 1) {
      runLine(vm);
    }
    const shown = beatText(vm);
    const snapshot = vm.capture("keyframe");
    vm.run();
    expect(vm.restore(snapshot).ok).toBe(true);
    const standing = vm.standing();
    expect(beatText(vm)).toBe(shown);
    expect(storyOf(vm).currentText).toBe(shown);
    expect(vm.standing()).toEqual(standing);
  });

  test("gives the beat until the story runs on, or is moved from it", () => {
    const root = rootOf(STORY);
    const { vm } = testVm(root);
    const first = vm.toSave("");
    const start = () => vm.start({ kind: "flow", name: "start" });
    const readAfter = (move: () => unknown): string => {
      move();
      return beatText(vm);
    };
    const run = () => vm.run();
    expect(readAfter(start)).toBe("");
    expect(readAfter(run)).toBe("First.\n");
    expect(readAfter(() => setGlobal(vm, "gold", 4))).toBe("First.\n");
    expect(readAfter(run)).toBe("Second 4.\n");
    expect(readAfter(run)).toBe("");
    expect(readAfter(() => vm.choose(0))).toBe("");
    expect(readAfter(run)).toBe("Went left.\n");
    const edited = packProgramUpdate(rootOf(STORY.replace("Last.", "Final.")), root);
    const moves = [
      start,
      () => vm.reset(),
      () => vm.end(),
      () => first.ok && vm.loadSaveValues(first.save),
      () => vm.setProgram(edited),
    ];
    for (const move of moves) {
      start();
      expect(readAfter(run)).toBe("First.\n");
      expect(readAfter(move)).toBe("");
    }
  });

  test("counts no steps for a beat or a menu it replays", () => {
    const vm = started();
    runLine(vm);
    expect(vm.restore(vm.capture("keyframe")).ok).toBe(true);
    const beat = stepsRunSoFar();
    expect(beatText(vm)).toBe("First.\n");
    expect(stepsRunSoFar()).toBe(beat);
    runLines(vm);
    expect(vm.restore(vm.capture("keyframe")).ok).toBe(true);
    const menu = stepsRunSoFar();
    expect(choiceTexts(vm)).toEqual(["Left.", "Right."]);
    expect(stepsRunSoFar()).toBe(menu);
  });

  test("replays the beat a choice led to", () => {
    const vm = started();
    runLines(vm);
    expect(vm.choose(1).ok).toBe(true);
    expect(runLine(vm)).toBe("Went right.\n");
    const snapshot = vm.capture("keyframe");
    vm.run();
    expect(vm.restore(snapshot).ok).toBe(true);
    expect(beatText(vm)).toBe("Went right.\n");
    expect(storyOf(vm).currentText).toBe("Went right.\n");
  });

  test("replays a beat that shows the time with the VM's own clock", () => {
    const root = rootOf(script("scene start", "  Early.", "  Time {os.time()}.", "end"));
    const { vm } = testVm(root, {}, fixedHost({ unixTime: () => 1_779_148_800 }));
    expect(vm.start({ kind: "flow", name: "start" }).ok).toBe(true);
    runLine(vm);
    runLine(vm);
    expect(vm.restore(vm.capture("keyframe")).ok).toBe(true);
    expect(beatText(vm)).toBe("Time 1779148800.\n");
    expect(storyOf(vm).currentText).toBe("Time 1779148800.\n");
  });

  test.each(["stopped at", "restored"])("reads a menu the story %s without taking the choice a script holds for it", (how) => {
    const vm = started();
    runLines(vm);
    const { stop } = vm.run();
    if (stop.kind !== "choices") {
      throw new Error(`The story stopped at ${stop.kind}.`);
    }
    if (how === "restored") {
      expect(vm.restore(vm.capture("keyframe")).ok).toBe(true);
    }
    vm.setDecisions([{ kind: "choice", site: stop.site, choice: stop.choices[1]!.address }]);
    expect(choiceTexts(vm)).toEqual(["Left.", "Right."]);
    expect(vm.standing().status).toBe("choosing");
    expect(vm.run().stop.kind).toBe("chose");
  });

  test("refuses the beat of a save whose history does not reach back to where the beat began", () => {
    const { vm } = testVm(rootOf(STORY), { saveHistory: 1 });
    expect(vm.start({ kind: "flow", name: "start" }).ok).toBe(true);
    runLines(vm);
    expect(vm.choose(1).ok).toBe(true);
    runLine(vm);
    const saved = vm.toSave("");
    expect(saved.ok && vm.loadSave(saved.save).ok).toBe(true);
    expect(() => beatText(vm)).toThrow("its history holds this beat alone");
  });

  test("replays the beat of a loaded save", () => {
    const vm = started();
    runLine(vm);
    runLine(vm);
    const saved = vm.toSave("");
    expect(saved.ok).toBe(true);
    const { vm: other } = testVm(rootOf(STORY));
    expect(saved.ok && other.loadSave(saved.save).ok).toBe(true);
    expect(beatText(other)).toBe("Second 3.\n");
  });

  test("replays the last beat of a story from a save made there, loaded twice over", () => {
    const vm = started();
    runLines(vm);
    expect(vm.choose(0).ok).toBe(true);
    const texts = [runLine(vm), runLine(vm)].map((text) => text.trim());
    expect(texts).toEqual(["Went left.", "Last."]);
    let from = vm;
    for (let load = 0; load < 2; load += 1) {
      const saved = from.toSave("");
      const { vm: other } = testVm(rootOf(STORY));
      expect(saved.ok && other.loadSave(saved.save).ok).toBe(true);
      expect(beatText(other).trim()).toBe("Last.");
      from = other;
    }
  });

  test("refuses the beat of a VM the factory did not make", () => {
    const created = createVmUnderTest(packProgram(rootOf(STORY)), fixedHost());
    expect(() => created.ok && beatOf(created.vm)).toThrow("not made by the VM factory");
  });

  test("reads and sets globals by name, and refuses a name the story does not declare", () => {
    const vm = started();
    expect(globalOf(vm, "gold")).toBe(3);
    setGlobal(vm, "gold", 5);
    runLine(vm);
    expect(runLine(vm)).toBe("Second 5.\n");
    expect(savedValueOf(vm, "store:gold")).toBe(5);
    expect(seedOf(vm)).toBe(storyOf(vm).state.storySeed);
    expect(() => globalOf(vm, "silver")).toThrow('declares no global "silver"');
    expect(() => setGlobal(vm, "silver", 1)).toThrow('The global "silver" cannot be set');
  });
});
