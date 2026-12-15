import { expect, test, vi } from "vitest";
import type { ProgramStory } from "../../src/program/ProgramStory";

const session = async () => {
  vi.resetModules();
  const { StoryWatches } = await import("../../src/program/storyVm/StoryWatches");
  const { IntValue, VariablePointerValue } = await import("../../src/runtime/Value");
  const cell = new VariablePointerValue("n");
  cell.closedValue = new IntValue(1);
  const scope = new Map([["n", cell]]);
  const story = {
    state: {
      variablesState: {
        BindingOf: () => ({ binding: cell, name: "n" }),
        BindingThrough: (pointer: typeof cell) => ({ binding: pointer, name: "n" }),
      },
      callStack: { currentThread: { threadIndex: 0 } },
    },
    debugFrames: (): unknown[] => [{ scope: "callback", element: { temporaryScopes: [scope] } }],
  };
  const watches = new StoryWatches();
  watches.set([{ scope: "callback", name: "n" }], story as unknown as ProgramStory);
  return { cell, IntValue, VariablePointerValue, story, watches };
};

test("a watch in a new session does not follow a save's captured variable onto an unrelated one", async () => {
  const source = await session();
  const captured = source.watches.captured(new Map([[source.cell, 0]]));
  expect(captured).toHaveLength(1);

  const target = await session();
  expect(target.VariablePointerValue).not.toBe(source.VariablePointerValue);
  const loaded = new target.VariablePointerValue("n");
  loaded.closedValue = new target.IntValue(7);
  target.story.debugFrames = () => [];
  target.watches.followLoaded(captured, new Map([[0, loaded]]), target.story as unknown as ProgramStory);
  target.watches.noteWrite(loaded, "n");
  expect(target.watches.hits(target.story as unknown as ProgramStory)).toEqual([]);
});

test("a watch in the same session follows the save's captured variable onto the loaded one", async () => {
  const source = await session();
  const captured = source.watches.captured(new Map([[source.cell, 0]]));
  const loaded = new source.VariablePointerValue("n");
  loaded.closedValue = new source.IntValue(7);
  source.story.debugFrames = () => [];
  source.watches.followLoaded(captured, new Map([[0, loaded]]), source.story as unknown as ProgramStory);
  source.watches.noteWrite(loaded, "n");
  expect(source.watches.hits(source.story as unknown as ProgramStory)).toEqual([0]);
});
