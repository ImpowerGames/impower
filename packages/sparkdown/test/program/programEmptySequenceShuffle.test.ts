import { describe, expect, it, vi } from "vitest";
import { ProgramStory } from "../../src/ts-vm/ProgramStory";
import { compileScript, errorsOf, storyRun } from "./programHarness";

vi.mock(
  "../../src/compiler/lower/lowerers/lowerSparkdownSequentialAlternatorBlock",
  async () => {
    const { Sequence } = await import(
      "../../src/inkjs/compiler/Parser/ParsedHierarchy/Sequence/Sequence"
    );
    const { SequenceType } = await import(
      "../../src/inkjs/compiler/Parser/ParsedHierarchy/Sequence/SequenceType"
    );
    const { wrapInWeave } = await import(
      "../../src/compiler/lower/weave/blockWrappers"
    );
    return {
      lowerSparkdownSequentialAlternatorBlock: () =>
        wrapInWeave([
          new Sequence([], SequenceType.Cycle | SequenceType.Shuffle),
        ]),
    };
  },
);

describe("a shuffle over a sequence of no elements (#1617)", () => {
  it("is a story error at run, not a throw out of Continue", () => {
    const { program } = compileScript("scene start\n  shuffle\n    done\n  end\nend\n");
    expect(errorsOf(program)).toEqual([]);
    let result: ReturnType<typeof storyRun> | undefined;
    expect(() => {
      result = storyRun(new ProgramStory(program.chunks!), []);
    }).not.toThrow();
    expect(
      result!.errors.some((e) =>
        e.includes("a sequence with no elements has no arm to shuffle to"),
      ),
    ).toBe(true);
  });
});
