import { expect, test } from "vitest";
import type { RecordingContext } from "../corpus/recordedTests";
import { makeRuntimeStoryFromSource } from "../runtime/runtimeRecordingHarness";

const loopedCycle = (...arms: string[]) =>
  ["scene start", "  for i = 1, 4 do", "    cycle", ...arms.map((arm) => `      | ${arm}`), "    end", "  end", "  After.", "end", ""].join("\n");

const play = (text: string, context: RecordingContext) => {
  const ctx = makeRuntimeStoryFromSource(text, context);
  return { errors: ctx.errorMessages, warnings: ctx.warningMessages, out: ctx.story.ContinueMaximally() };
};

test("a backslash keeps a keyword in an arm a word", (context) => {
  expect(play(loopedCycle("\\queue", "Walk."), context)).toEqual({ errors: [], warnings: [], out: "queue\nWalk.\nqueue\nWalk.\nAfter.\n" });
});

test("a keyword later in an arm's words stays a word", (context) => {
  expect(play(loopedCycle("Ride the cycle", "Walk the chain"), context)).toEqual({ errors: [], warnings: [], out: "Ride the cycle\nWalk the chain\nRide the cycle\nWalk the chain\nAfter.\n" });
});
