import { describe, expect, test } from "vitest";
import { programSession } from "../program/programHarness";
import { testVm } from "../engineUnderTest";
import { script } from "./storyVmHarness";
import { plainText } from "../../src/display/storyParts";
import { vmBackendUnderTest } from "../vmUnderTest";

const STORY = script("scene start", "  First.", "  Second.", "end");

describe("the story VM's saved position operations over ProgramStory", () => {
  test("names an instruction and a statement in a form that places them again after an edit", () => {
    const session = programSession(STORY);
    const { vm } = testVm(session.root);
    vm.run();
    const at = vm.standing().at!;
    const instruction = vm.savedInstruction(at);
    const statement = vm.savedStatement(at);
    expect(instruction).not.toBeNull();
    expect(statement).not.toBeNull();
    expect(vm.placeSavedInstruction(instruction!)).toBe(at);
    expect(vm.placeSavedStatement(statement!)).toBe(at);

    vmBackendUnderTest.update(vm, session.edit("  First.", "  Before.\n  First."));
    const moved = vm.placeSavedStatement(statement!);
    expect(moved).not.toBeNull();
    vm.start({ kind: "address", address: moved! });
    const resumed = vm.run().stop;
    expect(resumed.kind).toBe("beat");
    expect(plainText(resumed.kind === "beat" ? resumed.beat.parts : [])).toContain("Second.");

    expect(vm.savedInstruction(1e9)).toBeNull();
    expect(vm.placeSavedInstruction("nonsense")).toBeNull();
    expect(vm.placeSavedStatement("nonsense")).toBeNull();
  });
});
