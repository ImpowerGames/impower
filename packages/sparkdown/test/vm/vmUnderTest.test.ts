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
} from "../vmReads";
import { DEFAULT_VM, VM_SETTING, createVmUnderTest, vmBackendUnderTest, vmNamed } from "../vmUnderTest";
import { packProgram } from "../../src/program/packProgram";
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
